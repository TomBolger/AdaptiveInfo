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
//
// The watch keeps only a few messages while passing them on and drops the rest, so parts go one at a
// time: the next once the watch is heard passing this one to Billy (CX_UP, which this phone code hears
// too), or after a pause where it never is. What got how far is kept (link(), times and counts only)
// for the connection check in settings; Billy's AdaptiveInfo tab shows its side.
// The face says `hi` once Billy has answered a hello (first time this run, or back after being away),
// and sends its values after you save its own settings page, only once Billy has been seen.

var store = require('./store');
var agent = require('./agent');
var remote = require('./remotesettings');

var CMD = { OUT: 40, UP: 42, IN: 43 };
var KIND = { HELLO: 1, HELLO_BACK: 2, ASK: 3, ANSWER: 4, ACK: 5, SETTINGS: 6 };
var PART = 400;
var STATE = 'ai.companion';
var FRESH = 20 * 60000;        // a hello answer is good for this long
var HELLO_WAIT = 12000;
var ACK_WAIT = 20000;          // Companion says "working on it" within this of the question's last part going
var ANSWER_WAIT = 120000;      // Gemini reading your mail can take a minute or more
var FORGET_PARTS = 120000;
var GAP = 250;                 // between parts while the watch isn't heard passing them on (0: none, in tests)
var UP_WAIT = 2500;            // heard passing on within this, or the part goes again
var SEND_WAIT = 20000;         // the watch takes a part within this (a picture may be going first)
var TRIES = 3;

var send = null;               // (msg, group, {done, fail}) => void, set by init (the face's sender queue)
var queue = [], going = null, goTimer = null;   // parts waiting, and the one on its way
var hearsUp = false;           // the watch was heard passing something on, this run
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

function init(sendFn) { send = sendFn; queue = []; going = null; clearTimeout(goTimer); }

// ---- how far messages get (the connection check) ------------------------------------------------
// sentAt: handed to the Pebble app; watchAt: the watch took it; upAt: the watch passed it on to
// Billy; heardAt: something came back from Billy. failAt/fails: the watch didn't take it.
var LINK = 'ai.companionLink', linkNow = null, linkSaved = 0;
function link() { return linkNow || (linkNow = store.getJson(LINK, null) || {}); }
function mark(what) {
  var l = link(), first = !l[what + 'At'];
  l[what + 'At'] = now();
  l[what + 'N'] = (l[what + 'N'] || 0) + 1;
  if (first || now() - linkSaved > 60000) { linkSaved = now(); store.setJson(LINK, l); }
}
var STEPS = [['sent', 'The face says hello'], ['watch', 'The watch takes it'], ['up', 'The watch passes it to Billy'], ['heard', 'Billy answers']];
// The steps with when each last happened, and what to do about the first that never did, or that
// stopped happening (its last time is well before the step ahead of it).
function check() {
  var l = link(), broken = null;
  var steps = STEPS.map(function (s, i) {
    var at = l[s[0] + 'At'] || 0, before = i ? l[STEPS[i - 1][0] + 'At'] || 0 : 0;
    var ok = !!at && at >= before - FRESH;   // (a hello goes every 10 minutes)
    if (s[0] === 'up' && l.heardAt && l.heardAt >= before - FRESH) ok = true;   // Billy answered: it was passed on, heard here or not
    if (!ok && !broken) broken = s[0];
    return { key: s[0], label: s[1], at: at, n: l[s[0] + 'N'] || 0, ok: ok };
  });
  var why = { sent: 'The face hasn\'t tried yet. Open it on the watch.',
              watch: 'Messages aren\'t reaching the watch: is it connected, with AdaptiveInfo open?',
              up: 'The watch took the hello but wasn\'t heard passing it on.',
              heard: 'The watch passes the face\'s hello to Billy, and nothing comes back. In Billy Companion, the AdaptiveInfo tab\'s ' +
                     'connection check says whether Billy hears it.' };
  return { steps: steps, broken: broken, why: broken ? why[broken] : '', fails: l.failN || 0 };
}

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

// gone: called once the last part is on its way (or given up on).
function post(kind, id, obj, gone) {
  if (!send) return false;
  var list = cut(JSON.stringify(obj || {}), PART);
  if (list.length > 255) return false;
  list.forEach(function (t, i) {
    queue.push({ tries: 0, gone: i === list.length - 1 ? gone : null, m: { cmd: CMD.OUT, cxKind: kind, cxId: id, cxPart: i, cxOf: list.length, cxText: t } });
  });
  next();
  return true;
}
function next() {
  while (send && !going && queue.length) {
    going = queue.shift();
    transmit();
    if (!GAP) { var x = going; going = null; if (x && x.gone) x.gone(); }
  }
}
function after(ms, fn) {
  clearTimeout(goTimer);
  if (!GAP) return;
  goTimer = setTimeout(fn, ms);
  if (goTimer && goTimer.unref) goTimer.unref();
}
function over() {
  var x = going;
  clearTimeout(goTimer); going = null;
  if (x && x.gone) x.gone();
  next();
}
function again() { if (going && going.tries < TRIES) transmit(); else over(); }
function transmit() {
  var x = going;
  x.tries++;
  mark('sent');
  after(SEND_WAIT, over);
  send(x.m, null, {
    done: function () {
      mark('watch');
      if (going === x) after(hearsUp ? UP_WAIT : GAP, hearsUp ? again : over);
    },
    fail: function () { mark('fail'); if (going === x) over(); }
  });
}
// The watch passing a message on to Billy (CX_UP), heard here too.
function onUp(p) {
  hearsUp = true;
  mark('up');
  if (going && going.m.cxId === p.cxId && going.m.cxPart === (p.cxPart || 0)) over();
}

function postSettings(obj) {
  if (!send) return false;
  if (obj && obj.vh) toldVh = obj.vh;
  return post(KIND.SETTINGS, newId(), obj);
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
  if (!h) return { state: 'absent', check: check() };
  return { state: !present() ? 'stale' : !h.allowed ? 'not_allowed' : h.gemini, version: h.version || '', at: h.at,
           lastOk: st.lastOk || 0, lastError: st.lastError || '', check: check() };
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
    // The wait starts when the whole question has gone: a long one takes a while over Bluetooth.
    function gone() {
      if (w.acked || !waiting[id]) return;
      w.timer = setTimeout(function () {
        // No word at all: Companion may be closed. Ask again who's there next time.
        var st = state(); if (st.hello) { st.hello.at = 0; save(st); }
        finish(new Error('Billy Companion did not answer (is it running?).'));
      }, ACK_WAIT);
    }
    if (!post(KIND.ASK, id, { v: 1, q: String(question) }, gone)) finish(new Error('Could not send to the watch.'));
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
  if (p && p.cmd === CMD.UP) { onUp(p); return false; }   // on its way to Billy, not for us
  if (!p || p.cmd !== CMD.IN) return false;
  mark('heard');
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
  info: info, settingsSaved: settingsSaved, CMD: CMD, KIND: KIND, check: check, _cut: cut,
  _gap: function (ms) { GAP = ms; },
  _reset: function () { linkNow = null; hearsUp = false; }, _forgetHi: function () { saidHi = false; toldVh = null; },
};
