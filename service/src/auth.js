// Sign-in and the three kinds of token.
//
//   Google ID token  -> verified here (RS256 against Google's published keys), never stored
//   session  hs_...  Billy Companion (Bearer) or the website (cookie); 180 / 30 days
//   device   hd_...  one per app install (face | billy | maps); until revoked
//   link     hl_...  one-time, 5 minutes: opens the website already signed in
//
// Only SHA-256 hashes of tokens are stored.

import { clock, sha256hex, newToken, unb64url, list, cookie, mayUse } from './util.js';

var JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
var ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];
var SKEW_S = 60;
export var COOKIE = '__Host-hub';
export var APPS = ['face', 'billy', 'maps'];
var DAY = 86400000;
var APP_SESSION_MS = 180 * DAY, WEB_SESSION_MS = 30 * DAY, LINK_MS = 5 * 60000;
var MAX_DEVICES = 30;

// Google's keys, kept until their Cache-Control max-age runs out (or a token names a key we lack,
// at most once a minute).
var jwks = { keys: {}, until: 0, fetched: 0 };
export function resetKeyCache() { jwks = { keys: {}, until: 0, fetched: 0 }; }

async function googleKey(kid) {
  var now = clock.now();
  if (jwks.keys[kid] && now < jwks.until) return jwks.keys[kid];
  if (now < jwks.until && now - jwks.fetched < 60000) return null;
  var r = await fetch(JWKS_URL);
  if (!r.ok) throw new Error('Google keys unavailable');
  var maxAge = /max-age=(\d+)/.exec(r.headers.get('cache-control') || '');
  var body = await r.json(), keys = {};
  for (var i = 0; i < (body.keys || []).length; i++) {
    var k = body.keys[i];
    if (k.kty !== 'RSA' || !k.kid) continue;
    keys[k.kid] = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: k.n, e: k.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  }
  jwks = { keys: keys, fetched: now, until: now + (maxAge ? Number(maxAge[1]) * 1000 : 3600000) };
  return keys[kid] || null;
}

function part(s) { return JSON.parse(new TextDecoder().decode(unb64url(s))); }

// -> the token's claims, or throws with a short reason.
export async function verifyGoogleIdToken(token, env) {
  var bits = String(token || '').split('.');
  if (bits.length !== 3) throw new Error('not a token');
  var head, claims;
  try { head = part(bits[0]); claims = part(bits[1]); } catch (e) { throw new Error('not a token'); }
  if (head.alg !== 'RS256' || !head.kid) throw new Error('wrong algorithm');
  var key = await googleKey(head.kid);
  if (!key) throw new Error('unknown key');
  var ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64url(bits[2]),
    new TextEncoder().encode(bits[0] + '.' + bits[1]));
  if (!ok) throw new Error('bad signature');
  var now = Math.floor(clock.now() / 1000);
  if (ISSUERS.indexOf(claims.iss) < 0) throw new Error('wrong issuer');
  var auds = list(env.GOOGLE_CLIENT_IDS);
  if (!auds.length || auds.indexOf(claims.aud) < 0) throw new Error('wrong audience');
  if (typeof claims.exp !== 'number' || claims.exp < now - SKEW_S) throw new Error('expired');
  if (typeof claims.iat === 'number' && claims.iat > now + SKEW_S) throw new Error('issued in the future');
  if (!claims.sub) throw new Error('no subject');
  return claims;
}

// The account for a Google sign-in, made on first sign-in. Only the email is kept (for billing).
export async function accountFor(env, claims) {
  var email = claims.email && claims.email_verified !== false ? String(claims.email).slice(0, 200) : null;
  return env.DB.prepare(
    'INSERT INTO accounts (google_sub, email, created_at) VALUES (?, ?, ?) ' +
    'ON CONFLICT(google_sub) DO UPDATE SET email = COALESCE(excluded.email, accounts.email) RETURNING *'
  ).bind(String(claims.sub), email, clock.now()).first();
}

export async function newSession(env, accountId, kind) {
  var token = newToken('hs_'), now = clock.now();
  await env.DB.prepare('INSERT INTO sessions (account_id, kind, hash, created_at, expires_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(accountId, kind, await sha256hex(token), now, now + (kind === 'web' ? WEB_SESSION_MS : APP_SESSION_MS), now).run();
  return token;
}

export function sessionCookie(token, maxAgeS) {
  return COOKIE + '=' + (token || '') + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' +
    (token ? (maxAgeS || WEB_SESSION_MS / 1000) : 0);
}

function bearer(req) {
  var m = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') || '');
  return m ? m[1] : null;
}

// The signed-in account from a session (Bearer hs_ for the apps, the cookie for the website).
// -> {account, sessionId, kind, via: 'bearer' | 'cookie'} or null
export async function session(req, env) {
  var b = bearer(req), via = 'bearer', token = b;
  if (!token || token.indexOf('hs_') !== 0) { token = cookie(req, COOKIE); via = 'cookie'; }
  if (!token || token.indexOf('hs_') !== 0) return null;
  var now = clock.now();
  var row = await env.DB.prepare(
    'SELECT s.id AS sid, s.kind AS skind, s.expires_at AS sexp, a.* FROM sessions s JOIN accounts a ON a.id = s.account_id ' +
    'WHERE s.hash = ? AND a.deleted_at IS NULL'
  ).bind(await sha256hex(token)).first();
  if (!row || row.sexp < now || !mayUse(env, row.google_sub)) return null;
  if (via === 'cookie' && row.skind !== 'web') return null;
  var sid = row.sid, kind = row.skind;
  delete row.sid; delete row.skind; delete row.sexp;
  return { account: row, sessionId: sid, kind: kind, via: via };
}

export async function endSession(env, sessionId) {
  await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(sessionId).run();
}

export async function newDevice(env, accountId, app, label) {
  if (APPS.indexOf(app) < 0) throw new Error('app must be face, billy or maps');
  var count = await env.DB.prepare('SELECT COUNT(*) AS n FROM devices WHERE account_id = ? AND revoked_at IS NULL').bind(accountId).first();
  if (count.n >= MAX_DEVICES) throw new Error('Too many linked apps. Remove one first.');
  var token = newToken('hd_'), now = clock.now();
  var row = await env.DB.prepare('INSERT INTO devices (account_id, app, label, hash, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id')
    .bind(accountId, app, label ? String(label).replace(/[^\w .'()-]/g, '').slice(0, 40) : null, await sha256hex(token), now).first();
  return { id: row.id, app: app, token: token };
}

export async function revokeDevice(env, accountId, id) {
  var r = await env.DB.prepare('UPDATE devices SET revoked_at = ? WHERE id = ? AND account_id = ? AND revoked_at IS NULL')
    .bind(clock.now(), Number(id), accountId).run();
  return r.meta.changes > 0;
}

// A device token, counted against its per-minute limit in the same write.
// -> {device: {id, app, account_id, rl_n}, account} or null
export async function device(req, env) {
  var token = bearer(req);
  if (!token || token.indexOf('hd_') !== 0) return null;
  var now = clock.now(), minute = Math.floor(now / 60000);
  var d = await env.DB.prepare(
    'UPDATE devices SET last_used_at = ?, rl_n = CASE WHEN rl_win = ? THEN rl_n + 1 ELSE 1 END, rl_win = ? ' +
    'WHERE hash = ? AND revoked_at IS NULL RETURNING id, app, account_id, rl_n'
  ).bind(now, minute, minute, await sha256hex(token)).first();
  if (!d) return null;
  var a = await env.DB.prepare('SELECT * FROM accounts WHERE id = ? AND deleted_at IS NULL').bind(d.account_id).first();
  return a && mayUse(env, a.google_sub) ? { device: d, account: a } : null;
}

export async function newWebLink(env, accountId) {
  var token = newToken('hl_'), now = clock.now();
  await env.DB.prepare('INSERT INTO web_links (hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256hex(token), accountId, now, now + LINK_MS).run();
  await env.DB.prepare('DELETE FROM web_links WHERE expires_at < ?').bind(now - DAY).run();
  return { token: token, expiresIn: LINK_MS / 1000 };
}

// Uses up a link: only the first call gets the account.
export async function takeWebLink(env, token) {
  if (!token || token.indexOf('hl_') !== 0) return null;
  var now = clock.now();
  var row = await env.DB.prepare('UPDATE web_links SET used_at = ? WHERE hash = ? AND used_at IS NULL AND expires_at > ? RETURNING account_id')
    .bind(now, await sha256hex(token), now).first();
  return row ? row.account_id : null;
}
