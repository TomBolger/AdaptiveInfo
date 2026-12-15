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
  // When it happens (a pickup, a delivery window), when to leave for a trip, and the card's icon.
  var time = 'time' in raw ? when(raw.time) : o.time == null ? null : o.time;
  var leave = 'leave' in raw ? when(raw.leave) : o.leave == null ? null : o.leave;
  if (time) it.time = time;
  if (leave && /^trip:/.test(about)) it.leave = leave;
  var icon = 'icon' in raw ? str(raw.icon, 20).toLowerCase() : o.icon || '';
  if (icon) it.icon = icon;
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

// ---- requests for the face's own assistant ------------------------------------------------------------
// Another assistant (Billy, or any connector) can ask the face to change itself: "show the weather
// bigger", "stop showing recipes". The face's assistant runs on the phone, so a request waits here until
// the phone next syncs, and the answer waits here until the asker looks again. Both go after a day.
var ASK_TTL = DAY, ASK_KEEP = 20, ASK_WAITING = 5;
async function asks(store, now) { return ((await store.get('asks')) || []).filter(function (a) { return now - a.at < ASK_TTL; }); }
async function ask(store, text, by, now) {
  var t = str(text, 500);
  if (!t) return { error: 'Say what to change.' };
  var list = await asks(store, now);
  if (list.filter(function (a) { return !a.answer; }).length >= ASK_WAITING) return { error: ASK_WAITING + ' requests are already waiting for the watch.' };
  var id = 'r' + now.toString(36) + Math.floor(Math.random() * 1296).toString(36);
  list.push({ id: id, text: t, by: str(by, 24) || 'assistant', at: now });
  await store.put('asks', list.slice(-ASK_KEEP));
  return { id: id, queued: true };
}
async function waitingAsks(store, now) {
  return (await asks(store, now)).filter(function (a) { return !a.answer; }).map(function (a) { return { id: a.id, text: a.text, by: a.by, at: a.at }; });
}
async function answerAsks(store, answers, now) {
  if (!Array.isArray(answers) || !answers.length) return 0;
  var list = await asks(store, now), n = 0;
  answers.slice(0, ASK_WAITING * 2).forEach(function (x) {
    var a = list.filter(function (y) { return x && y.id === x.id && !y.answer; })[0];
    if (a) { a.answer = str(x.text, 600) || 'Done.'; a.ok = x.ok !== false; a.answeredAt = now; n++; }
  });
  if (n) await store.put('asks', list);
  return n;
}

async function wipe(store) {
  var keys = Object.keys(mapOf(await store.list('')));
  for (var i = 0; i < keys.length; i++) await store.delete(keys[i]);
}

// ---- whole snapshots from a Collector that can't call tools (e.g. a ChatGPT scheduled task writing a
// Google Doc, which a Google Apps Script forwards here) ------------------------------------------------
// Format "adaptiveinfo.sync/1":
//   { schema, sync_id, generated_at, collector, coverage: {gmail: "ok"|"failed"|..., ...},
//     items: [ {about, title, detail, why, from, until, importance, place, source, done} ],
//     notes: [ {id, text} ], forget_notes: [id] }
// The provisional "records" format (key, category, fact, start_at/end_at/due_at/expires_at, priority 0-1)
// is read too. Ingesting is idempotent: the same payload twice changes nothing, and anything a snapshot
// leaves out is kept; only `done: true` or `forget_notes` remove things.

var LASTING = ['identity', 'preference', 'routine', 'active_project', 'project', 'decision', 'relationship', 'person', 'interest', 'hobby', 'health', 'work', 'open_question', 'current_state'];

function fromRecord(r) {
  var key = String(r.key || r.id || '').trim();
  if (key && key.indexOf(':') < 0) key = key.replace(/\./, ':');
  var cat = String(r.category || '').toLowerCase();
  if (key && key.indexOf(':') < 0) key = (cat || 'fact') + ':' + key;
  var start = r.start_at || null, end = r.end_at || r.due_at || r.expires_at || null;
  var fact = String(r.fact || r.text || r.title || '');
  if (String(r.status || '').toLowerCase() === 'resolved' || String(r.status || '').toLowerCase() === 'done') return { item: { about: key, done: true } };
  if (!start && !end && LASTING.indexOf(cat) >= 0) return { note: { id: key.replace(/:/g, '-'), text: fact } };
  var pr = Number(r.priority);
  return { item: {
    about: key, title: String(r.title || fact).split(/[.;:]/)[0].slice(0, 60), detail: fact, why: r.why || '',
    from: start || undefined, until: end || undefined, importance: isFinite(pr) ? Math.max(1, Math.min(5, Math.round(pr <= 1 ? 1 + pr * 4 : pr))) : undefined,
    source: r.source_type || r.source || ''
  } };
}

// Which sources the Collector reached this run, in a word each: {gmail: "success", calendar: "failed"}.
function coverageOf(c) {
  if (!c || typeof c !== 'object') return null;
  var out = {};
  Object.keys(c).slice(0, 10).forEach(function (k) {
    var v = c[k];
    out[str(k, 24)] = str(v && typeof v === 'object' ? v.status || 'reported' : v, 20);
  });
  return out;
}

async function sha(text) {
  var d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}

async function ingest(store, payload, collector, now) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { error: 'not a JSON object' };
  var items = Array.isArray(payload.items) ? payload.items.slice() : [];
  var notesIn = Array.isArray(payload.notes) ? payload.notes.slice() : [];
  (Array.isArray(payload.records) ? payload.records : []).forEach(function (r) {
    var x = fromRecord(r || {});
    if (x.item) items.push(x.item); else if (x.note && x.note.text) notesIn.push(x.note);
  });
  var body = JSON.stringify({ items: items, notes: notesIn, forget: payload.forget_notes || [] });
  var hash = await sha(body), m = await meta(store);
  var who = str(payload.collector || collector, 24);
  var entry = { at: now, sync_id: str(payload.sync_id, 60), generated_at: str(payload.generated_at, 40), by: who,
                coverage: coverageOf(payload.coverage || payload.source_coverage) };
  if (m.lastIngest === hash) {
    entry.same = true;
  } else {
    var saved = [], retired = [], errors = [];
    for (var i = 0; i < items.length; i += LIMITS.perCall) {
      var r = await upsert(store, items.slice(i, i + LIMITS.perCall), who, now);
      if (r.error) errors.push(r.error); else { saved = saved.concat(r.saved); retired = retired.concat(r.retired); errors = errors.concat(r.errors); }
    }
    var noted = 0;
    for (var j = 0; j < notesIn.length; j++) {
      var n = notesIn[j] || {}, rr = await remember(store, n.text, n.id, who, now);
      if (rr.error) errors.push('note ' + (n.id || j) + ': ' + rr.error); else noted++;
    }
    var gone = 0, fl = Array.isArray(payload.forget_notes) ? payload.forget_notes : [];
    for (var k = 0; k < fl.length; k++) { var f = await forget(store, String(fl[k])); if (!f.error) gone++; }
    entry.saved = saved.length; entry.retired = retired.length; entry.notes = noted; entry.forgot = gone; entry.errors = errors.slice(0, 10);
    m = await meta(store);
    m.lastIngest = hash;
    await store.put('meta', m);
  }
  var log = (await store.get('synclog')) || [];
  log.unshift(entry);
  await store.put('synclog', log.slice(0, 20));
  return entry;
}

async function syncLog(store) { return (await store.get('synclog')) || []; }

// The JSON in a document's text: from the first "{" to the last "}", without code fences or the
// backslashes some exports put before underscores.
function jsonIn(text) {
  var t = String(text || '');
  var a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b < a) return { error: 'no JSON object in the document' };
  var raw = t.slice(a, b + 1).replace(/\\_/g, '_').replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
  try { return { value: JSON.parse(raw) }; } catch (e) { return { error: 'the JSON does not parse: ' + e.message }; }
}

export { ask, asks, waitingAsks, answerAsks, LIMITS, aboutKey, normItem, upsert, remember, forget, knowledge, setScreen, screen, snapshot, wipe, meta, ingest, syncLog, jsonIn, fromRecord };
