// What the AI that knows you (the Collector: ChatGPT, Claude, ... through the relay's MCP connector)
// has told the face: items with a window and an `about` key, and notes about you. The phone pulls
// them from the relay on its beat and tells the relay what the watch shows, so the Collector can see
// what lands. The phone key is made here, kept here and never shown; the connector URL is shown in
// settings because you paste it into your assistant.

var net = require('./net');
var store = require('./store');

var KEY = 'ai.relay.key', KB = 'ai.relay.kb', CONNECTOR = 'ai.relay.connector', SYNCS = 'ai.relay.syncs';
var SYNC_EVERY = 5 * 60000;

var st = { last: 0, busy: false, error: null };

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
// Nothing goes to the relay until you make a connector link in settings.
function on() { return hasBase() && !!connector(); }

function post(op, body) {
  return net.postJson(base() + '/v1/' + op, body || {}, { headers: { Authorization: 'Bearer ' + phoneKey() }, timeoutMs: 15000 });
}

function kb() { return store.getJson(KB, { rev: null, items: [], notes: [] }); }

// `screen`: the cards on the watch now ({title, body}); `snapshot`: rough place and situation,
// sent only when you allow it in settings.
function sync(screen, snapshot, force) {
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

function forget(id) { return post('forget', { id: id }).then(function () { st.last = 0; return sync(null, null, true); }); }
function retire(about) { return post('retire', { about: about }).then(function () { st.last = 0; return sync(null, null, true); }); }
function wipe() { return post('wipe').then(function () { store.setJson(KB, { rev: null, items: [], notes: [] }); store.setJson(CONNECTOR, ''); store.setJson(SYNCS, []); }); }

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
  var k = kb();
  var c = connector();
  return { on: on(), url: base(), connector: c, ingest: c ? c.replace('/mcp/', '/ingest/') : '', syncs: store.getJson(SYNCS, []), lastSync: st.last, error: st.error, rev: k.rev, items: k.items, notes: k.notes, at: k.at || null };
}

module.exports = { sync: sync, kb: kb, active: active, eventFor: eventFor, newConnector: newConnector, connector: connector,
                   forget: forget, retire: retire, wipe: wipe, status: status, on: on, _norm: norm };
