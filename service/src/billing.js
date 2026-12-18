// Prepaid credit through Stripe's HTTP API (no SDK).
//
// Top-up: a Checkout Session for the amount the person typed (pay what you want, $5 minimum), card
// saved for later (setup_future_usage=off_session). Credit = amount - Stripe's actual fee, read from
// the charge's balance transaction, once per PaymentIntent (the payments table).
// Auto top-up: when a charge leaves the balance below the threshold, one atomic UPDATE claims X if
// this month's auto top-ups + X <= Y; then an off-session PaymentIntent with an idempotency key.
// Webhooks: signature checked (HMAC-SHA256), each event handled once.
// Stripe sends "paid" a few seconds before the fee is known: the handler waits briefly for it, and
// charge.updated (sent when the fee lands) credits it too; else Stripe's retry does.

import { clock, monthKey, num, hex, same, publicUrl, SERVICE_NAME } from './util.js';
import { MICROS_PER_CENT } from './ledger.js';

var API = 'https://api.stripe.com/v1';
var TOLERANCE_S = 300;
var STALE_CLAIM_MS = 3600000;

export class RetryLater extends Error {}

export function configured(env) { return !!env.STRIPE_SECRET_KEY; }
export function minTopup(env) { return Math.max(100, Math.round(num(env.MIN_TOPUP_CENTS, 500))); }
export function maxTopup(env) { return Math.max(minTopup(env), Math.round(num(env.MAX_TOPUP_CENTS, 50000))); }

// {a: {b: 1}, c: [x]} -> "a[b]=1&c[0]=x"
export function form(obj) {
  var out = [];
  (function walk(prefix, v) {
    if (v === undefined || v === null) return;
    if (Array.isArray(v)) v.forEach(function (x, i) { walk(prefix + '[' + i + ']', x); });
    else if (typeof v === 'object') Object.keys(v).forEach(function (k) { walk(prefix ? prefix + '[' + k + ']' : k, v[k]); });
    else out.push(encodeURIComponent(prefix) + '=' + encodeURIComponent(String(v)));
  })('', obj);
  return out.join('&');
}

export async function stripe(env, method, path, params, idempotencyKey) {
  var headers = { authorization: 'Bearer ' + env.STRIPE_SECRET_KEY };
  var init = { method: method, headers: headers };
  var url = API + path;
  if (params && method === 'GET') url += (url.indexOf('?') < 0 ? '?' : '&') + form(params);
  else if (params) { headers['content-type'] = 'application/x-www-form-urlencoded'; init.body = form(params); }
  if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
  var r = await fetch(url, init);
  var body = {};
  try { body = await r.json(); } catch (e) { body = {}; }
  return { ok: r.ok, status: r.status, body: body };
}

async function customerFor(env, account) {
  if (account.stripe_customer) return account.stripe_customer;
  var c = await stripe(env, 'POST', '/customers', { email: account.email || undefined, metadata: { account: account.id } },
    'customer-' + account.id);
  if (!c.ok) throw new Error('Stripe: ' + ((c.body.error && c.body.error.message) || c.status));
  await env.DB.prepare('UPDATE accounts SET stripe_customer = ? WHERE id = ? AND stripe_customer IS NULL').bind(c.body.id, account.id).run();
  var row = await env.DB.prepare('SELECT stripe_customer FROM accounts WHERE id = ?').bind(account.id).first();
  return row.stripe_customer;
}

// -> {url} of the Checkout page for `amountCents`.
export async function checkout(env, req, account, amountCents) {
  var base = publicUrl(env, req);
  var customer = await customerFor(env, account);
  var s = await stripe(env, 'POST', '/checkout/sessions', {
    mode: 'payment',
    customer: customer,
    client_reference_id: String(account.id),
    line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: amountCents,
      product_data: { name: SERVICE_NAME + ' credit', description: 'Prepaid credit at provider cost. Never expires.' } } }],
    payment_intent_data: { setup_future_usage: 'off_session', metadata: { account: account.id, kind: 'topup' } },
    metadata: { account: account.id, kind: 'topup' },
    success_url: base + '/account?paid=1',
    cancel_url: base + '/account?cancelled=1'
  });
  if (!s.ok || !s.body.url) throw new Error('Stripe: ' + ((s.body.error && s.body.error.message) || s.status));
  return { url: s.body.url };
}

async function expandedIntent(env, id) {
  var r = await stripe(env, 'GET', '/payment_intents/' + encodeURIComponent(id), { expand: ['latest_charge.balance_transaction'] });
  if (!r.ok) {
    var err = r.body && r.body.error || {};
    throw new RetryLater('Stripe: payment ' + r.status + (err.type ? ' ' + err.type : '') + (err.code ? ' ' + err.code : ''));
  }
  return r.body;
}

// Stripe's fee for a succeeded PaymentIntent (cents, in the payment's currency).
export function feeOf(pi) {
  var ch = pi.latest_charge, bt = ch && typeof ch === 'object' ? ch.balance_transaction : null;
  if (!bt || typeof bt !== 'object') throw new RetryLater('fee not settled yet');
  var fee = Number(bt.fee) || 0;
  if (bt.currency && pi.currency && bt.currency !== pi.currency && bt.exchange_rate) fee = Math.round(fee / bt.exchange_rate);
  return fee;
}

// Fetch and credit a PaymentIntent by id, waiting briefly (FEE_WAIT_MS, 2 tries) for Stripe's fee.
async function creditIntent(env, id) {
  var done = await env.DB.prepare('SELECT 1 AS x FROM payments WHERE pi = ?').bind(id).first();
  if (done) return false;
  var wait = Math.max(0, num(env.FEE_WAIT_MS, 1500));
  for (var i = 0; ; i++) {
    try { return await creditPayment(env, await expandedIntent(env, id)); }
    catch (e) { if (!(e instanceof RetryLater) || i >= 2) throw e; }
    if (wait) await new Promise(function (r) { setTimeout(r, wait); });
  }
}

// Credit a succeeded PaymentIntent (expanded), once. -> true if this call credited it.
export async function creditPayment(env, pi) {
  if (!pi || pi.status !== 'succeeded') return false;
  var accountId = Number(pi.metadata && pi.metadata.account);
  if (!accountId) return false;
  var kind = pi.metadata.kind === 'auto' ? 'auto' : 'topup';
  var amount = Number(pi.amount_received || pi.amount) || 0;
  var fee = feeOf(pi);
  var credit = Math.max(0, amount - fee) * MICROS_PER_CENT, now = clock.now();
  var pm = kind === 'topup' && pi.setup_future_usage === 'off_session' && typeof pi.payment_method === 'string' ? pi.payment_method : null;
  var customer = typeof pi.customer === 'string' ? pi.customer : null;
  var fresh = 'NOT EXISTS (SELECT 1 FROM payments WHERE pi = ?)';
  var res = await env.DB.batch([
    env.DB.prepare('UPDATE accounts SET balance_micros = balance_micros + ?, stripe_pm = COALESCE(?, stripe_pm), ' +
      'stripe_customer = COALESCE(stripe_customer, ?), ' +
      'auto_pending_at = CASE WHEN ? = \'auto\' THEN NULL ELSE auto_pending_at END, ' +
      'auto_pending_pi = CASE WHEN ? = \'auto\' THEN NULL ELSE auto_pending_pi END ' +
      'WHERE id = ? AND ' + fresh).bind(credit, pm, customer, kind, kind, accountId, pi.id),
    env.DB.prepare('INSERT INTO ledger (account_id, at, kind, service, sku, units, micros, ref) SELECT ?, ?, ?, \'stripe\', ?, ?, ?, ? WHERE ' + fresh)
      .bind(accountId, now, kind, 'fee ' + fee, amount, credit, pi.id, pi.id),
    env.DB.prepare('INSERT OR IGNORE INTO payments (pi, account_id, kind, amount_cents, fee_cents, credit_micros, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(pi.id, accountId, kind, amount, fee, credit, now)
  ]);
  return res[1].meta.changes > 0;
}

// Auto top-up failed: turn it off, flag the account, give back the month's claim.
export async function autoFailed(env, accountId, amountCents) {
  await env.DB.prepare(
    'UPDATE accounts SET auto_on = 0, flag = \'auto_topup_failed\', ' +
    'auto_month_cents = CASE WHEN auto_pending_at IS NOT NULL THEN MAX(0, auto_month_cents - ?) ELSE auto_month_cents END, ' +
    'auto_pending_at = NULL, auto_pending_pi = NULL WHERE id = ?'
  ).bind(amountCents, accountId).run();
}

// Called after a charge left the balance below the threshold. Claims at most one auto top-up; only
// the caller whose UPDATE matched goes on to charge the card.
export async function maybeAutoTopUp(env, accountId) {
  if (!configured(env)) return { claimed: false };
  var now = clock.now(), month = monthKey(now);
  var claim = await env.DB.prepare(
    'UPDATE accounts SET ' +
    'auto_month_cents = (CASE WHEN auto_month = ?1 THEN auto_month_cents ELSE 0 END) + auto_amount_cents, ' +
    'auto_month = ?1, auto_pending_at = ?2, auto_pending_pi = NULL ' +
    'WHERE id = ?3 AND deleted_at IS NULL AND auto_on = 1 AND stripe_customer IS NOT NULL AND stripe_pm IS NOT NULL ' +
    'AND balance_micros < auto_threshold_cents * ' + MICROS_PER_CENT + ' ' +
    'AND (auto_pending_at IS NULL OR auto_pending_at < ?4) ' +
    'AND (CASE WHEN auto_month = ?1 THEN auto_month_cents ELSE 0 END) + auto_amount_cents <= auto_cap_cents ' +
    'RETURNING auto_amount_cents, auto_month_cents, stripe_customer, stripe_pm'
  ).bind(month, now, accountId, now - STALE_CLAIM_MS).first();
  if (!claim) return { claimed: false };
  var amount = claim.auto_amount_cents;
  var r;
  try {
    r = await stripe(env, 'POST', '/payment_intents', {
      amount: amount, currency: 'usd', customer: claim.stripe_customer, payment_method: claim.stripe_pm,
      off_session: 'true', confirm: 'true', description: SERVICE_NAME + ' auto top-up',
      metadata: { account: accountId, kind: 'auto', month: month },
      expand: ['latest_charge.balance_transaction']
    }, 'auto-' + accountId + '-' + month + '-' + claim.auto_month_cents);
  } catch (e) {
    // Network trouble: leave the claim; it goes stale after an hour and can be tried again.
    return { claimed: true, error: 'network' };
  }
  var pi = r.ok ? r.body : (r.body.error && r.body.error.payment_intent) || null;
  if (r.ok && pi && (pi.status === 'succeeded' || pi.status === 'processing')) {
    await env.DB.prepare('UPDATE accounts SET auto_pending_pi = ? WHERE id = ? AND auto_pending_at = ?').bind(pi.id, accountId, now).run();
    if (pi.status === 'succeeded') { try { await creditPayment(env, pi); } catch (e) { /* the webhook credits it */ } }
    return { claimed: true, pi: pi.id, status: pi.status };
  }
  if (pi && pi.id && pi.status && pi.status !== 'canceled' && pi.status !== 'succeeded') {
    await stripe(env, 'POST', '/payment_intents/' + encodeURIComponent(pi.id) + '/cancel', {}).catch(function () {});
  }
  await autoFailed(env, accountId, amount);
  return { claimed: true, failed: true };
}

// Stripe-Signature: "t=<unix>,v1=<hex>[,v1=...]" over "<t>.<raw body>".
export async function verifySignature(raw, header, secret, nowMs) {
  if (!header || !secret) return false;
  var t = null, sigs = [];
  String(header).split(',').forEach(function (kv) {
    var i = kv.indexOf('='), k = kv.slice(0, i).trim(), v = kv.slice(i + 1).trim();
    if (k === 't') t = v; else if (k === 'v1') sigs.push(v);
  });
  if (!t || !/^\d+$/.test(t) || !sigs.length) return false;
  if (Math.abs(Math.floor(nowMs / 1000) - Number(t)) > TOLERANCE_S) return false;
  var key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  var mac = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(t + '.' + raw)));
  return sigs.some(function (s) { return same(s, mac); });
}

async function onRefund(env, charge) {
  var piId = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent && charge.payment_intent.id;
  if (!piId) return;
  var p = await env.DB.prepare('SELECT * FROM payments WHERE pi = ?').bind(piId).first();
  if (!p) return;
  var refunded = Math.min(Number(charge.amount_refunded) || 0, p.amount_cents);
  if (refunded <= p.refunded_cents) return;
  var target = Math.min(refunded * MICROS_PER_CENT, p.credit_micros), delta = Math.max(0, target - p.refunded_micros);
  var same_ = '(SELECT refunded_cents FROM payments WHERE pi = ?) = ?';
  await env.DB.batch([
    env.DB.prepare('UPDATE accounts SET balance_micros = balance_micros - ? WHERE id = ? AND ' + same_).bind(delta, p.account_id, piId, p.refunded_cents),
    env.DB.prepare('INSERT INTO ledger (account_id, at, kind, service, sku, units, micros, ref) SELECT ?, ?, \'refund\', \'stripe\', \'refund\', ?, ?, ? WHERE ' + same_)
      .bind(p.account_id, clock.now(), refunded - p.refunded_cents, -delta, piId, piId, p.refunded_cents),
    env.DB.prepare('UPDATE refund_requests SET status = \'done\', done_at = ? WHERE account_id = ? AND status = \'open\' AND ' + same_)
      .bind(clock.now(), p.account_id, piId, p.refunded_cents),
    env.DB.prepare('UPDATE payments SET refunded_cents = ?, refunded_micros = ? WHERE pi = ? AND refunded_cents = ?')
      .bind(refunded, target, piId, p.refunded_cents)
  ]);
}

export async function handleEvent(env, event) {
  var obj = event.data && event.data.object || {};
  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded':
      if (obj.mode !== 'payment' || obj.payment_status !== 'paid' || !obj.payment_intent) return;
      var accountId = Number(obj.client_reference_id || (obj.metadata && obj.metadata.account));
      if (accountId && obj.customer) {
        await env.DB.prepare('UPDATE accounts SET stripe_customer = COALESCE(stripe_customer, ?) WHERE id = ?').bind(obj.customer, accountId).run();
      }
      await creditIntent(env, typeof obj.payment_intent === 'string' ? obj.payment_intent : obj.payment_intent.id);
      return;
    case 'payment_intent.succeeded':
      if (!obj.metadata || !obj.metadata.account) return;
      await creditIntent(env, obj.id);
      return;
    case 'charge.updated':
      // Sent when the charge's balance transaction (the fee) is attached.
      if (obj.status !== 'succeeded' || !obj.balance_transaction || typeof obj.payment_intent !== 'string') return;
      if (typeof obj.customer !== 'string' || !(await env.DB.prepare('SELECT 1 AS x FROM accounts WHERE stripe_customer = ?').bind(obj.customer).first())) return;
      await creditIntent(env, obj.payment_intent);
      return;
    case 'payment_intent.payment_failed':
      if (obj.metadata && obj.metadata.kind === 'auto' && obj.metadata.account) {
        await autoFailed(env, Number(obj.metadata.account), Number(obj.amount) || 0);
      }
      return;
    case 'charge.refunded':
      await onRefund(env, obj);
      return;
  }
}

// POST /stripe/webhook
export async function webhook(req, env) {
  var raw = await req.text();
  if (!(await verifySignature(raw, req.headers.get('stripe-signature'), env.STRIPE_WEBHOOK_SECRET, clock.now()))) {
    console.log('stripe webhook: bad signature');
    return new Response('bad signature', { status: 400 });
  }
  var event;
  try { event = JSON.parse(raw); } catch (e) { return new Response('bad json', { status: 400 }); }
  if (!event || !event.id || !event.type) return new Response('bad event', { status: 400 });
  var seen = await env.DB.prepare('SELECT 1 AS x FROM stripe_events WHERE id = ?').bind(event.id).first();
  if (seen) return new Response(JSON.stringify({ received: true, duplicate: true }), { status: 200, headers: { 'content-type': 'application/json' } });
  try {
    await handleEvent(env, event);
  } catch (e) {
    // Not recorded, so Stripe's retry handles it again (crediting is idempotent per payment).
    // The reason (no secrets: status and error type/code only) shows in Stripe's delivery log.
    var why = String(e && e.message || 'error').slice(0, 120);
    console.log('stripe webhook: ' + event.type + ' failed: ' + why);
    return new Response('try again: ' + why, { status: 500 });
  }
  await env.DB.prepare('INSERT OR IGNORE INTO stripe_events (id, type, at) VALUES (?, ?, ?)').bind(event.id, String(event.type).slice(0, 60), clock.now()).run();
  return new Response(JSON.stringify({ received: true }), { status: 200, headers: { 'content-type': 'application/json' } });
}

// Remove the saved card and customer at Stripe when an account is deleted (best effort).
export async function forgetCustomer(env, customer) {
  if (!customer || !configured(env)) return;
  try { await stripe(env, 'DELETE', '/customers/' + encodeURIComponent(customer)); } catch (e) { /* best effort */ }
}
