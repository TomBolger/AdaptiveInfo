// The knowledge base: what the AI that knows you (the Collector) has told the face, per device.
// Plain JS over a small async store {get, put, delete, list(prefix)} so it runs in the Worker's
// Durable Object and in node tests alike. No keys, no sign-ins: only short summaries with an expiry.

var LIMITS = { items: 200, perCall: 40, notes: 60, about: 80, title: 60, detail: 400, why: 200, note: 300, source: 24, placeName: 60 };
var DAY = 86400000;
var MAX_AHEAD = 7 * DAY;        // nothing stays longer than a week past now
var DEFAULT_SPAN = DAY;         // an item with no end is relevant for a day
var GRACE = 3600000;            // expired items linger an hour, then go

function str(v, n) {
  if (v == null) return '';
  return String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
}

// `about` is the item's identity: the same event, package or person always gets the same key, so a
// later run updates it instead of adding a second one. Lowercase, a kind and a name: "package:rei-123".
function aboutKey(v) {
  var s = String(v == null ? '' : v).toLowerCase().trim()
    .replace(/\s+/g, '-').replace(/[^a-z0-9:._\-@]/g, '').replace(/-+/g, '-').slice(0, LIMITS.about);
  return s;
}

function when(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;   // seconds or milliseconds
  var t = Date.parse(String(v));
  return isNaN(t) ? undefined : t;
}

function num(v, lo, hi) { var n = Number(v); return isFinite(n) && n >= lo && n <= hi ? n : null; }

// One item from the Collector, checked and trimmed. Returns {item} or {error}. `old` is the stored
// item with the same key: fields left out keep their old values.
function normItem(raw, now, old) {
  if (!raw || typeof raw !== 'object') return { error: 'not an object' };
  var about = aboutKey(raw.about);
  if (!about || about.indexOf(':') < 1) return { error: 'about must look like "kind:name", e.g. "event:dentist-dec-14"' };
  var o = old || {};
  var it = { about: about };
  it.title = 'title' in raw ? str(raw.title, LIMITS.title) : o.title || '';
  if (!it.title) return { error: about + ': title is required' };
  it.detail = 'detail' in raw ? str(raw.detail, LIMITS.detail) : o.detail || '';
  it.why = 'why' in raw ? str(raw.why, LIMITS.why) : o.why || '';
  var from = 'from' in raw ? when(raw.from) : o.from == null ? null : o.from;
  var until = 'until' in raw ? when(raw.until) : o.until == null ? null : o.until;
  if (from === undefined) return { error: about + ': from is not a date' };
  if (until === undefined) return { error: about + ': until is not a date' };
  if (until == null) until = Math.max(now, from || now) + DEFAULT_SPAN;
  if (until > now + MAX_AHEAD) until = now + MAX_AHEAD;
  if (from != null && from > until) return { error: about + ': from is after until' };
  it.from = from; it.until = until;
  if ('importance' in raw) {
    var imp = num(raw.importance, 1, 5);
    if (imp == null) return { error: about + ': importance is 1-5' };
    it.importance = Math.round(imp);
  } else it.importance = o.importance || 3;
  var pl = 'place' in raw ? raw.place : o.place;
  if (pl && typeof pl === 'object') {
    var p = { name: str(pl.name, LIMITS.placeName) };
    var lat = num(pl.lat, -90, 90), lon = num(pl.lon, -180, 180);
    if (lat != null && lon != null) { p.lat = lat; p.lon = lon; }
    it.place = p.name || p.lat != null ? p : null;
  } else it.place = null;
  it.source = 'source' in raw ? str(raw.source, LIMITS.source) : o.source || '';
  return { item: it };
}

function mapOf(list) { var m = {}; (list || []).forEach(function (x) { m[x.key] = x.value; }); return m; }

async function meta(store) { return (await store.get('meta')) || { rev: 0 }; }
async function bump(store) { var m = await meta(store); m.rev = (m.rev || 0) + 1; await store.put('meta', m); return m.rev; }

async function items(store, now) {
  var all = mapOf(await store.list('item:')), out = [], gone = [];
  Object.keys(all).forEach(function (k) {
    var it = all[k];
    if (it.until + GRACE < now) gone.push(k); else out.push(it);
  });
  for (var i = 0; i < gone.length; i++) await store.delete(gone[i]);
  if (gone.length) await bump(store);
  out.sort(function (a, b) { return (b.importance - a.importance) || ((a.from || 0) - (b.from || 0)); });
  return out;
}

async function notes(store) {
  var all = mapOf(await store.list('note:'));
  return Object.keys(all).map(function (k) { return all[k]; }).sort(function (a, b) { return a.at - b.at; });
}

// Add or update items. `done: true` (or an `until` in the past) retires an item: that's an update to
// the knowledge, not a deletion the Collector has to ask about.
async function upsert(store, list, collector, now) {
  if (!Array.isArray(list)) return { error: 'items must be a list' };
  if (list.length > LIMITS.perCall) return { error: 'at most ' + LIMITS.perCall + ' items per call' };
  var saved = [], retired = [], errors = [];
  var have = mapOf(await store.list('item:')), count = Object.keys(have).length;
  for (var i = 0; i < list.length; i++) {
    var raw = list[i] || {}, key = 'item:' + aboutKey(raw.about);
    if (raw.done === true) {
      if (have[key]) { await store.delete(key); delete have[key]; count--; }
      retired.push(aboutKey(raw.about));
      continue;
    }
    var r = normItem(raw, now, have[key]);
    if (r.error) { errors.push(r.error); continue; }
    if (r.item.until < now) {
      if (have[key]) { await store.delete(key); delete have[key]; count--; }
      retired.push(r.item.about);
      continue;
    }
    if (!have[key] && count >= LIMITS.items) { errors.push(r.item.about + ': the knowledge base is full (' + LIMITS.items + ' items); retire old ones with done: true'); continue; }
    r.item.by = str(collector, 24);
    r.item.at = now;
    if (!have[key]) count++;
    have[key] = r.item;
    await store.put(key, r.item);
    saved.push(r.item.about);
  }
  var rev = (saved.length || retired.length) ? await bump(store) : (await meta(store)).rev;
  return { saved: saved, retired: retired, errors: errors, rev: rev };
}

async function remember(store, text, id, collector, now) {
  text = str(text, LIMITS.note);
  if (!text) return { error: 'a note needs text' };
  var all = await notes(store);
  var key = id ? 'note:' + aboutKey(id).replace(/:/g, '-') : null;
  if (!key || key === 'note:') key = 'note:n' + now.toString(36) + Math.floor(Math.random() * 1296).toString(36);
  var exists = all.some(function (n) { return 'note:' + n.id === key; });
  if (!exists && all.length >= LIMITS.notes) return { error: 'too many notes (' + LIMITS.notes + '); forget one first or update an existing id' };
  var n = { id: key.slice(5), text: text, by: str(collector, 24), at: now };
  await store.put(key, n);
  return { id: n.id, rev: await bump(store) };
}

async function forget(store, id) {
  var key = 'note:' + String(id || '');
  var had = await store.get(key);
  if (!had) return { error: 'no note ' + id };
  await store.delete(key);
  return { forgot: id, rev: await bump(store) };
}

async function knowledge(store, now) {
  var its = await items(store, now);
  return { rev: (await meta(store)).rev, items: its, notes: await notes(store) };
}

// What the watch shows now and where you roughly are, as the phone last reported them.
var SNAPSHOT_TTL = 3600000;
async function setScreen(store, screen, snapshot, now) {
  if (screen) await store.put('screen', { at: now, cards: (Array.isArray(screen.cards) ? screen.cards : []).slice(0, 12).map(function (c) {
    return { title: str(c.title, 40), body: str(c.body, 120), about: c.about ? aboutKey(c.about) : '' };
  }), situation: str(screen.situation, 60) });
  if (snapshot === null) await store.delete('snapshot');
  else if (snapshot) await store.put('snapshot', { at: now, place: str(snapshot.place, 60), moving: str(snapshot.moving, 20), situation: str(snapshot.situation, 60) });
}

async function screen(store, now) { return (await store.get('screen')) || { at: null, cards: [] }; }
async function snapshot(store, now) {
  var s = await store.get('snapshot');
  return s && now - s.at < SNAPSHOT_TTL ? s : null;
}

async function wipe(store) {
  var keys = Object.keys(mapOf(await store.list('')));
  for (var i = 0; i < keys.length; i++) await store.delete(keys[i]);
}

export { LIMITS, aboutKey, normItem, upsert, remember, forget, knowledge, setScreen, screen, snapshot, wipe, meta };
