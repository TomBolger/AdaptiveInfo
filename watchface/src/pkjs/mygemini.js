// Optional link to your own Gemini account (gemini.google.com), with no companion app.
//
// Ported from Billy's GeminiAccountBridge / GeminiWebResponse (TomBolger/Billy, companion-android).
// Billy runs the website's own request inside a hidden, signed-in WebView. PebbleKit JS can't host
// one, but the Pebble app runs PKJS's XMLHttpRequest natively (no CORS, and a Cookie header is sent
// as given), so this file makes the same requests directly with session cookies you paste in
// settings. Request and reply layouts follow github.com/HanaokaYuzu/Gemini-API, as Billy's do.
//
// Unofficial: it breaks whenever Google changes the website, and it may be against Google's terms.
// The cookies are your Google sign-in: they stay in this app's storage on the phone and are only
// ever sent to gemini.google.com and accounts.google.com.
//
// No silent fallbacks (as in Billy): once you turn it on, a failure is an error that is shown.
// Only a sign-out marks the link "needs attention" (fresh cookies wanted); a slow or failed answer
// is shown as the last problem and the next ask tries again.
//
// Staying signed in: Google's pages swap __Secure-1PSIDTS every few minutes (RotateCookies) and
// an unswapped one goes stale within the hour, so keepAlive() swaps it every 9 minutes from the
// beat, not just when there's a question. Chrome on Windows and Mac now ties a Google sign-in to
// the computer's security chip (Device Bound Session Credentials); cookies copied out of it stop
// working within the hour and can't be swapped anywhere else, hence the Firefox advice.
//
// Keeping your chat list clean: every question starts a chat in your Gemini history. By default the
// face deletes each one as soon as its answer is in (the website's own delete, batchexecute GzXR5e),
// so its questions don't fill your list or become "past chats" Gemini learns from. A delete that
// fails (offline) is kept and tried again from the beat. Or ask in temporary chats (never saved,
// but Google then leaves out your saved info and past chats), or keep them all.
var stats = require('./stats');
var net = require('./net');
var store = require('./store');
var companion = require('./companion');

var STATE = 'ai.mygemini';
var LAST = 'ai.mygemini.last';
var HOME = 'https://gemini.google.com/app';
var SESSION_MAX_AGE = 2 * 3600000;
var ROTATE_EVERY = 9 * 60000;          // what github.com/HanaokaYuzu/Gemini-API does
var TIMEOUT = 25000;
var ASK_TIMEOUT = 75000;               // an answer that reads your Gmail or searches can take a minute
var BOUND_HINT = 3 * 3600000;          // signed out this soon after pasting: probably a device-bound sign-in
var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
var NEEDS_SIGN_IN = 'Your Gemini account link needs fresh cookies in AdaptiveInfo settings';
var TEMPORARY_FLAG = 45;               // inner request index of the website's "Temporary chat" switch
var DELETE_RPC = 'GzXR5e';
var DELETE_KEEP = 30;                  // chats waiting to be deleted, at most

// 'delete' (default): delete each chat after its answer; 'temporary': temporary chats; 'keep'.
function chatMode() { var m = store.get().myGeminiChats; return m === 'temporary' || m === 'keep' ? m : 'delete'; }

function state() { return store.getJson(STATE, {}) || {}; }
function save(st) { store.setJson(STATE, st); }

// ---- cookies ----------------------------------------------------------------------------

// Accepts "a=1; b=2", a whole "Cookie:" header, a "Copy as cURL" command, or a Cookie-Editor JSON
// export. Returns {name: value}.
function parseCookies(text) {
  var out = {};
  text = String(text || '').trim();
  if (!text) return out;
  if (text.charAt(0) === '[') {
    try {
      JSON.parse(text).forEach(function (c) { if (c && c.name) out[c.name] = String(c.value || ''); });
      return out;
    } catch (e) {}
  }
  if (/\^"/.test(text)) text = text.replace(/\^(.)/g, '$1');   // Windows "Copy as cURL (cmd)" escapes
  var m = /(?:-H\s+['"]cookie:\s*([^'"]+)['"])|(?:-b\s+['"]([^'"]+)['"])/i.exec(text);
  if (m) text = m[1] || m[2];
  text = text.replace(/^cookie:\s*/i, '');
  text.split(/;\s*|\n+/).forEach(function (pair) {
    var i = pair.indexOf('=');
    if (i <= 0) return;
    var k = pair.slice(0, i).trim(), v = pair.slice(i + 1).trim();
    if (/^[A-Za-z0-9_\-.]+$/.test(k) && v) out[k] = v;
  });
  return out;
}

function cookieHeader(jar) {
  return Object.keys(jar).map(function (k) { return k + '=' + jar[k]; }).join('; ');
}

// Google refreshes __Secure-1PSIDTS (and friends) through Set-Cookie: keep the new values.
// The header comes joined with ", " (and Expires dates contain commas), so match name=value
// at the start of each cookie only.
function mergeSetCookie(jar, headers) {
  var changed = false;
  String(headers || '').split(/\r?\n/).forEach(function (line) {
    var m = /^set-cookie:\s*(.*)$/i.exec(line);
    if (!m) return;
    var re = /(?:^|,\s*)([A-Za-z0-9_\-.]+)=([^;,]*)/g, x;
    while ((x = re.exec(m[1]))) {
      var name = x[1], value = x[2];
      if (/^(expires|max-age|path|domain|samesite|priority)$/i.test(name)) continue;
      if (!value || value === 'EXPIRED') continue;
      if (jar[name] !== value && (jar[name] != null || /^__Secure-|^SIDCC|^NID/.test(name))) { jar[name] = value; changed = true; }
    }
  });
  return changed;
}

function baseHeaders(jar, url) {
  var h = { 'Cookie': cookieHeader(jar), 'User-Agent': UA };
  if (/^https:\/\/gemini\.google\.com\//.test(url)) { h.Origin = 'https://gemini.google.com'; h.Referer = 'https://gemini.google.com/'; }
  return h;
}

function req(method, url, jar, headers, body, timeoutMs) {
  var h = baseHeaders(jar, url);
  Object.keys(headers || {}).forEach(function (k) { h[k] = headers[k]; });
  return net.request(method, url, { full: true, headers: h, body: body, timeoutMs: timeoutMs || TIMEOUT }).then(function (r) {
    if (mergeSetCookie(jar, r.headers)) { var st = state(); st.jar = jar; save(st); }
    return r;
  });
}

// What Google's own pages do every few minutes to keep __Secure-1PSIDTS fresh.
function rotate(jar) {
  var st = state();
  if (st.rotatedAt && Date.now() - st.rotatedAt < 60000) return Promise.resolve(false);
  st.rotatedAt = Date.now(); save(st);
  return req('POST', 'https://accounts.google.com/RotateCookies', jar, { 'Content-Type': 'application/json' }, '[000,"-0000000000000000000"]')
    .then(function (r) {
      if (r.status === 401) throw new Error('signed_out');
      if (r.status === 200) { var s2 = state(); s2.rotateOk = Date.now(); save(s2); }
      return r.status === 200;
    });
}

// Called every beat (once a minute): swap the cookie every 9 minutes so it never goes stale.
var rotating = false;
function keepAlive() {
  if (rotating || !cookiesOn()) return Promise.resolve(false);
  var j = jar(), st = state();
  if (!j['__Secure-1PSID'] || st.needsAttention) return Promise.resolve(false);
  if (st.rotatedAt && Date.now() - st.rotatedAt < ROTATE_EVERY) {
    if ((st.toDelete || []).length && Date.now() - (st.deleteTriedAt || 0) > ROTATE_EVERY) tidy(j);
    return Promise.resolve(false);
  }
  rotating = true;
  return rotate(j).catch(function (e) {
    if (e && e.message === 'signed_out') record(false, 'signed_out');
    return false;   // offline or slow: try again next time
  }).then(function (ok) { rotating = false; return ok; });
}

// ---- the page's tokens ---------------------------------------------------------------------

function pick(html, key) {
  var m = new RegExp('"' + key + '":"(.*?)"').exec(html);
  return m ? m[1] : null;
}

function session(jar, force) {
  var st = state();
  if (!force && st.session && Date.now() - st.session.at < SESSION_MAX_AGE) return Promise.resolve(st.session);
  return req('GET', HOME, jar, {}).then(function (r) {
    var at = r.status === 200 ? pick(r.text, 'SNlM0e') : null;
    if (!at) throw new Error('signed_out');
    var s = { at: Date.now(), token: at, bl: pick(r.text, 'cfb2h'), sid: pick(r.text, 'FdrFJe'), model: null, uuid: uuid() };
    st = state(); st.session = s; save(st);
    return s;
  });
}

function uuid() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
    var r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 3 | 8)).toString(16);
  }).toUpperCase();
}

function reqid() { return String(10000 + Math.floor(Math.random() * 90000)); }

function form(o) {
  return Object.keys(o).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(o[k]); }).join('&');
}

function query(s, lang) {
  var q = { hl: lang, _reqid: reqid(), rt: 'c' };
  if (s.bl) q.bl = s.bl;
  if (s.sid) q['f.sid'] = s.sid;
  return form(q);
}

// ---- picking the fast model (Billy's PICK_MODEL_JS); any surprise means the account default ----

function chooseModel(body) {
  if (!body || !Array.isArray(body[15])) return null;
  var tiers = Array.isArray(body[16]) ? body[16] : [], caps = Array.isArray(body[17]) ? body[17] : [];
  var capacity = 1, field = 12;
  if (tiers.indexOf(21) >= 0) { capacity = 1; field = 13; }
  else if (tiers.indexOf(22) >= 0) { capacity = 2; field = 13; }
  else if (caps.indexOf(115) >= 0) capacity = 4;
  else if (tiers.indexOf(16) >= 0 || caps.indexOf(106) >= 0) capacity = 3;
  else if (tiers.indexOf(8) >= 0 || caps.indexOf(19) >= 0) capacity = 2;
  var best = null;
  body[15].forEach(function (m) {
    if (best || !Array.isArray(m) || typeof m[0] !== 'string') return;
    var words = [m[1], m[10], m[11], m[19], m[12], m[2]].filter(function (v) { return typeof v === 'string'; }).join(' ').toLowerCase();
    if (/fast|flash/.test(words) && !/lite|think|pro\b|deep/.test(words))
      best = { id: m[0], number: typeof m[17] === 'number' ? m[17] : (typeof m[9] === 'number' ? m[9] : 1), label: String(m[11] || m[19] || m[1] || m[0]) };
  });
  if (best) { best.capacity = capacity; best.field = field; }
  return best;
}

function model(jar, s, lang) {
  if (s.model !== null && s.model !== undefined) return Promise.resolve(s.model || null);
  var headers = {
    'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8', 'X-Same-Domain': '1',
    'x-goog-ext-525001261-jspb': JSON.stringify([1, null, null, null, null, null, null, null, [4, 5, 6, 8], null, null, null, null, null, null, null, s.uuid]),
    'x-goog-ext-73010989-jspb': '[0]'
  };
  var url = 'https://gemini.google.com/_/BardChatUi/data/batchexecute?' + form({ rpcids: 'otAQ7b', 'source-path': '/app' }) + '&' + query(s, lang);
  return req('POST', url, jar, headers, form({ at: s.token, 'f.req': JSON.stringify([[['otAQ7b', '[]', null, 'generic']]]) }))
    .then(function (r) {
      var body = null;
      r.text.split('\n').forEach(function (line) {
        if (body || line.charAt(0) !== '[') return;
        try {
          JSON.parse(line).forEach(function (part) {
            if (!body && Array.isArray(part) && part[0] === 'wrb.fr' && part[1] === 'otAQ7b' && typeof part[2] === 'string') body = JSON.parse(part[2]);
          });
        } catch (e) {}
      });
      return chooseModel(body);
    })
    .catch(function () { return null; })
    .then(function (m) { var st = state(); if (st.session) { st.session.model = m || false; save(st); } return m; });
}

// ---- asking ----------------------------------------------------------------------------------

function buildRequest(question, lang, s, m, temporary) {
  var id = uuid();
  var inner = [];
  for (var i = 0; i < 81; i++) inner.push(null);
  inner[0] = [question, 0, null, null, null, null, 0];
  inner[1] = [lang];
  inner[2] = ['', '', '', null, null, null, null, null, null, ''];
  inner[6] = [1]; inner[7] = 1; inner[10] = 1; inner[11] = 0;
  inner[17] = [[0]]; inner[18] = 0; inner[27] = 1; inner[30] = [4];
  inner[41] = [1]; inner[53] = 0; inner[59] = id; inner[61] = [];
  inner[68] = 1; inner[79] = m ? m.number : 1; inner[80] = 1;
  if (temporary) inner[TEMPORARY_FLAG] = 1;
  var headers = {
    'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8', 'X-Same-Domain': '1',
    'x-goog-ext-525005358-jspb': '["' + id + '",1]'
  };
  if (m) {
    var h = [1, null, null, null, m.id, null, null, 0, [4, 5, 6, 8], null, null];
    if (m.field === 13) h.push(null, m.capacity); else h.push(m.capacity);
    h.push(null, null, m.number, 1, s.uuid);
    headers['x-goog-ext-525001261-jspb'] = JSON.stringify(h);
    headers['x-goog-ext-73010989-jspb'] = '[0]';
    headers['x-goog-ext-73010990-jspb'] = '[0,0,0]';
  }
  return {
    url: 'https://gemini.google.com/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate?' + query(s, lang),
    headers: headers,
    body: form({ at: s.token, 'f.req': JSON.stringify([null, JSON.stringify(inner)]) })
  };
}

// ---- reading the reply (Billy's GeminiWebResponse) ----------------------------------------------

function nested(root) {
  var cur = root;
  for (var i = 1; i < arguments.length; i++) {
    if (!Array.isArray(cur) || arguments[i] >= cur.length || cur[arguments[i]] == null) return null;
    cur = cur[arguments[i]];
  }
  return cur;
}

function strings(node, out) {
  if (typeof node === 'string') { if (node.indexOf('https://') >= 0) out.push(node); }
  else if (Array.isArray(node)) node.forEach(function (n) { strings(n, out); });
  else if (node && typeof node === 'object') Object.keys(node).forEach(function (k) { strings(node[k], out); });
  return out;
}

function isPicture(url) {
  var rest = url.replace(/^https:\/\//, ''), host = rest.split('/')[0].toLowerCase(), path = rest.slice(host.length + 1);
  var ok = /^lh\d+\.googleusercontent\.com$/.test(host) || /\.usercontent\.google\.com$/.test(host) ||
           /^encrypted-tbn\d\.gstatic\.com$/.test(host) || /\.ggpht\.com$/.test(host);
  if (!ok || /^(a\/|a-\/|ogw\/)/.test(path)) return false;
  return !/favicon/i.test(url) && !/\.svg$/i.test(url);
}

function rank(url) {
  if (/photos-askphotos|\.usercontent\.google\.com\/|googleusercontent\.com\/pw\//.test(url)) return 0;
  if (/googleusercontent\.com\/gg|\/gg-dl\//.test(url)) return 1;
  if (/encrypted-tbn/.test(url)) return 3;
  return 2;
}

function richField(candidate, index) {
  var block = candidate[12];
  if (!Array.isArray(block)) return null;
  if (Array.isArray(block[index]) && block[index].length) return block[index];
  for (var i = block.length - 1; i >= 0; i--) {
    var o = block[i];
    if (o && typeof o === 'object' && !Array.isArray(o)) return Array.isArray(o[String(index + 1)]) ? o[String(index + 1)] : null;
  }
  return null;
}

function parse(body) {
  var text = '', images = [], web = [], errorCode = null, cid = null;
  String(body || '').replace(/^\)\]\}'/, '').split('\n').forEach(function (line) {
    line = line.trim();
    if (line.charAt(0) !== '[') return;
    var frame;
    try { frame = JSON.parse(line); } catch (e) { return; }
    frame.forEach(function (env) {
      if (!Array.isArray(env)) return;
      var code = nested(env, 5, 2, 0, 1, 0);
      if (Array.isArray(code)) code = code[0];
      if (typeof code === 'number') errorCode = code;
      if (env[0] !== 'wrb.fr' || typeof env[2] !== 'string' || env[2].charAt(0) !== '[') return;
      var inner;
      try { inner = JSON.parse(env[2]); } catch (e) { return; }
      var c = nested(inner, 1, 0);
      if (typeof c === 'string' && /^[A-Za-z0-9_-]{3,80}$/.test(c)) cid = c;
      strings(inner, []).forEach(function (s) {
        var re = /https:\/\/[^\s"'<>()\[\]\\]+/g, f;
        while ((f = re.exec(s))) images.push(f[0]);
      });
      var cand = nested(inner, 4, 0);
      if (!Array.isArray(cand)) return;
      var t = nested(cand, 1, 0);
      if (typeof t === 'string' && t.trim()) text = t;
      var w = richField(cand, 1);
      (w || []).forEach(function (x) { var u = nested(x, 0, 0, 0); if (typeof u === 'string') web.push(u); });
    });
  });
  var clean = text
    .replace(/https?:\/\/googleusercontent\.com\/(?:\w+\/)+\d+\n*/g, '')
    .replace(/\s*\[cite(?::[^\]]*)?]/g, '')
    .replace(/<\/?[A-Za-z][\w-]*(?:\s*[=:]\s*[^<>]*|\s+[^<>]*)?\/?>/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  var seen = {}, ranked = [];
  images.filter(isPicture).map(function (u, i) { return [rank(u), i, u]; })
    .sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; })
    .map(function (x) { return x[2]; }).concat(web)
    .forEach(function (u) { if (!seen[u]) { seen[u] = 1; ranked.push(u); } });
  return { text: clean, images: ranked.slice(0, 6), errorCode: errorCode, cid: cid };
}

// The watch shows plain text: drop markdown Gemini may still add.
function plain(text) {
  return String(text || '')
    .replace(/!?\[([^\]]*)]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^\s*[*•]\s+/gm, '- ')
    .replace(/\*\*|__/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ---- deleting the chats the face started -----------------------------------------------------

function forget(cid) {
  var st = state(), q = st.toDelete || [];
  if (q.indexOf(cid) < 0) q.push(cid);
  st.toDelete = q.slice(-DELETE_KEEP); save(st);
}

function deleteRequest(cid, s, lang) {
  var headers = {
    'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8', 'X-Same-Domain': '1',
    'x-goog-ext-525001261-jspb': JSON.stringify([1, null, null, null, null, null, null, null, [4, 5, 6, 8], null, null, null, null, null, null, null, s.uuid]),
    'x-goog-ext-73010989-jspb': '[0]'
  };
  return {
    url: 'https://gemini.google.com/_/BardChatUi/data/batchexecute?' + form({ rpcids: DELETE_RPC, 'source-path': '/app' }) + '&' + query(s, lang),
    headers: headers,
    body: form({ at: s.token, 'f.req': JSON.stringify([[[DELETE_RPC, JSON.stringify([cid]), null, 'generic']]]) })
  };
}

// Deletes the waiting chats one at a time; stops at the first failure and tries again later.
var tidying = false;
function tidy(j) {
  if (tidying || !(state().toDelete || []).length) return Promise.resolve(0);
  tidying = true;
  var lang = (typeof navigator !== 'undefined' && navigator.language || 'en').split('-')[0] || 'en', done = 0;
  var st0 = state(); st0.deleteTriedAt = Date.now(); save(st0);
  function next(s) {
    var cid = (state().toDelete || [])[0];
    if (!cid) return done;
    var r = deleteRequest(cid, s, lang);
    return req('POST', r.url, j, r.headers, r.body).then(function (res) {
      if (res.status !== 200) throw new Error('Could not delete a Gemini chat (HTTP ' + res.status + '); will try again.');
      var st = state();
      st.toDelete = (st.toDelete || []).filter(function (c) { return c !== cid; });
      st.deleted = (st.deleted || 0) + 1; st.deleteError = ''; save(st);
      done++;
      return next(s);
    });
  }
  return session(j).then(next).catch(function (e) {
    var msg = String(e && e.message || e);
    var st = state();
    st.deleteError = msg === 'signed_out' ? '' :
      /^(timeout|network error) /.test(msg) ? 'Could not reach Gemini to delete a chat; will try again.' : msg.slice(0, 120);
    save(st);
    return done;
  }).then(function (n) { tidying = false; return n; });
}

// ---- status ------------------------------------------------------------------------------------

function jar() {
  var st = state(), s = store.get();
  if (!s.myGeminiCookies) { if (st.jar) save({}); return {}; }   // forgotten
  // New cookies pasted in settings replace the working copy and clear any trouble.
  if (s.myGeminiCookies && st.pasted !== s.myGeminiCookies) {
    st = { jar: parseCookies(s.myGeminiCookies), pasted: s.myGeminiCookies, pastedAt: Date.now(), failures: 0, needsAttention: false, lastError: '' };
    save(st);
  }
  return st.jar || {};
}

// The cookie link (settings) is on.
function cookiesOn() { return !!store.get().myGemini; }
// Your Gemini account can be asked: through Billy Companion's sign-in on this phone (preferred: no
// cookies to paste, and it keeps itself signed in), or through cookies pasted in settings.
function enabled() { return cookiesOn() || companion.gemini(); }

function status() {
  if (companion.gemini()) {
    var c = companion.status();
    return { state: 'working', via: 'companion', lastOk: c.lastOk || 0, lastError: c.lastError || '', model: 'Billy Companion', cookies: cookiesOn() };
  }
  return cookieStatus();
}

function cookieStatus() {
  if (!cookiesOn()) return { state: 'off' };
  var j = jar(), st = state();
  if (!j['__Secure-1PSID']) return { state: 'not_signed_in', lastError: 'Paste your gemini.google.com cookies (needs __Secure-1PSID).' };
  return { state: st.needsAttention ? 'needs_attention' : 'working', lastError: st.lastError || '', lastOk: st.lastOk || 0,
           failures: st.failures || 0, keptAlive: st.rotateOk || 0, chats: chatMode(), toDelete: (st.toDelete || []).length,
           deleted: st.deleted || 0, deleteError: st.deleteError || '',
           model: st.session && st.session.model ? st.session.model.label : 'default' };
}

function signedOutText(st) {
  var soon = st.pastedAt && Date.now() - st.pastedAt < BOUND_HINT;
  return soon
    ? 'Signed out of Gemini soon after pasting. Chrome on Windows and Mac ties your Google sign-in to that computer, so copied ' +
      'cookies die within the hour: copy them from Firefox instead (a private window you then close).'
    : 'Signed out of Gemini (cookies expired or revoked).';
}

function friendly(reason) {
  var after = (/\((after [^)]*)\)/.exec(reason) || [])[1];   // "after 31.2 s, 14 KB in": a fixed cut-off shows here
  if (/^timeout /.test(reason)) return 'Gemini took too long to answer (it will try again).';
  if (/^network error .*StreamGenerate/.test(reason)) return 'The connection dropped while Gemini was answering' + (after ? ' (' + after + ')' : '') + ' (it will try again).';
  if (/^network error /.test(reason)) return 'No connection to Gemini (it will try again).';
  return reason;
}

// Only a sign-out needs you; anything else is shown and tried again next time.
function record(ok, reason) {
  var st = state();
  if (ok) { st.failures = 0; st.lastOk = Date.now(); st.lastError = ''; }
  else if (reason === 'signed_out') { st.failures = (st.failures || 0) + 1; st.lastError = signedOutText(st); st.needsAttention = true; }
  else { st.failures = (st.failures || 0) + 1; st.lastError = friendly(reason); }
  save(st);
}

function once(question, lang, j) {
  var s;
  var fresh = state().rotatedAt && Date.now() - state().rotatedAt < ROTATE_EVERY;
  return (fresh ? Promise.resolve() : rotate(j).catch(function (e) { if (e.message === 'signed_out') throw e; }))
    .then(function () { return session(j); })
    .then(function (x) { s = x; return model(j, s, lang); })
    .then(function (m) {
      var mode = chatMode();
      var r = buildRequest(question, lang, s, m, mode === 'temporary');
      return req('POST', r.url, j, r.headers, r.body, ASK_TIMEOUT).catch(function (e) {
        // The answer streams in whole again with each chunk: when the connection drops after some
        // arrived, the last complete chunk may hold all or most of it.
        if (e.partial && parse(e.partial).text) return { status: 200, text: e.partial, headers: '', partial: true };
        throw e;
      }).then(function (res) {
        store.setJson(LAST, { at: Date.now(), question: question, status: res.status, body: res.text.slice(0, 60000) });
        if (res.status === 401 || res.status === 403) throw new Error('signed_out');
        if (res.status !== 200) throw new Error('Gemini returned HTTP ' + res.status + '.');
        var p = parse(res.text);
        if (p.cid && mode === 'delete') { forget(p.cid); tidy(j); }
        if (!p.text && !p.images.length) throw new Error(p.errorCode != null ? 'Gemini error code ' + p.errorCode + '.' : 'Empty answer (Google may have changed the website).');
        return { text: plain(p.text), images: p.images, model: m ? m.label : 'default', partial: !!res.partial };
      });
    });
}

// Ask your Gemini account. Resolves {text, images, model}; rejects with a reason to show. The watch
// shows its "thinking" dots meanwhile.
// opts.full: no "(Brief answer…)" on the end, for questions that ask for a whole list in their own words.
function ask(question, opts) {
  stats.ai(Date.now(), 'account');
  opts = opts || {};
  if (!companion.gemini()) return askNow(question, opts);
  var prompt = opts.full ? question : question + "\n\n(Brief answer, it's for my smartwatch.)";
  return companion.ask(prompt).then(function (r) {
    return { text: plain(r.text), images: [], model: 'Billy Companion', via: 'companion' };
  }, function (e) {
    // Companion couldn't: the pasted cookies, if they work, answer instead.
    if (cookieStatus().state === 'working') return askNow(question, opts);
    throw e;
  });
}

function askNow(question, opts) {
  var st0 = cookieStatus();
  if (st0.state === 'off') return Promise.reject(new Error('The Gemini account link is turned off in settings.'));
  if (st0.state !== 'working') return Promise.reject(new Error(NEEDS_SIGN_IN + (st0.lastError ? ' (last problem: ' + st0.lastError + ')' : '')));
  var lang = (typeof navigator !== 'undefined' && navigator.language || 'en').split('-')[0] || 'en';
  var j = jar(), started = Date.now();
  var prompt = opts && opts.full ? question : question + "\n\n(Brief answer, it's for my smartwatch.)";
  return once(prompt, lang, j).catch(function (e) {
    // Old tokens: fetch the page again (and refresh the cookie) once, if there's time.
    var pageProblem = e.message === 'signed_out' || /^Gemini returned HTTP/.test(e.message);
    if (!pageProblem || Date.now() - started > 30000) throw e;
    var st = state(); delete st.session; st.rotatedAt = 0; save(st);
    return once(prompt, lang, j);
  }).then(function (r) { record(true); return r; }, function (e) {
    var reason = String(e && e.message || e).slice(0, 200);
    record(false, reason);
    throw new Error(reason === 'signed_out' ? 'Your Gemini account is signed out (paste fresh cookies in settings).' : friendly(reason));
  });
}

function lastReply() { return store.getJson(LAST, null); }

module.exports = {
  ask: ask, status: status, enabled: enabled, keepAlive: keepAlive, lastReply: lastReply, NEEDS_SIGN_IN: NEEDS_SIGN_IN,
  // for tests
  parseCookies: parseCookies, mergeSetCookie: mergeSetCookie, parse: parse, plain: plain, buildRequest: buildRequest, chooseModel: chooseModel,
  deleteRequest: deleteRequest, tidy: tidy
};
