// Billy Companion (an Android app on the same phone) can ask the person's own signed-in Gemini for
// this face: their Gmail, Calendar, Keep... stay between Google, their phone and their watch. The
// Pebble app gives this phone code no way to reach another app on the phone, so messages go through
// the watch (see CMD_CX_* in src/c/common.h): out as CX_OUT, back as CX_IN. Nothing goes online.
//
// Kinds: HELLO (who's there) -> HELLO_BACK {version, gemini, allowed, hub}; ASK {q} -> ACK, then ANSWER
// {text} or {error}. Text is JSON, cut into parts of at most PART bytes.
// hub: Companion's Watch Hub link for this face, {url, token}. A hello without it means signed out
// of Watch Hub (or turned off): the link goes. No hello at all (Companion not there) keeps it. It is
// kept by agent.js, never here.
// SETTINGS (both ways): the face's settings in Billy's own tab (remotesettings.js, docs/SETTINGS-SYNC.md).
// The face says `hi` once Billy has answered a hello (first time this run, or back after being away),
// and sends its values after you save its own settings page, only once Billy has been seen.

var store = require('./store');
var agent = require('./agent');
var remote = require('./remotesettings');

var CMD = { OUT: 40, IN: 43 };
var KIND = { HELLO: 1, HELLO_BACK: 2, ASK: 3, ANSWER: 4, ACK: 5, SETTINGS: 6 };
var PART = 400;
var STATE = 'ai.companion';
var FRESH = 20 * 60000;        // a hello answer is good for this long
var HELLO_WAIT = 12000;
var ACK_WAIT = 20000;          // Companion says "working on it" within this
var ANSWER_WAIT = 120000;      // Gemini reading your mail can take a minute or more
var FORGET_PARTS = 120000;
var SETTINGS_GAP = 200;        // between the parts of a settings message: the watch holds only 4 on the way through

var send = null;               // (msg) => void, set by init (the face's sender queue)
var nextId = 1 + Math.floor(Math.random() * 1000000);
var waiting = {};              // id -> {ack, done, fail, timer}
var parts = {};                // id -> {of, got: [], at}
var helloWaiters = [];
var helloTimer = null;
var saidHi = false;            // `hi` sent to Billy this run
var toldVh = null;             // the values hash Billy was last sent

function now() { return Date.now(); }
function state() { return store.getJson(STATE, {}) || {}; }
function save(st) { store.setJson(STATE, st); }

function init(sendFn) { send = sendFn; }

// UTF-8 byte length of one UTF-16 code unit run (surrogate pairs counted once as 4).
function bytesOf(ch) {
  var c = ch.charCodeAt(0);
  if (ch.length > 1) return 4;
  return c < 0x80 ? 1 : c < 0x800 ? 2 : 3;
}

// Cut text into parts of at most `max` UTF-8 bytes, never inside a character.
function cut(text, max) {
  var out = [], cur = '', n = 0;
  for (var i = 0; i < text.length; i++) {
    var ch = text[i];
    var c = text.charCodeAt(i);
    if (c >= 0xD800 && c <= 0xDBFF && i + 1 < text.length) { ch = text.slice(i, i + 2); i++; }
    var b = bytesOf(ch);
    if (n + b > max) { out.push(cur); cur = ''; n = 0; }
    cur += ch; n += b;
  }
  if (cur || !out.length) out.push(cur);
  return out;
}

function post(kind, id, obj) {
  if (!send) return false;
  var list = cut(JSON.stringify(obj || {}), PART);
  if (list.length > 255) return false;
  list.forEach(function (t, i) {
    send({ cmd: CMD.OUT, cxKind: kind, cxId: id, cxPart: i, cxOf: list.length, cxText: t });
  });
  return true;
}

// Settings messages can be long (the schema is a dozen parts): one part every SETTINGS_GAP ms.
function postSettings(obj) {
  if (!send) return false;
  if (obj && obj.vh) toldVh = obj.vh;
  var id = newId(), list = cut(JSON.stringify(obj), PART);
  if (list.length > 255) return false;
  list.forEach(function (t, i) {
    var m = { cmd: CMD.OUT, cxKind: KIND.SETTINGS, cxId: id, cxPart: i, cxOf: list.length, cxText: t };
    if (!i || !SETTINGS_GAP) send(m);
    else { var tm = setTimeout(function () { send(m); }, i * SETTINGS_GAP); if (tm && tm.unref) tm.unref(); }
  });
  return true;
}

// You saved the face's own settings page: Billy hears the new values, if Billy has ever been here and
// they changed since it was last told.
function settingsSaved() {
  if (!info()) return false;
  var r = remote.settings();
  if (r.vh === toldVh) return false;
  return postSettings(r);
}

function newId() { nextId = (nextId % 2000000000) + 1; return nextId; }

// What Companion said last: {at, version, gemini: working|off|not_signed_in|needs_attention, allowed}
function info() { var st = state(); return st.hello || null; }
function present(t) { var h = info(); return !!(h && (t || now()) - h.at < FRESH); }
// Companion can ask your Gemini for this face right now.
function gemini(t) { var h = info(); return present(t) && h.allowed === true && h.gemini === 'working'; }

function status() {
  var h = info(), st = state();
  if (!h) return { state: 'absent' };
  return { state: !present() ? 'stale' : !h.allowed ? 'not_allowed' : h.gemini, version: h.version || '', at: h.at,
           lastOk: st.lastOk || 0, lastError: st.lastError || '' };
}

// Ask Companion who's there. Resolves with info() (or null when nobody answered).
function hello() {
  return new Promise(function (resolve) {
    helloWaiters.push(resolve);
    if (helloTimer) return;
    var ok = post(KIND.HELLO, newId(), { v: 1, app: 'adaptiveinfo' });
    if (!ok) { flushHello(); return; }
    helloTimer = setTimeout(function () { helloTimer = null; flushHello(); }, HELLO_WAIT);
  });
}
function flushHello() {
  var w = helloWaiters; helloWaiters = [];
  var h = present() ? info() : null;
  w.forEach(function (f) { f(h); });
}
// Say hello when the last answer is getting old (on the face's beat).
function refresh(t) {
  var h = info();
  if (helloTimer) return;
  if (!h || (t || now()) - h.at > FRESH / 2) hello();
}

function record(ok, err) {
  var st = state();
  if (ok) { st.lastOk = now(); st.lastError = ''; } else st.lastError = String(err || '').slice(0, 200);
  save(st);
}

// Ask your Gemini through Companion. Resolves {text}; rejects with a reason to show.
function ask(question) {
  if (!gemini()) return Promise.reject(new Error('Billy Companion is not ready to ask your Gemini.'));
  return new Promise(function (resolve, reject) {
    var id = newId();
    var w = waiting[id] = { acked: false };
    function finish(err, text) {
      if (!waiting[id]) return;
      clearTimeout(w.timer);
      delete waiting[id];
      record(!err, err && err.message);
      if (err) reject(err); else resolve({ text: text });
    }
    w.done = function (o) {
      if (o && o.error) finish(new Error(String(o.error)));
      else if (!o || typeof o.text !== 'string' || !o.text.trim()) finish(new Error('Billy Companion sent an empty answer.'));
      else finish(null, o.text);
    };
    w.ack = function () {
      w.acked = true;
      clearTimeout(w.timer);
      w.timer = setTimeout(function () { finish(new Error('Your Gemini took too long to answer (through Billy Companion).')); }, ANSWER_WAIT);
    };
    w.timer = setTimeout(function () {
      // No word at all: Companion may be closed. Ask again who's there next time.
      var st = state(); if (st.hello) { st.hello.at = 0; save(st); }
      finish(new Error('Billy Companion did not answer (is it running?).'));
    }, ACK_WAIT);
    if (!post(KIND.ASK, id, { v: 1, q: String(question) })) finish(new Error('Could not send to the watch.'));
  });
}

function whole(p) {
  var id = p.cxId, of = Math.max(1, p.cxOf || 1), part = p.cxPart || 0;
  var t = now();
  Object.keys(parts).forEach(function (k) { if (t - parts[k].at > FORGET_PARTS) delete parts[k]; });
  var e = parts[id] = parts[id] || { of: of, got: [], at: t };
  e.got[part] = typeof p.cxText === 'string' ? p.cxText : '';
  for (var i = 0; i < e.of; i++) if (e.got[i] == null) return null;
  delete parts[id];
  try { return JSON.parse(e.got.join('')); } catch (x) { return {}; }
}

// A CX_IN message from the watch (the face's appmessage handler calls this for cmd 43).
function onMessage(p) {
  if (!p || p.cmd !== CMD.IN) return false;
  var kind = p.cxKind;
  if (kind === KIND.ACK) { var w = waiting[p.cxId]; if (w && w.ack) w.ack(); return true; }
  var o = whole(p);
  if (!o) return true;
  if (kind === KIND.HELLO_BACK) {
    var wasHere = present();
    var st = state();
    st.hello = { at: now(), version: String(o.version || '').slice(0, 20), gemini: String(o.gemini || 'off'), allowed: o.allowed === true };
    save(st);
    agent.setHub(o.hub && typeof o.hub === 'object' ? o.hub : null);
    if (helloTimer) { clearTimeout(helloTimer); helloTimer = null; }
    flushHello();
    if (!saidHi || !wasHere) { saidHi = true; postSettings(remote.hi()); }
  } else if (kind === KIND.SETTINGS) {
    var r = remote.handle(o);
    if (r) postSettings(r);
  } else if (kind === KIND.ANSWER) {
    var w2 = waiting[p.cxId];
    if (w2 && w2.done) w2.done(o);
  }
  return true;
}

module.exports = {
  init: init, hello: hello, refresh: refresh, ask: ask, gemini: gemini, present: present, status: status, onMessage: onMessage,
  info: info, settingsSaved: settingsSaved, CMD: CMD, KIND: KIND, _cut: cut,
  _gap: function (ms) { SETTINGS_GAP = ms; }, _forgetHi: function () { saidHi = false; toldVh = null; },
};
