// Test stand-ins: D1 on node:sqlite, a fetch mock for Google and Stripe, Google's signing key.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import worker from '../src/worker.js';
import { clock } from '../src/util.js';
import { resetKeyCache } from '../src/auth.js';

var here = fileURLToPath(new URL('.', import.meta.url));

function conv(v) {
  if (v === undefined) throw new Error('D1_TYPE_ERROR: undefined is not a supported value');
  if (v === true) return 1;
  if (v === false) return 0;
  return v;
}
function plain(r) { return r ? Object.assign({}, r) : r; }

class Stmt {
  constructor(db, sql, args) { this.db = db; this.sql = sql; this.args = args || []; }
  bind() { return new Stmt(this.db, this.sql, Array.from(arguments).map(conv)); }
  exec() {
    var st = this.db.prepare(this.sql);
    if (/^\s*(SELECT|WITH)\b/i.test(this.sql) || /\bRETURNING\b/i.test(this.sql)) {
      var rows = st.all.apply(st, this.args).map(plain);
      return { results: rows, success: true, meta: { changes: /^\s*SELECT/i.test(this.sql) ? 0 : rows.length } };
    }
    var r = st.run.apply(st, this.args);
    return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
  async first(col) { var r = this.exec().results[0]; if (!r) return null; return col ? r[col] : r; }
  async all() { return this.exec(); }
  async run() { return this.exec(); }
}

export function d1() {
  var db = new DatabaseSync(':memory:');
  readdirSync(here + '../migrations').sort().forEach(function (f) { db.exec(readFileSync(here + '../migrations/' + f, 'utf8')); });
  return {
    raw: db,
    prepare: function (sql) { return new Stmt(db, sql); },
    batch: async function (stmts) {
      db.exec('BEGIN');
      try { var out = stmts.map(function (s) { return s.exec(); }); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    exec: async function (sql) { db.exec(sql); }
  };
}

// fetch mock: routes by URL prefix; records every call.
export function mockFetch() {
  var routes = [], calls = [];
  var f = async function (input, init) {
    init = init || {};
    var url = typeof input === 'string' ? input : input.url;
    var headers = new Headers(init.headers || {});
    var body = init.body == null ? null : typeof init.body === 'string' ? init.body : new Uint8Array(init.body);
    var call = { url: url, method: init.method || 'GET', headers: headers, body: body };
    calls.push(call);
    for (var i = 0; i < routes.length; i++) {
      if (url.indexOf(routes[i][0]) === 0 && (!routes[i][2] || routes[i][2] === call.method)) return routes[i][1](call);
    }
    throw new Error('unmocked fetch: ' + call.method + ' ' + url);
  };
  f.on = function (prefix, fn, method) { routes.unshift([prefix, fn, method]); return f; };
  f.calls = calls;
  f.reset = function () { calls.length = 0; };
  return f;
}

export function jsonResponse(obj, status, headers) {
  return new Response(JSON.stringify(obj), { status: status || 200, headers: Object.assign({ 'content-type': 'application/json' }, headers || {}) });
}

// A Google stand-in: an RSA key published at the JWKS address, and ID tokens signed with it.
export async function googleSigner(kid) {
  var kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  var jwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  jwk.kid = kid || 'k1'; jwk.alg = 'RS256'; jwk.use = 'sig';
  return {
    jwk: jwk,
    sign: async function (claims, header) {
      var enc = function (o) { return Buffer.from(JSON.stringify(o)).toString('base64url'); };
      var h = enc(Object.assign({ alg: 'RS256', kid: jwk.kid, typ: 'JWT' }, header || {}));
      var p = enc(claims);
      var sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(h + '.' + p));
      return h + '.' + p + '.' + Buffer.from(sig).toString('base64url');
    }
  };
}

export var CLIENT_ID = 'web-client.apps.googleusercontent.com';
export var BASE = 'https://hub.example';
export var T0 = Date.parse('2026-12-17T12:00:00Z');

export function claimsFor(sub, extra) {
  var now = Math.floor(clock.now() / 1000);
  return Object.assign({ iss: 'https://accounts.google.com', aud: CLIENT_ID, sub: sub, email: sub + '@example.com',
    email_verified: true, iat: now, exp: now + 3600 }, extra || {});
}

// Everything a test needs: env, ctx, fetch mock, a signer and helpers to call the worker.
export async function setup(over) {
  resetKeyCache();
  clock.now = function () { return T0; };
  var env = Object.assign({
    DB: d1(), GOOGLE_CLIENT_IDS: CLIENT_ID + ',android-client.apps.googleusercontent.com', ADMIN_SUBS: 'admin-sub', PUBLIC_URL: BASE,
    GEMINI_API_KEY: 'SERVER-GEMINI-KEY', MAPS_API_KEY: 'SERVER-MAPS-KEY', TTS_API_KEY: 'SERVER-TTS-KEY',
    STRIPE_SECRET_KEY: 'sk_live_x', STRIPE_WEBHOOK_SECRET: 'whsec_test', FEE_WAIT_MS: '0', DAILY_LIMIT_USD: '5', DEVICE_RATE_PER_MIN: '120',
    MIN_TOPUP_CENTS: '500', MAX_TOPUP_CENTS: '50000'
  }, over || {});
  var google = await googleSigner('k1');
  var f = mockFetch();
  f.on('https://www.googleapis.com/oauth2/v3/certs', function () {
    return jsonResponse({ keys: [google.jwk] }, 200, { 'cache-control': 'public, max-age=3600' });
  });
  globalThis.fetch = f;
  var pending = [];
  var ctx = { waitUntil: function (p) { pending.push(p); }, passThroughOnException: function () {} };

  var t = {
    env: env, ctx: ctx, fetch: f, google: google, db: env.DB,
    async settle() { while (pending.length) { var ps = pending.splice(0); await Promise.all(ps); } },
    async call(method, path, opts) {
      opts = opts || {};
      var headers = Object.assign({}, opts.headers || {});
      var body = opts.body;
      if (body !== undefined && typeof body !== 'string' && !(body instanceof Uint8Array)) {
        body = JSON.stringify(body);
        headers['content-type'] = headers['content-type'] || 'application/json';
      }
      var req = new Request(BASE + path, { method: method, headers: headers, body: body });
      return worker.fetch(req, env, ctx);
    },
    // Sign in through the app path -> {session, account}
    async signIn(sub, extra) {
      var tok = await google.sign(claimsFor(sub || 'user-1', extra));
      var r = await t.call('POST', '/v1/auth/google', { body: { id_token: tok } });
      return r.json();
    },
    async device(session, app) {
      var r = await t.call('POST', '/v1/devices', { headers: { authorization: 'Bearer ' + session }, body: { app: app || 'face' } });
      return r.json();
    },
    async setBalance(accountId, micros) {
      await env.DB.prepare('UPDATE accounts SET balance_micros = ? WHERE id = ?').bind(micros, accountId).run();
    },
    async account(id) { return env.DB.prepare('SELECT * FROM accounts WHERE id = ?').bind(id).first(); },
    // A signed-in user with a face device and $10 of credit.
    async user(sub, app) {
      var s = await t.signIn(sub || 'user-1');
      var d = await t.device(s.session, app || 'face');
      await t.setBalance(s.account.id, 10 * 1e6);
      return { session: s.session, accountId: s.account.id, token: d.token, deviceId: d.id };
    }
  };
  return t;
}

export async function stripeSign(payload, secret, ts) {
  var key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  var mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(ts + '.' + payload));
  return 't=' + ts + ',v1=' + Buffer.from(mac).toString('hex');
}
