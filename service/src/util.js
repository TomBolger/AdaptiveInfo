// Small shared helpers: responses, tokens, hashing, time, money.

// The service's name, in one place so it can be renamed.
export var SERVICE_NAME = 'Watch Hub';

// Tests replace now() to move the clock.
export var clock = { now: function () { return Date.now(); } };

export function json(data, status, extra) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, extra || {})
  });
}

// Errors in the shape our own API uses: {error: {code, message}}.
export function fail(status, message, extra) { return json({ error: { code: status, message: message } }, status, extra); }

// Errors in Google's own shape, so the apps' existing Google error handling shows them.
export function gfail(code, status, message, extra) {
  return json({ error: { code: code, status: status, message: message } }, code, extra);
}

export function b64url(bytes) {
  var s = '';
  for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function unb64url(s) {
  s = String(s).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  var bin = atob(s), out = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function hex(buf) {
  return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}

export async function sha256hex(s) {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
}

// A new secret token: a short prefix that says what it is, then 32 random bytes.
export function newToken(prefix) {
  var a = new Uint8Array(32);
  crypto.getRandomValues(a);
  return prefix + b64url(a);
}

export function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  var x = 0;
  for (var i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

export function dayKey(ms) { return new Date(ms).toISOString().slice(0, 10); }
export function monthKey(ms) { return new Date(ms).toISOString().slice(0, 7); }

export function num(v, dflt) { var n = Number(v); return v !== undefined && v !== null && v !== '' && isFinite(n) ? n : dflt; }

// Private testing: while Stripe runs on test keys (or none), test-card credit would buy real Google
// usage, so only the listed Google accounts (ADMIN_SUBS, TESTER_SUBS) may sign in or use the proxy.
// Switching STRIPE_SECRET_KEY to a live key opens sign-in to everyone; OPEN_SIGNUP="no" keeps it closed.
export function privateTesting(env) {
  var k = String(env.STRIPE_SECRET_KEY || '');
  return !k || /^(sk|rk)_test_/.test(k) || env.OPEN_SIGNUP === 'no';
}
export function mayUse(env, sub) {
  if (!privateTesting(env)) return true;
  return !!sub && list(env.ADMIN_SUBS).concat(list(env.TESTER_SUBS)).indexOf(String(sub)) >= 0;
}

export function list(v) { return String(v || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean); }

// Micro-dollars (integer, 1,000,000 = $1) as "$1.234567" trimmed to cents where exact.
export function usd(micros) {
  var neg = micros < 0, m = Math.abs(Math.round(micros));
  var whole = Math.floor(m / 1e6), frac = String(m % 1e6).padStart(6, '0').replace(/0+$/, '');
  if (frac.length < 2) frac = (frac + '00').slice(0, 2);
  return (neg ? '-$' : '$') + whole + '.' + frac;
}

export function cents(c) { return (c < 0 ? '-$' : '$') + (Math.abs(c) / 100).toFixed(2); }

export async function readJson(req, max) {
  var t = await req.text();
  if (t.length > (max || 64 * 1024)) throw new Error('too large');
  if (!t) return {};
  var v = JSON.parse(t);
  return v && typeof v === 'object' ? v : {};
}

export function cookie(req, name) {
  var h = req.headers.get('cookie') || '';
  var parts = h.split(/;\s*/);
  for (var i = 0; i < parts.length; i++) {
    var eq = parts[i].indexOf('=');
    if (eq > 0 && parts[i].slice(0, eq) === name) return decodeURIComponent(parts[i].slice(eq + 1));
  }
  return null;
}

export function publicUrl(env, req) {
  var p = String(env.PUBLIC_URL || '').replace(/\/+$/, '');
  return p || new URL(req.url).origin;
}

export function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
