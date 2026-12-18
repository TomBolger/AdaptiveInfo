import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, claimsFor, googleSigner, BASE, T0 } from './helpers.js';
import { clock, sha256hex } from '../src/util.js';

test('Google ID token: a valid one makes an account and a session; the same sub finds it again', async () => {
  var t = await setup();
  var a = await t.signIn('sub-1');
  assert.match(a.session, /^hs_[A-Za-z0-9_-]{43}$/);
  assert.equal(a.account.email, 'sub-1@example.com');
  assert.equal(a.account.balance_micros, 0);
  var b = await t.signIn('sub-1', { email: 'new@example.com' });
  assert.equal(b.account.id, a.account.id);
  assert.equal(b.account.email, 'new@example.com');
  // Google's keys were fetched once and reused.
  assert.equal(t.fetch.calls.filter((c) => c.url.indexOf('oauth2/v3/certs') > 0).length, 1);
  // Only the hash of the session is stored.
  var rows = t.db.raw.prepare('SELECT hash FROM sessions').all();
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.hash.length === 64 && r.hash !== a.session));
  var h = await sha256hex(a.session);
  assert.ok(rows.some((r) => r.hash === h));
});

test('Google ID token: a second accepted client ID (Android) works too', async () => {
  var t = await setup();
  var tok = await t.google.sign(claimsFor('sub-2', { aud: 'android-client.apps.googleusercontent.com' }));
  var r = await t.call('POST', '/v1/auth/google', { body: { id_token: tok } });
  assert.equal(r.status, 200);
});

test('Google ID token: wrong audience, issuer, expiry, signature, key or algorithm are refused', async () => {
  var t = await setup();
  var now = Math.floor(T0 / 1000);
  var other = await googleSigner('k1');   // same kid, different key: a forged signature
  var stranger = await googleSigner('k9');
  var cases = [
    ['wrong audience', await t.google.sign(claimsFor('x', { aud: 'someone-else' }))],
    ['wrong issuer', await t.google.sign(claimsFor('x', { iss: 'https://evil.example' }))],
    ['expired', await t.google.sign(claimsFor('x', { exp: now - 3600, iat: now - 7200 }))],
    ['issued in the future', await t.google.sign(claimsFor('x', { iat: now + 3600, exp: now + 7200 }))],
    ['bad signature', await other.sign(claimsFor('x'))],
    ['unknown key', await stranger.sign(claimsFor('x'))],
    ['wrong algorithm', await t.google.sign(claimsFor('x'), { alg: 'HS256' })],
    ['not a token', 'abc.def'],
    ['no subject', await t.google.sign(claimsFor(''))]
  ];
  for (var [why, tok] of cases) {
    var r = await t.call('POST', '/v1/auth/google', { body: { id_token: tok } });
    assert.equal(r.status, 401, why);
    var j = await r.json();
    assert.match(j.error.message, new RegExp(why.split(' ')[0], 'i'), why);
  }
  // Tampered payload with the original signature.
  var good = await t.google.sign(claimsFor('x'));
  var parts = good.split('.');
  parts[1] = Buffer.from(JSON.stringify(claimsFor('admin-sub'))).toString('base64url');
  var r2 = await t.call('POST', '/v1/auth/google', { body: { id_token: parts.join('.') } });
  assert.equal(r2.status, 401);
  assert.equal(t.db.raw.prepare('SELECT COUNT(*) AS n FROM accounts').get().n, 0);
});

test('Google ID token: no client IDs configured means no sign-in', async () => {
  var t = await setup({ GOOGLE_CLIENT_IDS: '' });
  var tok = await t.google.sign(claimsFor('x'));
  var r = await t.call('POST', '/v1/auth/google', { body: { id_token: tok } });
  assert.equal(r.status, 401);
});

test('devices: one token per app, listed, revoked; revoked tokens stop working', async () => {
  var t = await setup();
  var s = await t.signIn('sub-1');
  var auth = { authorization: 'Bearer ' + s.session };
  var face = await t.device(s.session, 'face');
  var billy = await t.device(s.session, 'billy');
  var maps = await t.device(s.session, 'maps');
  assert.match(face.token, /^hd_/);
  assert.deepEqual([face.app, billy.app, maps.app], ['face', 'billy', 'maps']);
  var bad = await t.call('POST', '/v1/devices', { headers: auth, body: { app: 'tesla' } });
  assert.equal(bad.status, 400);
  var list = await (await t.call('GET', '/v1/devices', { headers: auth })).json();
  assert.equal(list.devices.length, 3);
  assert.ok(!JSON.stringify(list).includes('hd_'));

  // A device token can read its balance.
  var me = await t.call('GET', '/v1/me', { headers: { authorization: 'Bearer ' + face.token } });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).device.app, 'face');

  // Someone else can't revoke it.
  var other = await t.signIn('sub-2');
  var no = await t.call('DELETE', '/v1/devices/' + face.id, { headers: { authorization: 'Bearer ' + other.session } });
  assert.equal(no.status, 404);

  var del = await t.call('DELETE', '/v1/devices/' + face.id, { headers: auth });
  assert.equal(del.status, 200);
  var after = await t.call('GET', '/v1/me', { headers: { authorization: 'Bearer ' + face.token } });
  assert.equal(after.status, 401);
  var proxied = await t.call('GET', '/p/gemini/v1beta/models', { headers: { authorization: 'Bearer ' + face.token } });
  assert.equal(proxied.status, 401);
  assert.equal((await proxied.json()).error.status, 'UNAUTHENTICATED');
  // A device token is not a session.
  var asSession = await t.call('GET', '/v1/devices', { headers: { authorization: 'Bearer ' + billy.token } });
  assert.equal(asSession.status, 401);
});

test('web link: one-time, short-lived, logs the website in with a secure cookie', async () => {
  var t = await setup();
  var s = await t.signIn('sub-1');
  var r = await t.call('POST', '/v1/web-link', { headers: { authorization: 'Bearer ' + s.session } });
  var link = await r.json();
  assert.ok(link.url.startsWith(BASE + '/link/hl_'));
  var path = new URL(link.url).pathname;

  // Opening it shows a button; nothing is used up yet.
  var page = await t.call('GET', path);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Open my account/);

  // Posting from elsewhere is refused.
  var cross = await t.call('POST', path, { headers: { origin: 'https://evil.example' } });
  assert.equal(cross.status, 303);
  assert.match(cross.headers.get('location'), /link=bad/);

  var ok = await t.call('POST', path, { headers: { origin: BASE } });
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get('location'), BASE + '/account');
  var setCookie = ok.headers.get('set-cookie');
  assert.match(setCookie, /^__Host-hub=hs_/);
  assert.match(setCookie, /HttpOnly/); assert.match(setCookie, /Secure/); assert.match(setCookie, /SameSite=Lax/); assert.match(setCookie, /Path=\//);
  var cookie = setCookie.split(';')[0];

  var again = await t.call('POST', path, { headers: { origin: BASE } });
  assert.match(again.headers.get('location'), /link=used/);

  var me = await t.call('GET', '/v1/me', { headers: { cookie: cookie } });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).account.email, 'sub-1@example.com');

  // Cookie-authenticated changes need our Origin.
  var noOrigin = await t.call('POST', '/v1/devices', { headers: { cookie: cookie }, body: { app: 'face' } });
  assert.equal(noOrigin.status, 403);
  var wrongOrigin = await t.call('POST', '/v1/devices', { headers: { cookie: cookie, origin: 'https://evil.example' }, body: { app: 'face' } });
  assert.equal(wrongOrigin.status, 403);
  var rightOrigin = await t.call('POST', '/v1/devices', { headers: { cookie: cookie, origin: BASE }, body: { app: 'face' } });
  assert.equal(rightOrigin.status, 200);

  // An app session can't be used as a website cookie.
  var asCookie = await t.call('GET', '/v1/me', { headers: { cookie: '__Host-hub=' + s.session } });
  assert.equal(asCookie.status, 401);

  // Sign out ends the website session.
  var out = await t.call('POST', '/v1/auth/signout', { headers: { cookie: cookie, origin: BASE } });
  assert.match(out.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await t.call('GET', '/v1/me', { headers: { cookie: cookie } })).status, 401);
});

test('web link: expires after five minutes', async () => {
  var t = await setup();
  var s = await t.signIn('sub-1');
  var link = await (await t.call('POST', '/v1/web-link', { headers: { authorization: 'Bearer ' + s.session } })).json();
  clock.now = () => T0 + 6 * 60000;
  var r = await t.call('POST', new URL(link.url).pathname, { headers: { origin: BASE } });
  assert.match(r.headers.get('location'), /link=used/);
});

test('website sign-in with Google Identity Services sets the cookie, only from our origin', async () => {
  var t = await setup();
  var tok = await t.google.sign(claimsFor('sub-w'));
  var bad = await t.call('POST', '/v1/auth/google', { headers: { origin: 'https://evil.example' }, body: { id_token: tok, web: true } });
  assert.equal(bad.status, 403);
  var r = await t.call('POST', '/v1/auth/google', { headers: { origin: BASE }, body: { id_token: tok, web: true } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('set-cookie'), /^__Host-hub=hs_.*HttpOnly; Secure; SameSite=Lax/);
  assert.equal((await r.json()).session, undefined);
});

test('sessions expire', async () => {
  var t = await setup();
  var s = await t.signIn('sub-1');
  clock.now = () => T0 + 181 * 86400000;
  var r = await t.call('GET', '/v1/me', { headers: { authorization: 'Bearer ' + s.session } });
  assert.equal(r.status, 401);
});

test('private testing (Stripe test key): only listed accounts sign in or use the proxy', async () => {
  var t = await setup({ STRIPE_SECRET_KEY: 'sk_test_x', ADMIN_SUBS: 'sub-admin', TESTER_SUBS: 'sub-tester' });
  assert.equal((await (await t.call('GET', '/v1/config')).json()).private_testing, true);
  var tok = await t.google.sign(claimsFor('sub-stranger'));
  var r = await t.call('POST', '/v1/auth/google', { body: { id_token: tok } });
  assert.equal(r.status, 403);
  assert.match((await r.json()).error.message, /private testing/);
  assert.equal(t.db.raw.prepare('SELECT COUNT(*) AS n FROM accounts').get().n, 0);
  assert.ok((await t.signIn('sub-admin')).session);
  assert.ok((await t.signIn('sub-tester')).session);
  // An account made before the limit (e.g. while open) loses its devices and sessions.
  var t2 = await setup();
  var u = await t2.user('sub-old');
  t2.env.STRIPE_SECRET_KEY = 'rk_test_y';
  var p = await t2.call('POST', '/p/gemini/v1beta/models/gemini-3.8-flash:generateContent', { headers: { authorization: 'Bearer ' + u.token }, body: {} });
  assert.equal(p.status, 401);
  assert.equal((await t2.call('GET', '/v1/me', { headers: { authorization: 'Bearer ' + u.session } })).status, 401);
  t2.env.OPEN_SIGNUP = 'no';
  t2.env.STRIPE_SECRET_KEY = 'sk_live_z';
  assert.equal((await t2.call('GET', '/v1/me', { headers: { authorization: 'Bearer ' + u.session } })).status, 401);
  delete t2.env.OPEN_SIGNUP;
  assert.equal((await t2.call('GET', '/v1/me', { headers: { authorization: 'Bearer ' + u.session } })).status, 200);
});
