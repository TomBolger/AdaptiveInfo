// What the AI that knows you (the Collector) has told the face: items with a window and an `about`
// key, and notes about you. Two ways in:
//   - the relay: ChatGPT, Claude... write to it on their own schedule (MCP connector, or a Google
//     Doc sent by Apps Script); the phone pulls from it on its beat and tells it what the watch
//     shows. The phone key is made here, kept here and never shown; the connector URL is shown in
//     settings because you paste it into your assistant.
//   - your signed-in Gemini account (mygemini.js), when the connector is off or not set up: the
//     phone asks it directly, every check-in interval, sooner when you go somewhere else, and at once
//     when you ask for new cards. Its answers are kept here, on the phone, apart from the relay's.
// Turning the connector off keeps its address and link: on again, and it picks up where it was.

var net = require('./net');
var store = require('./store');
var mygemini = require('./mygemini');
var text = require('./text');
var noteBook = require('./notes');

var KEY = 'ai.relay.key', KB = 'ai.relay.kb', CONNECTOR = 'ai.relay.connector', SYNCS = 'ai.relay.syncs';
var GEM_KB = 'ai.gem.kb', GEM_SYNCS = 'ai.gem.syncs';
var SYNC_EVERY = 5 * 60000;
var GEM_MOVED_MIN = 10, GEM_RETRY_MIN = 10, GEM_MIN = 15;

var st = { last: 0, busy: false, error: null };
var gst = { busy: false, error: null, situation: '' };

function randomHex(n) {
  var out = '', a = null;
  try { if (typeof crypto !== 'undefined' && crypto.getRandomValues) { a = new Uint8Array(n); crypto.getRandomValues(a); } } catch (e) { a = null; }
  for (var i = 0; i < n; i++) {
    var b = a ? a[i] : (Math.floor(Math.random() * 256) ^ ((Date.now() >> (i % 8)) & 255)) & 255;
    out += (b < 16 ? '0' : '') + b.toString(16);
  }
  return out;
}

function phoneKey() {
  var k = null;
  try { k = localStorage.getItem(KEY); } catch (e) {}
  if (!k || !/^[a-f0-9]{64}$/.test(k)) { k = randomHex(32); try { localStorage.setItem(KEY, k); } catch (e) {} }
  return k;
}

function base() { return String(store.get().relayUrl || '').replace(/\/+$/, ''); }
function hasBase() { return /^https:\/\/[^\s/]+/.test(base()); }
// Nothing goes to the relay until you make a connector link in settings, or while it's turned off.
function configured() { return hasBase() && !!connector(); }
function relayOn() { return store.get().relayOn !== false; }
function on() { return configured() && relayOn(); }
function gemini() { return !on() && mygemini.enabled(); }
// Where the face's knowledge comes from now: 'relay', 'gemini' or null.
function source() { return on() ? 'relay' : gemini() ? 'gemini' : null; }

function post(op, body) {
  return net.postJson(base() + '/v1/' + op, body || {}, { headers: { Authorization: 'Bearer ' + phoneKey() }, timeoutMs: 15000 });
}

var EMPTY = { rev: null, items: [], notes: [] };
function kb() {
  var src = source();
  return src === 'relay' ? store.getJson(KB, EMPTY) : src === 'gemini' ? store.getJson(GEM_KB, EMPTY) : EMPTY;
}

// `screen`: the cards on the watch now ({title, body}); `snapshot`: rough place and situation,
// sent only when you allow it in settings.
function sync(screen, snapshot, force) {
  if (gemini()) return pullGemini(screen, snapshot, force);
  if (!on() || st.busy) return Promise.resolve(false);
  if (!force && Date.now() - st.last < SYNC_EVERY) return Promise.resolve(false);
  st.busy = true;
  var have = kb(), share = !!store.get().relayShare;
  return post('sync', { since: have.rev, screen: screen || null, share: share, snapshot: share ? snapshot : null }).then(function (r) {
    st.last = Date.now(); st.error = null;
    if (r.syncs) store.setJson(SYNCS, r.syncs);
    if (r.same) return false;
    store.setJson(KB, { rev: r.rev, items: r.items || [], notes: r.notes || [], at: Date.now() });
    return true;
  }).catch(function (e) {
    st.last = Date.now(); st.error = e.message;
    return false;
  }).then(function (changed) { st.busy = false; return changed; });
}

// A new connector URL for your assistant; the previous one stops working.
function newConnector() {
  if (!hasBase()) return Promise.reject(new Error('Set the relay address first'));
  return post('connector').then(function (r) { store.setJson(CONNECTOR, r.url); return r.url; });
}

function connector() { return store.getJson(CONNECTOR, ''); }

function editGem(fn) { var k = store.getJson(GEM_KB, EMPTY); fn(k); k.retired = k.retired || {}; store.setJson(GEM_KB, k); return Promise.resolve(); }
function forget(id) {
  if (source() === 'gemini') return editGem(function (k) { k.notes = (k.notes || []).filter(function (n) { return n.id !== id; }); });
  return post('forget', { id: id }).then(function () { st.last = 0; return sync(null, null, true); });
}
// Removing one of Gemini's items also keeps it from coming back on the next pull.
function retire(about) {
  if (source() === 'gemini') return editGem(function (k) {
    k.items = (k.items || []).filter(function (it) { return it.about !== about; });
    k.retired = k.retired || {};
    k.retired[about] = Date.now() + 7 * 86400000;
  });
  return post('retire', { about: about }).then(function () { st.last = 0; return sync(null, null, true); });
}
function wipe() {
  if (source() === 'gemini') { store.setJson(GEM_KB, EMPTY); store.setJson(GEM_SYNCS, []); return Promise.resolve(); }
  return post('wipe').then(function () { store.setJson(KB, { rev: null, items: [], notes: [] }); store.setJson(CONNECTOR, ''); store.setJson(SYNCS, []); });
}

// ---- your Gemini account as the Collector -----------------------------------------------------
function every() { var m = Number(store.get().checkinMin); return Math.max(GEM_MIN, m >= 5 ? m : 30); }

function pad(n) { return (n < 10 ? '0' : '') + n; }
function localIso(ms) {
  var d = new Date(ms), off = -d.getTimezoneOffset(), sign = off >= 0 ? '+' : '-';
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) +
         sign + pad(Math.floor(Math.abs(off) / 60)) + ':' + pad(Math.abs(off) % 60);
}

// Written as you would type it into the Gemini app. One broad question ("check my Gmail, Calendar,
// Keep...") got answers from memory: Gemini opens an app when the question is about that app. So
// each pull asks one focused pass, naming its app, and they take turns; the first pull asks all
// three. Every item says where it was found ("source"): one that can't is dropped, since a fact
// with no source is the kind a model makes up.
var PASSES = [
  { key: 'mail', ask: '@Gmail Search my Gmail from the last two weeks for what matters to me in the next 48 hours: deliveries ' +
      'and the day they arrive, orders ready to pick up, bills and deadlines, reservations and tickets, appointments and what to ' +
      'bring, trips, and messages from real people (not newsletters or ads) waiting for my reply.' },
  { key: 'calendar', ask: '@Google Calendar What is on my calendar today and tomorrow, where each one is, who is coming and what ' +
      'needs preparing. Then @Google Tasks and @Google Keep: reminders, to-dos and lists due in the next 48 hours.' },
  { key: 'life', ask: 'From what you know about me (my saved info, our past chats, my recent Google searches if you can see them, ' +
      'and @Google Maps: the places I go): what I have been into, buying, planning or asking about lately, the places I go ' +
      'regularly and when, and anything coming up in the next 48 hours that matters to me.' }
];
var SOURCES = /gmail|email|mail|calendar|tasks?|keep|maps|chat|saved|search|youtube|photos|drive/i;

function question(now, snapshot, have, pass) {
  pass = pass || PASSES[0];
  var where = snapshot ? [snapshot.place && 'at ' + snapshot.place, snapshot.moving, snapshot.situation].filter(Boolean).join(', ') : '';
  var known = (have.items || []).filter(function (it) { return (it.pass || 'mail') === pass.key; }).slice(0, 12)
    .map(function (it) { return it.about + ' (' + it.title + ')'; });
  return pass.ask + ' It is now ' + new Date(now).toString().slice(0, 21) + ' (' + localIso(now) + ')' + (where ? '; I am ' + where : '') +
    '. This is for my smartwatch. Only list what you actually found just now, with where you found it in "source" (gmail, calendar, ' +
    'tasks, keep, maps, chats, saved info, search): never guess, never fill a gap with something likely, never make up a name, ' +
    'address, time or number. If you found nothing, reply with an empty list. Facts only, no advice; never account numbers, ' +
    'codes or passwords. Leave out the weather (the watch has its own forecast). ' + text.NO_SEND_OFF + ' ' +
    (known.length ? 'Last time you listed: ' + known.join('; ') + '. Keep those that are still true (same "about"), mark finished ones "done": true. ' : '') +
    'Reply with only this JSON and nothing else: {"items":[{"about":"<kind:short-name, e.g. package:rei-order, event:dentist, ' +
    'bill:electric>","title":"<=40 characters","detail":"<=120 characters","why":"<=80 characters, why it matters to me",' +
    '"source":"<where you found it>","from":"<ISO time it starts to matter, or empty>","until":"<ISO time it stops mattering>",' +
    '"time":"<ISO time it happens, when it happens at a set time (a pickup, a delivery window, a reservation), or empty>","importance":<1-5>,' +
    '"place":"<place name exactly as found, or empty>","done":false}],"notes":["<a lasting fact about me you found, useful for my ' +
    'watch, e.g. I ski at Crystal most winter Saturdays>"]}. At most 12 items and 5 notes.';
}

function extract(text) {
  var t = String(text || '').replace(/\\_/g, '_').replace(/[\u201c\u201d]/g, '"').replace(/[\u2018\u2019]/g, "'");
  var a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { return null; }
}

function clip(v, n) { v = String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); return v.length > n ? v.slice(0, n - 1) + '…' : v; }
function when(v) { if (v == null || v === '') return null; var t = typeof v === 'number' ? v : Date.parse(v); return isFinite(t) ? t : null; }
function slug(v) { return String(v || '').toLowerCase().replace(/[^a-z0-9:._-]+/g, '-').replace(/-*:-*/g, ':').replace(/^-+|-+$/g, '').slice(0, 60); }

// Gemini's answer merged into what it said before: items by `about` (an item it leaves out stays
// until its window closes; "done" ends it), notes added once.
function merge(prev, o, now, pass) {
  var items = {}, retired = prev.retired || {};
  Object.keys(retired).forEach(function (k) { if (retired[k] < now) delete retired[k]; });
  (prev.items || []).forEach(function (it) { if (it.until >= now) items[it.about] = it; });
  var saved = 0, dropped = 0;
  ((o && o.items) || []).slice(0, 20).forEach(function (x) {
    if (!x || !x.title || text.sendsOff(x.title, x.detail)) return;
    if (pass && !(x.done === true) && !SOURCES.test(String(x.source || ''))) { dropped++; return; }
    var about = slug(x.about) || 'note:' + slug(x.title);
    if (about.indexOf(':') < 0) about = 'note:' + about;
    if (x.done === true) { delete items[about]; return; }
    if (retired[about]) return;
    var from = when(x.from), until = when(x.until), time = when(x.time);
    if (until == null || until <= now) until = now + 86400000;
    until = Math.min(until, now + 7 * 86400000);
    var imp = Math.round(Number(x.importance) || 3);
    items[about] = { about: about, title: clip(x.title, 60), detail: clip(x.detail, 200), why: clip(x.why, 120),
                     from: from, until: until, time: time, importance: Math.max(1, Math.min(5, imp)), place: clip(x.place, 80),
                     source: 'gemini', by: 'Gemini', at: now, pass: pass || '', src: clip(x.source, 30) };
    saved++;
  });
  var notes = (prev.notes || []).slice();
  ((o && o.notes) || []).slice(0, 5).forEach(function (n) {
    var t = clip(typeof n === 'string' ? n : n && n.text, 200);
    if (!t || noteBook.vague(t) || notes.some(function (m) { return m.text.toLowerCase() === t.toLowerCase(); })) return;
    notes.push({ id: 'g' + now.toString(36) + notes.length, text: t, by: 'Gemini', at: now });
  });
  var list = Object.keys(items).map(function (k) { return items[k]; })
    .sort(function (a, b) { return b.importance - a.importance || a.until - b.until; }).slice(0, 40);
  return { kb: { rev: 'g' + now, items: list, notes: notes.slice(-30), retired: retired, at: now, pass: prev.pass || 0 }, saved: saved, dropped: dropped };
}

function logGem(entry) {
  var list = store.getJson(GEM_SYNCS, []);
  list.unshift(entry);
  store.setJson(GEM_SYNCS, list.slice(0, 5));
}

// Asks your Gemini account when it's time. Resolves true when what the face knows changed.
function pullGemini(screen, snapshot, force) {
  if (gst.busy) return Promise.resolve(false);
  var have = store.getJson(GEM_KB, EMPTY), now = Date.now(), age = now - (have.at || 0);
  var last = store.getJson(GEM_SYNCS, [])[0], failed = last && last.error && now - last.at < GEM_RETRY_MIN * 60000;
  var where = snapshot ? (snapshot.place || '') + '|' + (snapshot.situation || '') : '';
  var moved = gst.situation && where && where !== gst.situation && age >= GEM_MOVED_MIN * 60000;
  if (!force && (failed || (age < every() * 60000 && !moved))) return Promise.resolve(false);
  if (mygemini.status().state !== 'working') {
    return force ? Promise.reject(new Error('Your Gemini account needs signing in again (settings, Your Gemini account)')) : Promise.resolve(false);
  }
  gst.busy = true;
  gst.situation = where;
  // The first pull asks every pass, one after another; after that one pass a pull, in turn.
  var first = !have.at, order = first ? PASSES.map(function (p, i) { return i; }) : [(have.pass || 0) % PASSES.length];
  var changed = false, errors = [];
  var chain = Promise.resolve();
  order.forEach(function (i) {
    chain = chain.then(function () {
      var pass = PASSES[i], kbNow = store.getJson(GEM_KB, EMPTY);
      return mygemini.ask(question(now, snapshot, kbNow, pass)).then(function (r) {
        var o = extract(r.text);
        if (!o) throw new Error('Gemini\'s answer had no list I could read');
        var m = merge(kbNow, o, Date.now(), pass.key);
        m.kb.pass = (i + 1) % PASSES.length;
        store.setJson(GEM_KB, m.kb);
        changed = true;
        logGem({ by: 'Gemini', pass: pass.key, at: Date.now(), saved: m.saved, dropped: m.dropped, items: m.kb.items.length });
      }).catch(function (e) {
        errors.push(e.message);
        var k = store.getJson(GEM_KB, EMPTY);
        k.pass = (i + 1) % PASSES.length;   // a pass that fails doesn't block the others
        store.setJson(GEM_KB, k);
        logGem({ by: 'Gemini', pass: pass.key, at: Date.now(), error: e.message, errors: [e.message] });
      });
    });
  });
  return chain.then(function () {
    gst.error = errors.length && !changed ? errors[0] : null;
    gst.busy = false;
    return changed;
  });
}

// Items whose window is open now, most important first.
function active(k, now) {
  return ((k && k.items) || []).filter(function (it) {
    return (it.from == null || it.from <= now) && it.until >= now;
  }).sort(function (a, b) { return (b.importance - a.importance) || ((a.from || 0) - (b.from || 0)); });
}

// The calendar event an item is about, so the event and what your assistant knows about it make one
// card: the same title (ignoring case and punctuation), or one contains the other.
function norm(t) { return String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
function eventFor(it, events) {
  var t = norm(it.title);
  if (!t || t.length < 3) return null;
  return (events || []).filter(function (e) {
    var et = norm(e.title);
    return et && (et === t || (et.length >= 4 && t.indexOf(et) >= 0) || (t.length >= 4 && et.indexOf(t) >= 0));
  })[0] || null;
}

function status() {
  var k = kb(), src = source();
  var c = connector();
  return { on: on(), source: src, relayOn: relayOn(), configured: configured(), gemini: mygemini.enabled() ? mygemini.status().state : 'off',
           url: base(), connector: c, ingest: c ? c.replace('/mcp/', '/ingest/') : '',
           syncs: store.getJson(src === 'gemini' ? GEM_SYNCS : SYNCS, []), lastSync: src === 'gemini' ? (k.at || 0) : st.last,
           error: src === 'gemini' ? gst.error : st.error, rev: k.rev, items: k.items, notes: k.notes, at: k.at || null };
}

module.exports = { sync: sync, kb: kb, active: active, eventFor: eventFor, newConnector: newConnector, connector: connector,
                   forget: forget, retire: retire, wipe: wipe, status: status, on: on, source: source, _norm: norm,
                   _merge: merge, _question: question, PASSES: PASSES, _extract: extract };
