// Your Google account, with Google's official sign-in (OAuth, as Billy uses; Billy's Android app asks
// Play services on the phone, which a watchface can't, so here it's the web flow), then Gmail, Calendar and
// Tasks read through Google's APIs (read-only). No cookies, no asking a chat app to look.
//
// The OAuth client belongs to the relay (its Google Cloud project); the relay holds the client secret
// and passes tokens through to the phone without keeping them (relay/src/google.js). The sign-in itself,
// the refresh token, lives only here. Google won't show its sign-in inside the settings screen, so
// settings copies a link for your browser; once you approve, the relay holds a one-time code under this
// phone's random `state`, and claim() trades it, with the PKCE verifier only the phone has, for tokens.

var store = require('./store');
var net = require('./net');

var AUTH = 'google.auth', PENDING = 'google.pending';
var SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/gmail.readonly',
              'https://www.googleapis.com/auth/calendar.readonly', 'https://www.googleapis.com/auth/tasks.readonly'];
var PENDING_MS = 15 * 60000;
var GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
var CAL = 'https://www.googleapis.com/calendar/v3';
var TASKS = 'https://tasks.googleapis.com/tasks/v1';
var MAIL_QUERIES = [
  'newer_than:3d in:inbox -category:promotions -category:social -category:forums',
  'newer_than:21d (order OR shipped OR delivery OR delivered OR pickup OR reservation OR booking OR itinerary OR flight OR ticket OR appointment OR due)'
];

function base() { return String(store.get().relayUrl || '').replace(/\/+$/, ''); }
function auth() { return store.getJson(AUTH, null); }

// ---- PKCE: a random verifier and its SHA-256, base64url ------------------------------------------
function randomBytes(n) {
  var a = null;
  try { if (typeof crypto !== 'undefined' && crypto.getRandomValues) { a = new Uint8Array(n); crypto.getRandomValues(a); } } catch (e) { a = null; }
  var out = [];
  for (var i = 0; i < n; i++) out.push(a ? a[i] : (Math.floor(Math.random() * 256) ^ ((Date.now() >> (i % 8)) & 255)) & 255);
  return out;
}
function hex(bytes) { return bytes.map(function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join(''); }
function b64url(bytes) {
  var A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_', s = '';
  for (var i = 0; i < bytes.length; i += 3) {
    var n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
    s += A[(n >> 18) & 63] + A[(n >> 12) & 63] + (i + 1 < bytes.length ? A[(n >> 6) & 63] : '') + (i + 2 < bytes.length ? A[n & 63] : '');
  }
  return s;
}
var K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
function sha256(ascii) {
  var bytes = [];
  for (var i = 0; i < ascii.length; i++) bytes.push(ascii.charCodeAt(i) & 255);
  var bits = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (i = 7; i >= 0; i--) bytes.push(i > 3 ? 0 : (bits >>> (i * 8)) & 255);
  var h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19], w = new Array(64);
  function rot(x, n) { return (x >>> n) | (x << (32 - n)); }
  for (var o = 0; o < bytes.length; o += 64) {
    for (i = 0; i < 16; i++) w[i] = (bytes[o + 4 * i] << 24) | (bytes[o + 4 * i + 1] << 16) | (bytes[o + 4 * i + 2] << 8) | bytes[o + 4 * i + 3];
    for (i = 16; i < 64; i++) {
      var s0 = rot(w[i - 15], 7) ^ rot(w[i - 15], 18) ^ (w[i - 15] >>> 3), s1 = rot(w[i - 2], 17) ^ rot(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    var a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], k = h[7];
    for (i = 0; i < 64; i++) {
      var t1 = (k + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      var t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      k = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h = [h[0] + a, h[1] + b, h[2] + c, h[3] + d, h[4] + e, h[5] + f, h[6] + g, h[7] + k].map(function (x) { return x | 0; });
  }
  var out = [];
  h.forEach(function (x) { out.push((x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255); });
  return out;
}

// ---- signing in --------------------------------------------------------------------------------

// The link to open in your browser. Resolves {url} or rejects when the relay has no Google sign-in.
function start() {
  return net.getJson(base() + '/google/config', { timeoutMs: 15000 }).then(function (c) {
    if (!c || !c.configured || !c.client_id) throw new Error('Sign-in isn\'t available yet: your relay has no Google sign-in client. Whoever runs the relay adds one once (the relay\'s README, "Google sign-in for the face"); until then, Your Gemini account below can read your Gmail and Calendar.');
    // The same link while one is pending: settings may close while you sign in, and open again.
    var p = store.getJson(PENDING, null);
    if (!p || Date.now() - p.at > PENDING_MS) {
      p = { state: hex(randomBytes(16)), verifier: b64url(randomBytes(48)), at: Date.now() };
      store.setJson(PENDING, p);
    }
    var state = p.state, verifier = p.verifier;
    var q = { client_id: c.client_id, redirect_uri: c.redirect_uri, response_type: 'code', scope: SCOPES.join(' '),
              access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state: state,
              code_challenge: b64url(sha256(verifier)), code_challenge_method: 'S256' };
    var url = 'https://accounts.google.com/o/oauth2/v2/auth?' + Object.keys(q).map(function (k) { return k + '=' + encodeURIComponent(q[k]); }).join('&');
    return { url: url };
  });
}

// Picks up a sign-in you approved in the browser. Resolves the status (state 'waiting' until then).
function claim() {
  var p = store.getJson(PENDING, null);
  if (!p || Date.now() - p.at > PENDING_MS) { store.setJson(PENDING, null); return Promise.resolve(status()); }
  return net.postJson(base() + '/google/claim', { state: p.state, verifier: p.verifier }, { timeoutMs: 20000 }).then(function (r) {
    if (r && r.waiting) return status();
    if (!r || !r.access_token || !r.refresh_token) throw new Error('Google didn\'t send a lasting sign-in. Try again.');
    store.setJson(AUTH, { refresh: r.refresh_token, access: r.access_token, exp: Date.now() + (r.expires_in || 3600) * 1000,
                          email: r.email || '', scope: r.scope || '', at: Date.now() });
    store.setJson(PENDING, null);
    return status();
  }, function (e) {
    var msg = e.body ? (function () { try { return JSON.parse(e.body).error; } catch (x) { return null; } })() : null;
    if (e.status === 400) store.setJson(PENDING, null);
    throw new Error(msg || e.message);
  });
}

function signOut() {
  var a = auth();
  store.setJson(AUTH, null);
  store.setJson(PENDING, null);
  if (!a || !a.refresh) return Promise.resolve(status());
  return net.request('POST', 'https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(a.refresh), { timeoutMs: 10000, full: true })
    .then(status, status);
}

function has(scope) { var a = auth(); return !!(a && a.scope && a.scope.indexOf(scope) >= 0); }
function ready() { var a = auth(); return !!(a && a.refresh && !a.needs); }

// For settings: never a token.
function status() {
  var a = auth(), p = store.getJson(PENDING, null);
  var waiting = !!(p && Date.now() - p.at < PENDING_MS);
  if (!a || !a.refresh) return { state: waiting ? 'waiting' : 'off' };
  return { state: a.needs ? 'needs_attention' : 'signed_in', email: a.email || '', since: a.at || null, error: a.error || null,
           gmail: has('gmail'), calendar: has('calendar'), tasks: has('tasks') };
}

// A current access token: the saved one, or a fresh one from the refresh token through the relay.
function token(fresh) {
  var a = auth();
  if (!a || !a.refresh) return Promise.reject(new Error('Not signed in to Google'));
  if (!fresh && a.access && a.exp - Date.now() > 60000) return Promise.resolve(a.access);
  return net.postJson(base() + '/google/refresh', { refresh_token: a.refresh }, { timeoutMs: 20000 }).then(function (r) {
    var b = auth() || a;
    b.access = r.access_token; b.exp = Date.now() + (r.expires_in || 3600) * 1000; b.needs = false; b.error = null;
    store.setJson(AUTH, b);
    return b.access;
  }, function (e) {
    if (e.status === 401) {   // revoked, or a password change: sign in again
      var b = auth() || a;
      b.needs = true; b.error = 'Google wants you to sign in again.';
      store.setJson(AUTH, b);
      throw new Error(b.error);
    }
    throw e;
  });
}

// A Google API GET with the token; a 401 gets one fresh token and one more try.
function get(url) {
  return token().then(function (t) {
    return net.getJson(url, { headers: { Authorization: 'Bearer ' + t }, timeoutMs: 20000 }).catch(function (e) {
      if (e.status !== 401) throw e;
      return token(true).then(function (t2) { return net.getJson(url, { headers: { Authorization: 'Bearer ' + t2 }, timeoutMs: 20000 }); });
    });
  });
}

// One at a time, in order (a few requests each pass; the phone's radio is happier that way).
function each(list, fn) {
  var out = [];
  return list.reduce(function (p, x) { return p.then(function () { return fn(x).then(function (r) { out.push(r); }, function () { out.push(null); }); }); },
                     Promise.resolve()).then(function () { return out; });
}

// ---- reading -----------------------------------------------------------------------------------

function header(m, name) {
  var hs = (m.payload && m.payload.headers) || [];
  for (var i = 0; i < hs.length; i++) if (String(hs[i].name).toLowerCase() === name) return String(hs[i].value || '');
  return '';
}

// Recent mail that may matter: who, subject, date and Gmail's snippet (never the whole message).
function mail() {
  var seen = {}, ids = [];
  return each(MAIL_QUERIES, function (q) {
    return get(GMAIL + '/messages?maxResults=10&q=' + encodeURIComponent(q)).then(function (r) {
      ((r && r.messages) || []).forEach(function (m) { if (!seen[m.id]) { seen[m.id] = 1; ids.push(m.id); } });
    });
  }).then(function () {
    return each(ids.slice(0, 16), function (id) {
      return get(GMAIL + '/messages/' + id + '?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date');
    });
  }).then(function (list) {
    return list.filter(Boolean).map(function (m) {
      return { from: header(m, 'from').slice(0, 80), subject: header(m, 'subject').slice(0, 120), date: header(m, 'date').slice(0, 40),
               snippet: String(m.snippet || '').slice(0, 220) };
    });
  });
}

// Events in your shown calendars over the next `hours`: title, where, when, notes, how many guests.
function calendar(now, hours) {
  var from = new Date(now - 3600000).toISOString(), to = new Date(now + (hours || 48) * 3600000).toISOString();
  return get(CAL + '/users/me/calendarList?minAccessRole=reader&maxResults=20').then(function (r) {
    var cals = ((r && r.items) || []).filter(function (c) { return c.selected !== false && !c.hidden; }).slice(0, 8);
    return each(cals, function (c) {
      return get(CAL + '/calendars/' + encodeURIComponent(c.id) + '/events?singleEvents=true&orderBy=startTime&maxResults=25&timeMin=' +
                 encodeURIComponent(from) + '&timeMax=' + encodeURIComponent(to));
    });
  }).then(function (lists) {
    var out = [];
    lists.forEach(function (l) {
      ((l && l.items) || []).forEach(function (e) {
        if (e.status === 'cancelled') return;
        var s = e.start || {}, en = e.end || {};
        out.push({ title: String(e.summary || '(busy)').slice(0, 100), where: String(e.location || '').slice(0, 160),
                   start: s.dateTime || s.date || '', end: en.dateTime || en.date || '', allDay: !s.dateTime,
                   notes: String(e.description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200),
                   guests: (e.attendees || []).length });
      });
    });
    return out.sort(function (a, b) { return Date.parse(a.start) - Date.parse(b.start); }).slice(0, 40);
  });
}

// Open tasks due within `hours` (or with no date), from your first three task lists.
function tasks(now, hours) {
  var due = new Date(now + (hours || 48) * 3600000).toISOString();
  return get(TASKS + '/users/@me/lists?maxResults=10').then(function (r) {
    return each(((r && r.items) || []).slice(0, 3), function (l) {
      return get(TASKS + '/lists/' + encodeURIComponent(l.id) + '/tasks?showCompleted=false&showHidden=false&maxResults=20&dueMax=' + encodeURIComponent(due));
    });
  }).then(function (lists) {
    var out = [];
    lists.forEach(function (l) {
      ((l && l.items) || []).forEach(function (t) {
        if (t.title) out.push({ title: String(t.title).slice(0, 100), due: t.due || '', notes: String(t.notes || '').slice(0, 160) });
      });
    });
    return out.slice(0, 30);
  });
}

module.exports = { start: start, claim: claim, signOut: signOut, ready: ready, status: status, token: token,
                   mail: mail, calendar: calendar, tasks: tasks, SCOPES: SCOPES, _sha256: sha256, _b64url: b64url };
