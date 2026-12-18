import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, jsonResponse, stripeSign, BASE, T0 } from './helpers.js';
import { clock } from '../src/util.js';
import * as billing from '../src/billing.js';

var S = 'https://api.stripe.com/v1';

// A pretend Stripe: PaymentIntents by id, with their charges' balance transactions.
function stripeMock(t) {
  var intents = {}, created = [], n = 0;
  var pi = function (id, account, kind, amount, fee, extra) {
    intents[id] = Object.assign({ id: id, object: 'payment_intent', status: 'succeeded', amount: amount, amount_received: amount, currency: 'usd',
      customer: 'cus_1', payment_method: 'pm_1', metadata: { account: String(account), kind: kind },
      latest_charge: { id: 'ch_' + id, balance_transaction: { id: 'txn_' + id, fee: fee, currency: 'usd' } } }, extra || {});
    return intents[id];
  };
  t.fetch.on(S + '/customers', () => jsonResponse({ id: 'cus_1' }), 'POST');
  t.fetch.on(S + '/customers/', () => jsonResponse({ id: 'cus_1', deleted: true }), 'DELETE');
  t.fetch.on(S + '/checkout/sessions', () => jsonResponse({ id: 'cs_1', url: 'https://checkout.stripe.com/c/pay/cs_1' }), 'POST');
  t.fetch.on(S + '/payment_intents/', (c) => {
    var id = new URL(c.url).pathname.split('/')[3];
    return intents[id] ? jsonResponse(intents[id]) : jsonResponse({ error: { message: 'no such' } }, 404);
  }, 'GET');
  var createReply = null;
  t.fetch.on(S + '/payment_intents', (c) => {
    var p = new URLSearchParams(c.body);
    created.push({ params: p, key: c.headers.get('idempotency-key') });
    if (createReply) return createReply(p);
    var id = 'pi_auto' + (++n);
    return jsonResponse(pi(id, p.get('metadata[account]'), 'auto', Number(p.get('amount')), 59));
  }, 'POST');
  t.fetch.on(S + '/payment_intents/', () => jsonResponse({ status: 'canceled' }), 'POST');
  return { intents: intents, pi: pi, created: created, reply: (fn) => { createReply = fn; } };
}

async function send(t, event, secret) {
  var raw = JSON.stringify(event);
  var sig = await stripeSign(raw, secret || 'whsec_test', Math.floor(clock.now() / 1000));
  return t.call('POST', '/stripe/webhook', { headers: { 'stripe-signature': sig, 'content-type': 'application/json' }, body: raw });
}

function ledger(t, kind) { return t.db.raw.prepare('SELECT * FROM ledger' + (kind ? ' WHERE kind = ?' : '') + ' ORDER BY id').all(...(kind ? [kind] : [])); }

test('webhook signature: valid accepted; wrong secret, old timestamp, tampered body refused', async () => {
  var t = await setup();
  var raw = JSON.stringify({ id: 'evt_x', type: 'customer.created', data: { object: {} } });
  var ts = Math.floor(T0 / 1000);
  var ok = await t.call('POST', '/stripe/webhook', { headers: { 'stripe-signature': await stripeSign(raw, 'whsec_test', ts) }, body: raw });
  assert.equal(ok.status, 200);
  var cases = [
    [await stripeSign(raw, 'whsec_other', ts), raw],
    [await stripeSign(raw, 'whsec_test', ts - 600), raw],
    [await stripeSign(raw, 'whsec_test', ts), raw.replace('customer', 'xustomer')],
    ['t=' + ts, raw],
    ['', raw]
  ];
  for (var [sig, body] of cases) {
    var r = await t.call('POST', '/stripe/webhook', { headers: { 'stripe-signature': sig }, body: body });
    assert.equal(r.status, 400);
  }
  // A second v1 (during secret rotation) may be the valid one.
  var two = (await stripeSign(raw, 'whsec_old', ts)) + ',v1=' + (await stripeSign(raw, 'whsec_test', ts)).split('v1=')[1];
  assert.equal(await billing.verifySignature(raw, two, 'whsec_test', T0), true);
});

test('top-up: checkout session for the typed amount, card saved for later, customer made once', async () => {
  var t = await setup();
  var st = stripeMock(t);
  var s = await t.signIn('sub-1');
  var h = { authorization: 'Bearer ' + s.session };
  var low = await t.call('POST', '/v1/billing/checkout', { headers: h, body: { amount_cents: 499 } });
  assert.equal(low.status, 400);
  var r = await t.call('POST', '/v1/billing/checkout', { headers: h, body: { amount_cents: 1234 } });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).url, 'https://checkout.stripe.com/c/pay/cs_1');
  var call = t.fetch.calls.find((c) => c.url === S + '/checkout/sessions');
  var p = new URLSearchParams(call.body);
  assert.equal(p.get('mode'), 'payment');
  assert.equal(p.get('customer'), 'cus_1');
  assert.equal(p.get('line_items[0][price_data][unit_amount]'), '1234');
  assert.equal(p.get('line_items[0][price_data][currency]'), 'usd');
  assert.equal(p.get('payment_intent_data[setup_future_usage]'), 'off_session');
  assert.equal(p.get('payment_intent_data[metadata][account]'), String(s.account.id));
  assert.equal(p.get('success_url'), BASE + '/account?paid=1');
  assert.equal(call.headers.get('authorization'), 'Bearer sk_live_x');
  await t.call('POST', '/v1/billing/checkout', { headers: h, body: { amount_cents: 500 } });
  assert.equal(t.fetch.calls.filter((c) => c.url === S + '/customers').length, 1);
  assert.equal((await t.account(s.account.id)).stripe_customer, 'cus_1');
  void st;
});

test('checkout.session.completed credits amount minus the actual Stripe fee, once', async () => {
  var t = await setup();
  var st = stripeMock(t);
  var s = await t.signIn('sub-1');
  st.pi('pi_1', s.account.id, 'topup', 2000, 88, { setup_future_usage: 'off_session' });
  var ev = { id: 'evt_1', type: 'checkout.session.completed', data: { object: { id: 'cs_1', mode: 'payment', payment_status: 'paid', payment_intent: 'pi_1', customer: 'cus_1', client_reference_id: String(s.account.id) } } };
  assert.equal((await send(t, ev)).status, 200);
  var a = await t.account(s.account.id);
  assert.equal(a.balance_micros, (2000 - 88) * 10000);
  assert.equal(a.stripe_pm, 'pm_1');
  assert.equal(a.stripe_customer, 'cus_1');
  var pay = t.db.raw.prepare('SELECT * FROM payments').get();
  assert.deepEqual([pay.amount_cents, pay.fee_cents, pay.credit_micros, pay.kind], [2000, 88, 19120000, 'topup']);
  // The same event again, and the PaymentIntent's own event: no second credit.
  var again = await send(t, ev);
  assert.equal((await again.json()).duplicate, true);
  await send(t, { id: 'evt_2', type: 'payment_intent.succeeded', data: { object: { id: 'pi_1', metadata: { account: String(s.account.id), kind: 'topup' } } } });
  assert.equal((await t.account(s.account.id)).balance_micros, 19120000);
  assert.equal(ledger(t, 'topup').length, 1);
  assert.equal(t.db.raw.prepare('SELECT COUNT(*) AS n FROM stripe_events').get().n, 2);
  // The account page shows amount and fee.
  var me = await (await t.call('GET', '/v1/me', { headers: { authorization: 'Bearer ' + s.session } })).json();
  assert.equal(me.payments[0].amount_cents, 2000);
  assert.equal(me.payments[0].fee_cents, 88);
  assert.equal(me.account.has_card, true);
});

test('fee not settled yet -> 500 so Stripe retries; the retry credits', async () => {
  var t = await setup();
  var st = stripeMock(t);
  var s = await t.signIn('sub-1');
  st.pi('pi_2', s.account.id, 'topup', 1000, 59);
  st.intents.pi_2.latest_charge = 'ch_x';
  var ev = { id: 'evt_3', type: 'payment_intent.succeeded', data: { object: { id: 'pi_2', metadata: { account: String(s.account.id) } } } };
  assert.equal((await send(t, ev)).status, 500);
  assert.equal(t.db.raw.prepare('SELECT COUNT(*) AS n FROM stripe_events').get().n, 0);
  st.pi('pi_2', s.account.id, 'topup', 1000, 59);
  assert.equal((await send(t, ev)).status, 200);
  assert.equal((await t.account(s.account.id)).balance_micros, 941 * 10000);
});

test('fee lands during the short wait -> credited on the first delivery', async () => {
  var t = await setup();
  var st = stripeMock(t);
  var s = await t.signIn('sub-1');
  st.pi('pi_w', s.account.id, 'topup', 1000, 59);
  var full = st.intents.pi_w.latest_charge, gets = 0;
  st.intents.pi_w.latest_charge = 'ch_w';
  t.fetch.on(S + '/payment_intents/pi_w', () => { gets++; if (gets === 2) st.intents.pi_w.latest_charge = full; return jsonResponse(st.intents.pi_w); }, 'GET');
  var ev = { id: 'evt_w', type: 'payment_intent.succeeded', data: { object: { id: 'pi_w', metadata: { account: String(s.account.id) } } } };
  assert.equal((await send(t, ev)).status, 200);
  assert.equal((await t.account(s.account.id)).balance_micros, 941 * 10000);
});

test('charge.updated (fee attached) credits once; other customers are ignored', async () => {
  var t = await setup();
  var st = stripeMock(t);
  var s = await t.signIn('sub-1');
  await t.db.prepare('UPDATE accounts SET stripe_customer = ? WHERE id = ?').bind('cus_1', s.account.id).run();
  st.pi('pi_c', s.account.id, 'topup', 2000, 88);
  var other = { id: 'evt_o', type: 'charge.updated', data: { object: { id: 'ch_o', status: 'succeeded', customer: 'cus_other', payment_intent: 'pi_c', balance_transaction: 'txn_o' } } };
  assert.equal((await send(t, other)).status, 200);
  assert.equal((await t.account(s.account.id)).balance_micros, 0);
  var ev = { id: 'evt_c', type: 'charge.updated', data: { object: { id: 'ch_pi_c', status: 'succeeded', customer: 'cus_1', payment_intent: 'pi_c', balance_transaction: 'txn_pi_c' } } };
  assert.equal((await send(t, ev)).status, 200);
  assert.equal((await send(t, { id: 'evt_c2', type: 'payment_intent.succeeded', data: { object: { id: 'pi_c', metadata: { account: String(s.account.id) } } } })).status, 200);
  assert.equal((await t.account(s.account.id)).balance_micros, (2000 - 88) * 10000);
  assert.equal(ledger(t, 'topup').length, 1);
});

test('fee in another settlement currency is converted back', async () => {
  var t = await setup();
  var st = stripeMock(t);
  var s = await t.signIn('sub-1');
  var p = st.pi('pi_eur', s.account.id, 'topup', 1000, 0);
  p.latest_charge.balance_transaction = { fee: 55, currency: 'eur', exchange_rate: 0.92 };
  await send(t, { id: 'evt_e', type: 'payment_intent.succeeded', data: { object: { id: 'pi_eur', metadata: { account: String(s.account.id) } } } });
  assert.equal(t.db.raw.prepare('SELECT fee_cents FROM payments').get().fee_cents, 60);
});

async function autoUser(t, st, opts) {
  var u = await t.user('auto-1');
  await t.db.prepare('UPDATE accounts SET stripe_customer = \'cus_1\', stripe_pm = \'pm_1\', auto_on = 1, auto_amount_cents = ?, auto_threshold_cents = ?, auto_cap_cents = ? WHERE id = ?')
    .bind(opts.x, opts.threshold, opts.y, u.accountId).run();
  void st;
  return u;
}

test('auto top-up: a charge that drops the balance below the threshold tops up X once', async () => {
  var t = await setup();
  var st = stripeMock(t);
  var u = await autoUser(t, st, { x: 1000, threshold: 500, y: 3000 });
  await t.setBalance(u.accountId, 5001000);   // $5.001
  t.fetch.on('https://maps.googleapis.com/maps/api/staticmap', () => new Response('png'));
  var r = await t.call('GET', '/p/maps/maps/api/staticmap?size=1x1', { headers: { authorization: 'Bearer ' + u.token } });
  assert.equal(r.headers.get('x-hub-balance'), '4999000');
  await t.settle();
  assert.equal(st.created.length, 1);
  var p = st.created[0].params;
  assert.equal(p.get('amount'), '1000');
  assert.equal(p.get('off_session'), 'true');
  assert.equal(p.get('confirm'), 'true');
  assert.equal(p.get('customer'), 'cus_1');
  assert.equal(p.get('payment_method'), 'pm_1');
  assert.equal(p.get('metadata[kind]'), 'auto');
  assert.match(st.created[0].key, /^auto-\d+-2026-12-1000$/);
  var a = await t.account(u.accountId);
  assert.equal(a.balance_micros, 4999000 + (1000 - 59) * 10000);   // credited right away
  assert.equal(a.auto_month_cents, 1000);
  assert.equal(a.auto_pending_at, null);
  // The webhook for the same payment doesn't credit again.
  await send(t, { id: 'evt_a', type: 'payment_intent.succeeded', data: { object: { id: 'pi_auto1', metadata: { account: String(u.accountId), kind: 'auto' } } } });
  assert.equal((await t.account(u.accountId)).balance_micros, a.balance_micros);
  assert.equal(ledger(t, 'auto').length, 1);
});

test('auto top-up: concurrent claims charge once; the monthly cap Y holds; a new month starts fresh', async () => {
  var t = await setup();
  var st = stripeMock(t);
  // Payments stay "processing", so the balance stays low and every debit wants a top-up.
  st.reply((p) => jsonResponse({ id: 'pi_p' + st.created.length, status: 'processing', amount: Number(p.get('amount')), metadata: {} }));
  var u = await autoUser(t, st, { x: 1000, threshold: 500, y: 2500 });
  await t.setBalance(u.accountId, 100);
  var results = await Promise.all([1, 2, 3, 4, 5].map(() => billing.maybeAutoTopUp(t.env, u.accountId)));
  assert.equal(results.filter((r) => r.claimed).length, 1);
  assert.equal(st.created.length, 1);
  // While one is pending, no second one.
  assert.equal((await billing.maybeAutoTopUp(t.env, u.accountId)).claimed, false);
  // Settle it (webhook), then the second fits (2000 <= 2500), the third doesn't (3000 > 2500).
  st.pi('pi_p1', u.accountId, 'auto', 1000, 59);
  await send(t, { id: 'evt_s1', type: 'payment_intent.succeeded', data: { object: { id: 'pi_p1', metadata: { account: String(u.accountId), kind: 'auto' } } } });
  await t.setBalance(u.accountId, 100);
  assert.equal((await billing.maybeAutoTopUp(t.env, u.accountId)).claimed, true);
  st.pi('pi_p2', u.accountId, 'auto', 1000, 59);
  await send(t, { id: 'evt_s2', type: 'payment_intent.succeeded', data: { object: { id: 'pi_p2', metadata: { account: String(u.accountId), kind: 'auto' } } } });
  await t.setBalance(u.accountId, 100);
  assert.equal((await billing.maybeAutoTopUp(t.env, u.accountId)).claimed, false);
  assert.equal(st.created.length, 2);
  assert.equal((await t.account(u.accountId)).auto_month_cents, 2000);
  // Next calendar month (UTC).
  clock.now = () => Date.parse('2027-01-01T00:00:01Z');
  assert.equal((await billing.maybeAutoTopUp(t.env, u.accountId)).claimed, true);
  var a = await t.account(u.accountId);
  assert.equal(a.auto_month, '2027-01');
  assert.equal(a.auto_month_cents, 1000);
  assert.notEqual(st.created[2].key, st.created[1].key);
});

test('auto top-up: not above the threshold, not when off, not without a saved card', async () => {
  var t = await setup();
  var st = stripeMock(t);
  var u = await autoUser(t, st, { x: 1000, threshold: 500, y: 3000 });
  await t.setBalance(u.accountId, 5000000);
  assert.equal((await billing.maybeAutoTopUp(t.env, u.accountId)).claimed, false);
  await t.setBalance(u.accountId, 0);
  await t.db.prepare('UPDATE accounts SET auto_on = 0 WHERE id = ?').bind(u.accountId).run();
  assert.equal((await billing.maybeAutoTopUp(t.env, u.accountId)).claimed, false);
  await t.db.prepare('UPDATE accounts SET auto_on = 1, stripe_pm = NULL WHERE id = ?').bind(u.accountId).run();
  assert.equal((await billing.maybeAutoTopUp(t.env, u.accountId)).claimed, false);
  assert.equal(st.created.length, 0);
});

test('auto top-up: a declined card turns auto top-up off and flags the account', async () => {
  var t = await setup();
  var st = stripeMock(t);
  st.reply(() => jsonResponse({ error: { type: 'card_error', code: 'card_declined', payment_intent: { id: 'pi_d', status: 'requires_payment_method' } } }, 402));
  var u = await autoUser(t, st, { x: 1000, threshold: 500, y: 3000 });
  await t.setBalance(u.accountId, 0);
  var r = await billing.maybeAutoTopUp(t.env, u.accountId);
  assert.equal(r.failed, true);
  var a = await t.account(u.accountId);
  assert.equal(a.auto_on, 0);
  assert.equal(a.flag, 'auto_topup_failed');
  assert.equal(a.auto_month_cents, 0);
  assert.equal(a.auto_pending_at, null);
  assert.ok(t.fetch.calls.some((c) => c.url === S + '/payment_intents/pi_d/cancel'));
  // The account page shows the flag; turning auto top-up back on clears it.
  var me = await (await t.call('GET', '/v1/me', { headers: { authorization: 'Bearer ' + u.session } })).json();
  assert.equal(me.account.flag, 'auto_topup_failed');
  var on = await t.call('POST', '/v1/billing/auto', { headers: { authorization: 'Bearer ' + u.session }, body: { on: true, amount_cents: 1000, threshold_cents: 500, cap_cents: 3000 } });
  assert.equal(on.status, 200);
  assert.equal((await t.account(u.accountId)).flag, null);
});

test('payment_intent.payment_failed for an auto top-up: off, flagged, claim released', async () => {
  var t = await setup();
  var st = stripeMock(t);
  st.reply((p) => jsonResponse({ id: 'pi_slow', status: 'processing', amount: Number(p.get('amount')), metadata: {} }));
  var u = await autoUser(t, st, { x: 1000, threshold: 500, y: 3000 });
  await t.setBalance(u.accountId, 0);
  await billing.maybeAutoTopUp(t.env, u.accountId);
  assert.equal((await t.account(u.accountId)).auto_month_cents, 1000);
  var ev = { id: 'evt_f', type: 'payment_intent.payment_failed', data: { object: { id: 'pi_slow', amount: 1000, metadata: { account: String(u.accountId), kind: 'auto' } } } };
  await send(t, ev);
  await send(t, Object.assign({}, ev, { id: 'evt_f2' }));
  var a = await t.account(u.accountId);
  assert.deepEqual([a.auto_on, a.flag, a.auto_month_cents, a.auto_pending_at], [0, 'auto_topup_failed', 0, null]);
});

test('auto top-up settings are checked', async () => {
  var t = await setup();
  var s = await t.signIn('sub-1');
  var h = { authorization: 'Bearer ' + s.session };
  var r = await t.call('POST', '/v1/billing/auto', { headers: h, body: { on: true, amount_cents: 1000, threshold_cents: 200, cap_cents: 3000 } });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error.message, /top-up first/);
  assert.equal((await t.call('POST', '/v1/billing/auto', { headers: h, body: { on: false, amount_cents: 100, cap_cents: 3000 } })).status, 400);
  assert.equal((await t.call('POST', '/v1/billing/auto', { headers: h, body: { on: false, amount_cents: 1000, cap_cents: 500 } })).status, 400);
  assert.equal((await t.call('POST', '/v1/billing/auto', { headers: h, body: { on: false, amount_cents: 1500, threshold_cents: 300, cap_cents: 4500 } })).status, 200);
  var a = await t.account(s.account.id);
  assert.deepEqual([a.auto_amount_cents, a.auto_threshold_cents, a.auto_cap_cents], [1500, 300, 4500]);
});

test('charge.refunded takes the refunded credit off the balance, once, partial then full', async () => {
  var t = await setup();
  var st = stripeMock(t);
  var s = await t.signIn('sub-1');
  st.pi('pi_r', s.account.id, 'topup', 2000, 88);
  await send(t, { id: 'evt_c', type: 'payment_intent.succeeded', data: { object: { id: 'pi_r', metadata: { account: String(s.account.id) } } } });
  await t.call('POST', '/v1/refund-request', { headers: { authorization: 'Bearer ' + s.session }, body: { note: 'moving on' } });
  var partial = { id: 'evt_r1', type: 'charge.refunded', data: { object: { id: 'ch_pi_r', payment_intent: 'pi_r', amount: 2000, amount_refunded: 500 } } };
  await send(t, partial);
  await send(t, Object.assign({}, partial, { id: 'evt_r1b' }));   // same refund state, new event id
  assert.equal((await t.account(s.account.id)).balance_micros, (2000 - 88 - 500) * 10000);
  await send(t, { id: 'evt_r2', type: 'charge.refunded', data: { object: { id: 'ch_pi_r', payment_intent: 'pi_r', amount: 2000, amount_refunded: 2000 } } });
  // Never more than was credited for that payment.
  assert.equal((await t.account(s.account.id)).balance_micros, 0);
  var rows = ledger(t, 'refund');
  assert.deepEqual(rows.map((r) => r.micros), [-5000000, -14120000]);
  assert.equal(t.db.raw.prepare('SELECT status FROM refund_requests').get().status, 'done');
});

test('refund requests: stored once while open; the admin page lists them; others get 403', async () => {
  var t = await setup();
  var u = await t.user('sub-1');
  var h = { authorization: 'Bearer ' + u.session };
  var a = await (await t.call('POST', '/v1/refund-request', { headers: h, body: { note: 'please' } })).json();
  var b = await (await t.call('POST', '/v1/refund-request', { headers: h, body: {} })).json();
  assert.equal(b.id, a.id);
  assert.equal(b.already, true);
  assert.equal((await t.call('GET', '/v1/admin/summary', { headers: h })).status, 403);
  var admin = await t.signIn('admin-sub');
  var ah = { authorization: 'Bearer ' + admin.session };
  var sum = await (await t.call('GET', '/v1/admin/summary', { headers: ah })).json();
  assert.equal(sum.accounts, 2);
  assert.equal(sum.refund_requests.length, 1);
  assert.equal(sum.refund_requests[0].balance_at_request, 10e6);
  assert.equal(sum.refund_requests[0].email, 'sub-1@example.com');
  assert.equal(sum.refund_requests[0].note, 'please');
  assert.equal(sum.refund_requests[0].payments, null);
  await t.call('POST', '/v1/admin/refunds/' + a.id, { headers: ah, body: { status: 'done' } });
  assert.equal(t.db.raw.prepare('SELECT status FROM refund_requests').get().status, 'done');
  var me = await (await t.call('GET', '/v1/me', { headers: ah })).json();
  assert.equal(me.account.admin, true);
});

test('delete account: personal fields, sessions, devices and the Stripe customer go; ledger rows stay', async () => {
  var t = await setup();
  stripeMock(t);
  var u = await t.user('sub-del');
  await t.db.prepare('UPDATE accounts SET stripe_customer = \'cus_1\', stripe_pm = \'pm_1\' WHERE id = ?').bind(u.accountId).run();
  t.fetch.on('https://maps.googleapis.com/maps/api/staticmap', () => new Response('png'));
  await t.call('GET', '/p/maps/maps/api/staticmap', { headers: { authorization: 'Bearer ' + u.token } });
  var r = await t.call('DELETE', '/v1/me', { headers: { authorization: 'Bearer ' + u.session } });
  assert.equal(r.status, 200);
  var a = await t.account(u.accountId);
  assert.equal(a.google_sub, null); assert.equal(a.email, null); assert.equal(a.stripe_customer, null); assert.equal(a.stripe_pm, null);
  assert.ok(a.deleted_at);
  assert.equal(t.db.raw.prepare('SELECT COUNT(*) AS n FROM sessions WHERE account_id = ?').get(u.accountId).n, 0);
  assert.equal(t.db.raw.prepare('SELECT COUNT(*) AS n FROM devices WHERE account_id = ?').get(u.accountId).n, 0);
  assert.equal(ledger(t, 'use').length, 1);
  assert.ok(t.fetch.calls.some((c) => c.method === 'DELETE' && c.url === S + '/customers/cus_1'));
  assert.equal((await t.call('GET', '/v1/me', { headers: { authorization: 'Bearer ' + u.session } })).status, 401);
  assert.equal((await t.call('GET', '/p/maps/maps/api/staticmap', { headers: { authorization: 'Bearer ' + u.token } })).status, 401);
  // Signing in again with the same Google account starts a fresh, empty account.
  var again = await t.signIn('sub-del');
  assert.notEqual(again.account.id, u.accountId);
  assert.equal(again.account.balance_micros, 0);
});

test('delete account from the website needs our Origin and clears the cookie', async () => {
  var t = await setup();
  var s = await t.signIn('sub-w');
  var link = await (await t.call('POST', '/v1/web-link', { headers: { authorization: 'Bearer ' + s.session } })).json();
  var cookie = (await t.call('POST', new URL(link.url).pathname, { headers: { origin: BASE } })).headers.get('set-cookie').split(';')[0];
  assert.equal((await t.call('POST', '/v1/account/delete', { headers: { cookie: cookie } })).status, 403);
  var r = await t.call('POST', '/v1/account/delete', { headers: { cookie: cookie, origin: BASE } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('set-cookie'), /Max-Age=0/);
});

test('usage: 30 days by app and by service', async () => {
  var t = await setup();
  var s = await t.signIn('sub-u');
  await t.setBalance(s.account.id, 10e6);
  var face = await t.device(s.session, 'face');
  var maps = await t.device(s.session, 'maps');
  t.fetch.on('https://maps.googleapis.com/maps/api/staticmap', () => new Response('png'));
  t.fetch.on('https://texttospeech.googleapis.com/v1/text:synthesize', () => jsonResponse({ audioContent: '' }));
  await t.call('GET', '/p/maps/maps/api/staticmap', { headers: { authorization: 'Bearer ' + face.token } });
  await t.call('GET', '/p/maps/maps/api/staticmap', { headers: { authorization: 'Bearer ' + maps.token } });
  await t.call('POST', '/p/tts/v1/text:synthesize', { headers: { authorization: 'Bearer ' + maps.token }, body: { input: { text: 'abcd' }, voice: { name: 'en-US-Standard-B' } } });
  var u = await (await t.call('GET', '/v1/usage', { headers: { authorization: 'Bearer ' + s.session } })).json();
  assert.equal(u.days, 30);
  assert.equal(u.requests, 3);
  assert.deepEqual(u.by_app.face, { requests: 1, micros: 2000 });
  assert.deepEqual(u.by_app.maps, { requests: 2, micros: 2016 });
  assert.deepEqual(u.by_service.maps, { requests: 2, micros: 4000 });
  assert.deepEqual(u.by_service.tts, { requests: 1, micros: 16 });
  clock.now = () => T0 + 31 * 86400000;
  var later = await (await t.call('GET', '/v1/usage', { headers: { authorization: 'Bearer ' + s.session } })).json();
  assert.equal(later.requests, 0);
});

test('public config and prices', async () => {
  var t = await setup();
  var c = await (await t.call('GET', '/v1/config')).json();
  assert.equal(c.name, 'Watch Hub');
  assert.equal(c.google_client_id, 'web-client.apps.googleusercontent.com');
  assert.equal(c.min_topup_cents, 500);
  var p = await (await t.call('GET', '/v1/prices')).json();
  assert.ok(p.gemini.length >= 5);
  assert.ok(p.maps.find((m) => m.sku === 'routes.enterprise').per_thousand === 15);
  assert.ok(p.examples.every((e) => e.micros > 0));
  assert.match(p.sources.gemini.url, /^https:/);
});
