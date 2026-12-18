// The account API used by Billy Companion (Bearer session) and the website (cookie session).

import { clock, json, fail, readJson, list, privateTesting, mayUse, publicUrl, usd, monthKey, num, esc, SERVICE_NAME } from './util.js';
import * as auth from './auth.js';
import * as billing from './billing.js';
import { usage, dailyLimitMicros, spentToday, MICROS_PER_CENT } from './ledger.js';
import * as prices from './prices.js';
import * as cost from './cost.js';

function webClientId(env) { return list(env.GOOGLE_CLIENT_IDS)[0] || null; }

// State-changing requests that ride on the website's cookie must come from our own pages.
export function originOk(req, env) {
  var o = req.headers.get('origin');
  if (!o) return false;
  var allowed = [new URL(req.url).origin];
  if (env.PUBLIC_URL) allowed.push(new URL(env.PUBLIC_URL).origin);
  return allowed.indexOf(o) >= 0;
}

export function isAdmin(env, account) {
  return !!(account && account.google_sub && list(env.ADMIN_SUBS).indexOf(account.google_sub) >= 0);
}

export function config(env) {
  return json({
    name: SERVICE_NAME,
    google_client_id: webClientId(env),
    billing: billing.configured(env),
    private_testing: privateTesting(env),
    min_topup_cents: billing.minTopup(env),
    max_topup_cents: billing.maxTopup(env),
    daily_limit_micros: dailyLimitMicros(env)
  });
}

// GET /v1/prices: everything the pricing page shows, straight from prices.js.
export function priceList(env) {
  var now = clock.now();
  var gem = Object.keys(prices.GEMINI).map(function (id) {
    var m = prices.GEMINI[id];
    return { id: id, label: m.label, now: cost.geminiRates(id, now), periods: m.periods, search: prices.SEARCH[m.search] };
  });
  var ex = function (label, c) { return { label: label, micros: c.micros }; };
  var flash = 'gemini-3.8-flash';
  return json({
    read: prices.READ,
    sources: prices.SOURCES,
    gemini: gem,
    search: prices.SEARCH,
    maps: Object.keys(prices.MAPS).map(function (k) { return { sku: k, label: prices.MAPS[k].label, per_thousand: prices.MAPS[k].perThousand }; }),
    tts: Object.keys(prices.TTS).map(function (k) { return { type: k, label: prices.TTS[k].label, per_million: prices.TTS[k].perMillion }; }),
    examples: [
      ex('A question to Billy (about 4,000 tokens in, 400 out, ' + prices.GEMINI[flash].label + ')',
         cost.geminiCost(flash, { prompt: 4000, cached: 0, toolUse: 0, audio: 0, output: 400, thoughts: 0 }, false, now)),
      ex('The same question answered with Google Search',
         cost.geminiCost(flash, { prompt: 4000, cached: 0, toolUse: 0, audio: 0, output: 400, thoughts: 0 }, true, now)),
      ex('A drive route with live traffic on the map', cost.mapsCost('routes.enterprise')),
      ex('A walking route (no traffic)', cost.mapsCost('routes.essentials')),
      ex('A place with its rating and hours', cost.mapsCost('places.text.enterprise')),
      ex('A place photo', cost.mapsCost('places.photo')),
      ex('A map image', cost.mapsCost('maps.static')),
      ex('A spoken turn instruction (about 40 characters)', cost.ttsCost({ input: { text: new Array(41).join('x') } }))
    ],
    stripe_fee: '2.9% + $0.30 for US cards (Stripe\'s standard price); the exact fee is shown for each top-up',
    min_topup_cents: billing.minTopup(env)
  }, 200, { 'cache-control': 'public, max-age=300' });
}

function accountView(env, a) {
  var month = monthKey(clock.now());
  return {
    id: a.id,
    email: a.email,
    balance_micros: a.balance_micros,
    balance: usd(a.balance_micros),
    spent_today_micros: spentToday(a),
    daily_limit_micros: dailyLimitMicros(env),
    has_card: !!a.stripe_pm,
    flag: a.flag || null,
    auto: {
      on: !!a.auto_on,
      amount_cents: a.auto_amount_cents,
      threshold_cents: a.auto_threshold_cents,
      cap_cents: a.auto_cap_cents,
      month_used_cents: a.auto_month === month ? a.auto_month_cents : 0,
      pending: !!a.auto_pending_at
    },
    admin: isAdmin(env, a),
    created_at: a.created_at
  };
}

async function devicesOf(env, accountId) {
  return (await env.DB.prepare('SELECT id, app, label, created_at, last_used_at FROM devices WHERE account_id = ? AND revoked_at IS NULL ORDER BY id')
    .bind(accountId).all()).results || [];
}

async function me(env, s) {
  var a = s.account;
  var pays = (await env.DB.prepare('SELECT pi, kind, amount_cents, fee_cents, credit_micros, refunded_cents, created_at FROM payments WHERE account_id = ? ORDER BY created_at DESC LIMIT 20')
    .bind(a.id).all()).results || [];
  var refunds = (await env.DB.prepare('SELECT id, at, balance_micros, status, done_at FROM refund_requests WHERE account_id = ? ORDER BY at DESC LIMIT 10')
    .bind(a.id).all()).results || [];
  return json({ account: accountView(env, a), devices: await devicesOf(env, a.id), payments: pays, refund_requests: refunds });
}

async function signIn(req, env) {
  var input;
  try { input = await readJson(req, 16 * 1024); } catch (e) { return fail(400, 'Bad request.'); }
  var web = !!input.web;
  if (web && !originOk(req, env)) return fail(403, 'Wrong origin.');
  var claims;
  try { claims = await auth.verifyGoogleIdToken(input.id_token, env); }
  catch (e) { return fail(401, 'Google sign-in was not accepted (' + e.message + ').'); }
  if (!mayUse(env, claims.sub)) return fail(403, SERVICE_NAME + ' is in private testing. It opens to everyone soon.');
  var account = await auth.accountFor(env, claims);
  var token = await auth.newSession(env, account.id, web ? 'web' : 'app');
  if (web) return json({ ok: true }, 200, { 'set-cookie': auth.sessionCookie(token) });
  return json({ session: token, account: accountView(env, account) });
}

async function setAuto(req, env, s) {
  var input;
  try { input = await readJson(req); } catch (e) { return fail(400, 'Bad request.'); }
  var a = s.account, on = !!input.on;
  var amount = Math.round(num(input.amount_cents, a.auto_amount_cents));
  var threshold = Math.round(num(input.threshold_cents, a.auto_threshold_cents));
  var cap = Math.round(num(input.cap_cents, a.auto_cap_cents));
  if (amount < billing.minTopup(env) || amount > billing.maxTopup(env)) return fail(400, 'The top-up amount must be between ' + usd(billing.minTopup(env) * MICROS_PER_CENT) + ' and ' + usd(billing.maxTopup(env) * MICROS_PER_CENT) + '.');
  if (threshold < 0 || threshold > 100000) return fail(400, 'The low-balance level must be between $0 and $1,000.');
  if (cap < amount || cap > 100000) return fail(400, 'The monthly limit must be at least the top-up amount and at most $1,000.');
  if (on && !a.stripe_pm) return fail(400, 'Make one top-up first: that saves your card for automatic top-ups.');
  await env.DB.prepare('UPDATE accounts SET auto_on = ?, auto_amount_cents = ?, auto_threshold_cents = ?, auto_cap_cents = ?, flag = CASE WHEN ? = 1 THEN NULL ELSE flag END WHERE id = ?')
    .bind(on ? 1 : 0, amount, threshold, cap, on ? 1 : 0, a.id).run();
  return json({ ok: true });
}

async function deleteAccount(env, s) {
  var a = s.account, now = clock.now();
  await env.DB.batch([
    env.DB.prepare('UPDATE accounts SET google_sub = NULL, email = NULL, stripe_customer = NULL, stripe_pm = NULL, auto_on = 0, deleted_at = ? WHERE id = ?').bind(now, a.id),
    env.DB.prepare('DELETE FROM sessions WHERE account_id = ?').bind(a.id),
    env.DB.prepare('DELETE FROM devices WHERE account_id = ?').bind(a.id),
    env.DB.prepare('DELETE FROM web_links WHERE account_id = ?').bind(a.id)
  ]);
  await billing.forgetCustomer(env, a.stripe_customer);
  return json({ ok: true }, 200, s.via === 'cookie' ? { 'set-cookie': auth.sessionCookie(null) } : {});
}

async function adminSummary(env) {
  var since = clock.now() - 30 * 86400000;
  var one = function (sql, args) { var st = env.DB.prepare(sql); return (args ? st.bind.apply(st, args) : st).first(); };
  var accounts = await one('SELECT COUNT(*) AS n, SUM(balance_micros) AS balance FROM accounts WHERE deleted_at IS NULL');
  var deleted = await one('SELECT COUNT(*) AS n FROM accounts WHERE deleted_at IS NOT NULL');
  var active = await one('SELECT COUNT(DISTINCT account_id) AS n FROM ledger WHERE kind = \'use\' AND at >= ?', [since]);
  var paid = await one('SELECT COUNT(*) AS n, SUM(amount_cents) AS amount, SUM(fee_cents) AS fees, SUM(credit_micros) AS credit, SUM(refunded_cents) AS refunded FROM payments');
  var used = await one('SELECT -SUM(micros) AS micros, COUNT(*) AS n FROM ledger WHERE kind = \'use\' AND at >= ?', [since]);
  var byService = (await env.DB.prepare('SELECT service, COUNT(*) AS requests, -SUM(micros) AS micros FROM ledger WHERE kind = \'use\' AND at >= ? GROUP BY service').bind(since).all()).results || [];
  var flagged = (await env.DB.prepare('SELECT id, email, flag, balance_micros FROM accounts WHERE flag IS NOT NULL AND deleted_at IS NULL LIMIT 100').all()).results || [];
  var refunds = (await env.DB.prepare(
    'SELECT r.id, r.at, r.account_id, r.balance_micros AS balance_at_request, r.note, r.status, r.done_at, a.email, a.balance_micros AS balance_now, a.stripe_customer, ' +
    '(SELECT group_concat(p.pi, \' \') FROM payments p WHERE p.account_id = r.account_id AND p.refunded_cents < p.amount_cents) AS payments ' +
    'FROM refund_requests r LEFT JOIN accounts a ON a.id = r.account_id ORDER BY (r.status = \'open\') DESC, r.at DESC LIMIT 200').all()).results || [];
  return json({
    accounts: accounts.n, deleted_accounts: deleted.n, active_30d: active.n,
    balances_micros: accounts.balance || 0,
    payments: { count: paid.n, amount_cents: paid.amount || 0, fee_cents: paid.fees || 0, credit_micros: paid.credit || 0, refunded_cents: paid.refunded || 0 },
    usage_30d: { micros: used.micros || 0, requests: used.n, by_service: byService },
    flagged: flagged, refund_requests: refunds
  });
}

// GET /link/<token>: a page with one button, so link previewers can't use the link up. (Its script
// presses it.) Referrer policy same-origin, not no-referrer: with no-referrer the form's Origin
// header would be "null" and the POST would be refused.
export function linkPage(token) {
  return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + esc(SERVICE_NAME) + '</title><link rel="stylesheet" href="/style.css"><body data-page="link" data-title="Sign in"><main>' +
    '<h1>' + esc(SERVICE_NAME) + '</h1><p>Open your account on this browser.</p>' +
    '<form method="post" action="/link/' + encodeURIComponent(token) + '"><button type="submit">Open my account</button></form>' +
    '<script src="/app.js"></script></main></body></html>',
    { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'same-origin',
      'content-security-policy': "default-src 'self'; form-action 'self'; frame-ancestors 'none'" } });
}

// POST /link/<token>
export async function useLink(req, env, token) {
  var base = publicUrl(env, req);
  if (!originOk(req, env)) return new Response(null, { status: 303, headers: { location: base + '/login?link=bad' } });
  var accountId = await auth.takeWebLink(env, token);
  if (!accountId) return new Response(null, { status: 303, headers: { location: base + '/login?link=used' } });
  var session = await auth.newSession(env, accountId, 'web');
  return new Response(null, { status: 303, headers: { location: base + '/account', 'set-cookie': auth.sessionCookie(session), 'cache-control': 'no-store' } });
}

export async function route(req, env, ctx, path) {
  var method = req.method;
  if (path === '/v1/config' && method === 'GET') return config(env);
  if (path === '/v1/prices' && method === 'GET') return priceList(env);
  if (path === '/v1/auth/google' && method === 'POST') return signIn(req, env);

  // A device token may read its own balance.
  if (path === '/v1/me' && method === 'GET' && /^Bearer\s+hd_/i.test(req.headers.get('authorization') || '')) {
    var d = await auth.device(req, env);
    if (!d) return fail(401, 'This app is not linked any more.');
    return json({ device: { id: d.device.id, app: d.device.app }, balance_micros: d.account.balance_micros, balance: usd(d.account.balance_micros) });
  }

  var s = await auth.session(req, env);
  if (!s) return fail(401, 'Please sign in.');
  if (method !== 'GET' && s.via === 'cookie' && !originOk(req, env)) return fail(403, 'Wrong origin.');
  var a = s.account, input, m;

  if (path === '/v1/me' && method === 'GET') return me(env, s);
  if (path === '/v1/auth/signout' && method === 'POST') {
    await auth.endSession(env, s.sessionId);
    return json({ ok: true }, 200, s.via === 'cookie' ? { 'set-cookie': auth.sessionCookie(null) } : {});
  }
  if (path === '/v1/usage' && method === 'GET') {
    var days = Math.min(90, Math.max(1, Math.round(num(new URL(req.url).searchParams.get('days'), 30))));
    return json(await usage(env, a.id, days));
  }
  if (path === '/v1/devices' && method === 'GET') return json({ devices: await devicesOf(env, a.id) });
  if (path === '/v1/devices' && method === 'POST') {
    try { input = await readJson(req); } catch (e) { return fail(400, 'Bad request.'); }
    try { return json(await auth.newDevice(env, a.id, String(input.app || ''), input.label)); }
    catch (e) { return fail(400, e.message); }
  }
  if ((m = /^\/v1\/devices\/(\d+)$/.exec(path)) && method === 'DELETE') {
    return (await auth.revokeDevice(env, a.id, m[1])) ? json({ ok: true }) : fail(404, 'No such app link.');
  }
  if (path === '/v1/web-link' && method === 'POST') {
    var link = await auth.newWebLink(env, a.id);
    return json({ url: publicUrl(env, req) + '/link/' + link.token, expires_in: link.expiresIn });
  }
  if (path === '/v1/billing/checkout' && method === 'POST') {
    if (!billing.configured(env)) return fail(503, 'Payments are not set up yet.');
    try { input = await readJson(req); } catch (e) { return fail(400, 'Bad request.'); }
    var amount = Math.round(Number(input.amount_cents));
    if (!isFinite(amount) || amount < billing.minTopup(env) || amount > billing.maxTopup(env)) {
      return fail(400, 'Choose an amount between ' + usd(billing.minTopup(env) * MICROS_PER_CENT) + ' and ' + usd(billing.maxTopup(env) * MICROS_PER_CENT) + '.');
    }
    try { return json(await billing.checkout(env, req, a, amount)); }
    catch (e) { return fail(502, 'Payment page could not be opened. Try again.'); }
  }
  if (path === '/v1/billing/auto' && method === 'POST') return setAuto(req, env, s);
  if (path === '/v1/refund-request' && method === 'POST') {
    try { input = await readJson(req); } catch (e) { return fail(400, 'Bad request.'); }
    var open = await env.DB.prepare('SELECT id FROM refund_requests WHERE account_id = ? AND status = \'open\'').bind(a.id).first();
    if (open) return json({ ok: true, id: open.id, already: true });
    var r = await env.DB.prepare('INSERT INTO refund_requests (account_id, at, balance_micros, note) VALUES (?, ?, ?, ?) RETURNING id')
      .bind(a.id, clock.now(), a.balance_micros, input.note ? String(input.note).slice(0, 500) : null).first();
    return json({ ok: true, id: r.id });
  }
  if ((path === '/v1/me' && method === 'DELETE') || (path === '/v1/account/delete' && method === 'POST')) return deleteAccount(env, s);

  if (path.indexOf('/v1/admin/') === 0) {
    if (!isAdmin(env, a)) return fail(403, 'Not an admin.');
    if (path === '/v1/admin/summary' && method === 'GET') return adminSummary(env);
    if ((m = /^\/v1\/admin\/refunds\/(\d+)$/.exec(path)) && method === 'POST') {
      try { input = await readJson(req); } catch (e) { return fail(400, 'Bad request.'); }
      var done = input.status === 'done';
      await env.DB.prepare('UPDATE refund_requests SET status = ?, done_at = ? WHERE id = ?').bind(done ? 'done' : 'open', done ? clock.now() : null, Number(m[1])).run();
      return json({ ok: true });
    }
  }
  return fail(404, 'Not found.');
}
