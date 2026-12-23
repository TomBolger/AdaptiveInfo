// What the AI that knows you (the Collector) has told the face: items with a window and an `about`
// key, and notes about you. Two ways in:
//   - the relay: ChatGPT, Claude... write to it on their own schedule (MCP connector, or a Google
//     Doc sent by Apps Script); the phone pulls from it on its beat and tells it what the watch
//     shows. The phone key is made here, kept here and never shown; the connector URL is shown in
//     settings because you paste it into your assistant.
//   - your signed-in Gemini account (mygemini.js), or your AI key when the connector is off or not
//     set up: the phone asks it directly, every check-in interval, sooner when you go somewhere else,
//     and at once when you ask for new cards. Its answers are kept here, on the phone, apart from the
//     relay's.
// With your Gemini account signed in and a connector link, both run: Gemini gathers, and the relay is
// an inbox for other assistants (Billy): what they add joins Gemini's items, and what they ask the
// face to change goes to the face's own assistant (talk.js), whose answer goes back on the next sync.
// Turning the connector off keeps its address and link: on again, and it picks up where it was.

var net = require('./net');
var store = require('./store');
var rules = require('./rules');
var mygemini = require('./mygemini');
var text = require('./text');
var noteBook = require('./notes');
var agent = require('./agent');
var ideas = require('./ideas');
var ratings = require('./ratings');
var google = require('./google');

var KEY = 'ai.relay.key', KB = 'ai.relay.kb', CONNECTOR = 'ai.relay.connector', LINKS = 'ai.relay.links', SYNCS = 'ai.relay.syncs', ANSWERS = 'ai.relay.answers';
var GEM_KB = 'ai.gem.kb', GEM_SYNCS = 'ai.gem.syncs', GEM_HELD = 'ai.gem.held', HELD_FOR = 2 * 3600000;
var SYNC_EVERY = 5 * 60000;

var st = { last: 0, busy: false, error: null };
var gst = { busy: false, error: null, situation: '', since: 0, step: '', pass: '', n: 0, of: 0, last: null, run: null, onChange: null };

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
// Your Gemini account gathers even with the connector on (it costs nothing); an AI key only when the
// connector is off or not set up (your assistant gathers then, and a key would pay for the same work).
// Signed in to Google with an AI key, the phone reads your mail and calendar itself either way.
// On Watch Hub's AI (agent.hosted()) neither: what the phone would tell it, and Gmail read through
// Google's API, are private (privacy.js), so only your Gemini account gathers then.
function byKey() { return agent.ready() && !agent.hosted(); }
function googleOn() { return google.ready() && !agent.hosted(); }
function gemini() { return mygemini.enabled() || (googleOn() && byKey()) || (!on() && byKey()); }
// Where the face's knowledge comes from now: 'gemini' (Gather asks on the phone: your Gemini account,
// or your AI key), 'relay' (your assistant writes to it) or null. With both, the relay is an inbox.
function source() { return gemini() ? 'gemini' : on() ? 'relay' : null; }
function inbox() { return gemini() && on(); }

function post(op, body) {
  return net.postJson(base() + '/v1/' + op, body || {}, { headers: { Authorization: 'Bearer ' + phoneKey() }, timeoutMs: 15000 });
}

var EMPTY = { rev: null, items: [], notes: [] };
// What the face knows, without what your rules (rules.js) take out.
// (Items kept from before a question was held to its own scope go too.)
function kb() {
  var k = kbAll();
  if (!k.items || !k.items.length) return k;
  var items = k.items.filter(function (it) { return !it.pass || it.source !== 'gemini' || fits(it.pass, it.about, it.src); });
  if (rules.list().length) items = rules.items(items, Date.now());
  return items.length === k.items.length ? k : Object.assign({}, k, { items: items });
}
function kbAll() {
  var src = source();
  if (src === 'relay') return store.getJson(KB, EMPTY);
  if (src !== 'gemini') return EMPTY;
  var g = store.getJson(GEM_KB, EMPTY);
  if (!inbox()) return g;
  // Gemini's and the inbox's together: an item the inbox also has (same about) is the inbox's.
  var r = store.getJson(KB, EMPTY), theirs = {};
  (r.items || []).forEach(function (it) { theirs[it.about] = 1; });
  return Object.assign({}, g, { items: (g.items || []).filter(function (it) { return !theirs[it.about]; }).concat(r.items || []),
                                notes: (g.notes || []).concat(r.notes || []) });
}

// `screen`: the cards on the watch now ({title, body}); `snapshot`: rough place and situation,
// sent only when you allow it in settings.
function sync(screen, snapshot, force) {
  if (!gemini()) return relaySync(screen, snapshot, force);
  if (!inbox()) return pullGemini(screen, snapshot, force);
  return relaySync(screen, snapshot, force).then(function (a) {
    return pullGemini(screen, snapshot, force).then(function (b) { return a || b; });
  });
}
function relaySync(screen, snapshot, force) {
  if (!on() || st.busy) return Promise.resolve(false);
  if (!force && Date.now() - st.last < SYNC_EVERY) return Promise.resolve(false);
  st.busy = true;
  var have = store.getJson(KB, EMPTY), share = !!store.get().relayShare, answers = store.getJson(ANSWERS, []) || [];
  // Only the rough place and situation, and only when you allow it: the position and calendar that
  // Gather uses on the phone never go to the relay.
  var snap = share && snapshot ? { place: snapshot.place || '', moving: snapshot.moving || '', situation: snapshot.situation || '' } : null;
  return post('sync', { since: have.rev, screen: screen || null, share: share, snapshot: snap, answers: answers.length ? answers : undefined }).then(function (r) {
    st.last = Date.now(); st.error = null;
    if (answers.length) {
      var sent = {}; answers.forEach(function (a) { sent[a.id] = 1; });
      store.setJson(ANSWERS, (store.getJson(ANSWERS, []) || []).filter(function (a) { return !sent[a.id]; }));
    }
    if (r.syncs) store.setJson(SYNCS, r.syncs);
    if (r.links) st.links = r.links;
    takeAsks(r.asks);
    if (r.same) return false;
    store.setJson(KB, { rev: r.rev, items: r.items || [], notes: r.notes || [], at: Date.now() });
    return true;
  }).catch(function (e) {
    st.last = Date.now(); st.error = e.message;
    return false;
  }).then(function (changed) { st.busy = false; return changed; });
}

// Requests from other assistants for the face's own assistant (index.js gives the handler: talk.chat).
// One at a time; each answer goes back on the next sync, which comes soon after.
var askHandler = null, asking = {}, answered = {};
function onAsk(fn) { askHandler = fn; }
function takeAsks(list) {
  if (!askHandler || !Array.isArray(list)) return;
  var done = {};
  (store.getJson(ANSWERS, []) || []).forEach(function (a) { done[a.id] = 1; });
  list.slice(0, 5).forEach(function (q) {
    if (!q || !q.id || asking[q.id] || done[q.id] || answered[q.id]) return;
    asking[q.id] = Date.now();
    Promise.resolve().then(function () { return askHandler(String(q.text || '').slice(0, 500), String(q.by || 'another assistant')); }).then(function (r) {
      return { id: q.id, text: String(r && r.reply || 'Done.').slice(0, 600), ok: !(r && r.error) };
    }, function (e) { return { id: q.id, text: 'The watchface couldn\'t do that: ' + e.message, ok: false }; }).then(function (a) {
      var list2 = store.getJson(ANSWERS, []) || [];
      list2.push(a);
      store.setJson(ANSWERS, list2.slice(-10));
      delete asking[q.id];
      answered[q.id] = Date.now();
      st.last = 0;   // send it on the next beat
    });
  });
}

// Connector links: one per assistant (Billy, ChatGPT, Claude...). The relay keeps only a hash of each,
// so this phone is where the links themselves live, shown in settings to copy again any time.
// Making a link replaces only the one with the same name; cutting one off leaves the others working.
// A link made before named links is "First link" (the relay calls it that too).
function links() {
  var list = store.getJson(LINKS, null);
  if (!Array.isArray(list)) {
    var old = store.getJson(CONNECTOR, '');
    list = old ? [{ id: 'first', name: 'First link', url: old, at: 0 }] : [];
  }
  return list;
}
function saveLinks(list) {
  store.setJson(LINKS, list);
  store.setJson(CONNECTOR, list.length ? list[0].url : '');
}
function newConnector(name) {
  if (!hasBase()) return Promise.reject(new Error('Set the relay address first'));
  return post('connector', { name: name || 'First link' }).then(function (r) {
    saveLinks(links().filter(function (l) { return l.name !== r.name; }).concat([{ id: r.id || 'first', name: r.name || name || 'First link', url: r.url, at: Date.now() }]));
    st.last = 0;
    return r.url;
  });
}
function cutOff(id) {
  return post('cutoff', { id: id }).then(function (r) {
    saveLinks(links().filter(function (l) { return l.id !== id; }));
    if (r && r.links) st.links = r.links;
  });
}

function connector() { var l = links(); return l.length ? l[0].url : ''; }

function editGem(fn) { var k = store.getJson(GEM_KB, EMPTY); fn(k); k.retired = k.retired || {}; store.setJson(GEM_KB, k); return Promise.resolve(); }
function forget(id) {
  if (source() === 'gemini' && !inRelay('notes', 'id', id)) return editGem(function (k) { k.notes = (k.notes || []).filter(function (n) { return n.id !== id; }); });
  return post('forget', { id: id }).then(function () { st.last = 0; return relaySync(null, null, true); });
}
// Removing one of Gemini's items also keeps it from coming back on the next pull.
function inRelay(list, field, v) { return inbox() && (store.getJson(KB, EMPTY)[list] || []).some(function (x) { return x[field] === v; }); }
function retire(about) {
  if (source() === 'gemini' && !inRelay('items', 'about', about)) return editGem(function (k) {
    k.items = (k.items || []).filter(function (it) { return it.about !== about; });
    k.retired = k.retired || {};
    k.retired[about] = Date.now() + 7 * 86400000;
  });
  return post('retire', { about: about }).then(function () { st.last = 0; return relaySync(null, null, true); });
}
function wipe() {
  store.setJson(GEM_HELD, null);   // a kept answer from your Gemini account goes too
  if (source() === 'gemini') { store.setJson(GEM_KB, EMPTY); store.setJson(GEM_SYNCS, []); return Promise.resolve(); }
  return post('wipe').then(function () { store.setJson(KB, { rev: null, items: [], notes: [] }); saveLinks([]); st.links = []; store.setJson(SYNCS, []); });
}

// ---- Gather: your own AI, asked on the phone -----------------------------------------------------
// Without the connector, the phone gathers what the face knows itself, one question ("pass") at a
// time. Each pass has its own pace, by how fast what it asks about changes: your email, your
// calendar and your trips every 30 minutes (trips every 10 in the hour before you leave), your
// interests and ideas for the next few hours every 90. They go together, in rounds: when one is
// due, every pass at least half way to due goes with it, and your key makes one list from all
// their answers. "Check in now" asks them all.
//
// Who answers: your signed-in Gemini account (it reads your Gmail, Calendar, Keep and Maps), or, while
// it isn't working, the AI key you set (which knows only what the phone tells it, so it asks only
// about trips and ideas). With an API key, Gemini's answer is turned into a list by your API model.

function pad(n) { return (n < 10 ? '0' : '') + n; }
function localIso(ms) {
  var d = new Date(ms), off = -d.getTimezoneOffset(), sign = off >= 0 ? '+' : '-';
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) +
         sign + pad(Math.floor(Math.abs(off) / 60)) + ':' + pad(Math.abs(off) % 60);
}

// Written as you would type it into the Gemini app. One broad question ("check my Gmail, Calendar,
// Keep...") got answers from memory: Gemini opens an app when the question is about that app. So
// each pass asks one focused question, naming its app. Every item says where it was found
// ("source"): one that can't is dropped, since a fact with no source is the kind a model makes up.
// every: minutes between asks; soon: the trips pass while a departure is under an hour away.
var PASSES = [
  { key: 'mail', name: 'Email', every: 30, gemini: true, google: true, ask: '@Gmail Search my Gmail from the last two weeks for what matters to me in the next 48 hours: deliveries ' +
      'and the day they arrive, orders ready to pick up, bills and deadlines, reservations and tickets, appointments and what to ' +
      'bring, trips, and messages from real people (not newsletters or ads) waiting for my reply.' },
  { key: 'calendar', name: 'Calendar', every: 30, gemini: true, google: true, ask: '@Google Calendar What is on my calendar today and tomorrow, where each one is, who is coming and what ' +
      'needs preparing. Then @Google Tasks and @Google Keep: reminders, to-dos and lists due in the next 48 hours.' },
  { key: 'trips', name: 'Trips', every: 30, soon: 10, ask: '@Google Maps @Google Calendar Where do I need to go in the next few hours: events with a place, pickups and ' +
      'drop-offs, appointments, and the trips I usually make at this time of day. For each: the place (its name and address as ' +
      'saved in Maps or on the event), when I need to be there, and when I should leave from where I am now, with traffic as it ' +
      'usually is then. List each as an item with about "trip:<short-name>", "time" when I need to be there, "leave" when to leave.' },
  // Only on a ski day (skiArea), by web search: what changes the day on the mountain.
  { key: 'mountain', name: 'Mountain news', every: 45, ski: true, search: true, ask: function (snap) {
      return 'Search the web for today\'s conditions at ' + (snap && snap.ski || 'this ski area') + ': lifts closed, on hold or opening late, ' +
        'terrain closed, wind holds, avalanche control, road or parking problems getting there or home, and the resort\'s news for ' +
        'today. Each as an item with about "mountain:<short-name>" (e.g. mountain:chair-6-wind-hold), importance 5 for a closure ' +
        'or hold that changes my day, 3 for other news, and "until" when it stops being true. Each title says the news ' +
        'on its own in under 26 characters (e.g. "Chair 6 on wind hold"). Leave out snow totals and ' +
        'the forecast. The source is "search" or the website you read.';
    } },
  { key: 'life', name: 'Interests and ideas', every: 90, search: true, ask: 'From what you know about me (my saved info, our past chats, my recent Google searches if you can see ' +
      'them, and @Google Maps: the places I go): what I have been into, buying, planning or asking about lately, and the places I go ' +
      'regularly and when. Then ideas for the next few hours that fit me and this moment, each an item with about ' +
      '"idea:<topic>-<short-name>", where topic is one of recipe, drink, watch, read, listen, play, learn, project, outing, place, ' +
      'errand, health, social, deal, sport, news, other (e.g. idea:recipe-miso-salmon, idea:watch-severance), and "from"/"until" when it fits today: at dinner ' +
      'time a recipe I would like tonight; in the evening something to watch, play or read in a genre I enjoy; a next step for a ' +
      'project I am working on; something happening near me today (what it is and when); somewhere I do not know, what is worth ' +
      'knowing there. Only today. My home, my neighbourhood and places I go often are not news: never suggest or describe them ' +
      'unless something is happening there. Every idea says in its detail what, and why now, in two or three facts (a time, a dish, a ' +
      'title, a price); one you can only name is not worth listing. A project needs its actual next step, never just "work on it". ' +
      'Give "place" only for a particular business or venue the idea is about, never "home" or "online". Name places, never street ' +
      'addresses; be specific (names, dishes, titles, times); never generic advice anyone could get (take a walk, drink water).' }
];
var SOURCES = /gmail|email|mail|calendar|tasks?|keep|maps|chat|saved|search|youtube|photos|drive|phone|web|site|news|\.(com|org|net)\b/i;
// Each question gives only what it asked about, from where it asked: the email question's items come
// from email, the calendar question's from the calendar, tasks or Keep, and the interests question's
// are ideas (from chats, saved info, searches, Maps). An item outside that, like a pickup "from the
// calendar" out of the interests question, was put together from what Gemini remembers, not found.
var FIT = { mail: /gmail|email|mail/i, calendar: /calendar|tasks?|keep/i, mountain: /search|web|site|\.(com|org|net)|resort|news/i, life: /chat|saved|search|youtube|maps|photos|web|drive|memory|interest/i };
function fits(pass, about, src) {
  if (pass === 'life' && !/^idea:/.test(about)) return false;
  if (pass === 'mountain' && !/^mountain:/.test(about)) return false;
  return !FIT[pass] || FIT[pass].test(String(src || ''));
}
var PACE = { often: 0.67, normal: 1, light: 2 };
var RETRY_MIN = 10, MOVED_MIN = 10, STUCK_MS = 6 * 60000;
// An unchanged answer counts as nothing new for up to SAME_FOR (then a list is made again, so times
// like "tomorrow" are read afresh); an answer under SHORT characters is a "nothing" or a "can't".
var SAME_FOR = 3 * 3600000, SHORT = 240;
// What a pass read (or Gemini said) is what made the list we have, not long ago.
function sameAs(k, pass, h, now) {
  var was = (k.inputs || {})[pass.key];
  return !!(was && was.h === h && now - was.at < SAME_FOR && !(k.failed || {})[pass.key]);
}
// The same answer again: what's listed from it was just looked at and still holds.
function stillSo(pass, now) {
  var k = store.getJson(GEM_KB, EMPTY);
  (k.items || []).forEach(function (it) { if (it.pass === pass.key && !it.missed) it.at = now; });
  store.setJson(GEM_KB, k);
  return { same: true };
}
// One plain sentence with no number in it: "Nothing new in your Gmail." (a time or a date means a thing).
function onlyWords(t) { t = String(t || '').trim(); return !/\d/.test(t) && !/\n/.test(t) && (t.match(/[.!?](\s|$)/g) || []).length <= 1; }
function hashOf(t) { var h = 0; t = String(t || ''); for (var i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }

function passOf(key) { return PASSES.filter(function (p) { return p.key === key; })[0] || null; }
function pace() { return PACE[store.get().gatherPace] || 1; }

// A departure from what Gather found, within the hour.
function leavingSoon(k, now) {
  return ((k && k.items) || []).some(function (it) { return it.leave && it.leave > now - 15 * 60000 && it.leave - now < 3600000; });
}
// Minutes between asks for a pass, at your pace.
function everyMin(pass, k, now) {
  var base = pass.soon && leavingSoon(k, now) ? pass.soon : pass.every;
  return Math.max(5, Math.round(base * pace()));
}

// Who answers now: 'gemini' (all passes), 'api' (trips and ideas), or null.
function asker() {
  if (mygemini.enabled() && mygemini.status().state === 'working') return 'gemini';
  return byKey() ? 'api' : null;
}
// Email and Calendar need your Gemini account, or your Google sign-in (read straight from Google).
// The ski area you're at (Gather's snapshot.ski), for the mountain pass; '' anywhere else.
var skiArea = '';
function passesFor(who) {
  return PASSES.filter(function (p) { return (!p.ski || !!skiArea) && (who === 'gemini' || !p.gemini || (p.google && googleOn())); });
}
// Who reads a pass: Google's APIs when you're signed in and it's an Email or Calendar pass (never on
// Watch Hub's AI: what Google's API reads would go to it).
function viaGoogle(pass) { return !!(pass.google && googleOn()); }

// The passes due now, most overdue first. A pass that failed waits RETRY_MIN before another try; one
// whose answer is kept (held) goes as soon as it may. Going somewhere else makes trips and ideas due
// once they're MOVED_MIN old.
function duePasses(k, now, who, moved, half) {
  var last = k.last || {}, failed = k.failed || {};
  return passesFor(who).map(function (p) {
    var age = now - (last[p.key] || 0), every = everyMin(p, k, now) * 60000;
    var retry = failed[p.key] && now - failed[p.key] < RETRY_MIN * 60000;
    var due = !retry && (age >= every * (half ? 0.5 : 1) || !!heldFor(p.key, now) ||
                         (moved && (p.key === 'trips' || p.key === 'life') && age >= MOVED_MIN * 60000));
    return { p: p, due: due, over: age / every };
  }).filter(function (x) { return x.due; }).sort(function (a, b) { return b.over - a.over; }).map(function (x) { return x.p; });
}
// An answer from your Gemini account kept because its list-making failed: { text, at }, or null.
function heldFor(key, now) {
  var k = store.getJson(GEM_HELD, null);
  if (!k || now - k.at >= HELD_FOR) return null;
  if (k.pass === key) return { text: k.text, at: k.at };
  var r = (k.round || []).filter(function (x) { return x.pass === key; })[0];
  return r ? { text: r.text, at: k.at } : null;
}

// When each pass last went and goes next, for settings.
function schedule(k, now) {
  var who = asker(), syncs = store.getJson(GEM_SYNCS, []);
  return PASSES.filter(function (p) { return !p.ski || !!skiArea; }).map(function (p) {   // the mountain pass only on a ski day
    var last = (k.last || {})[p.key] || 0, mine = syncs.filter(function (s) { return s.pass === p.key; })[0] || null;
    var on = !!who && passesFor(who).indexOf(p) >= 0;
    return { key: p.key, name: p.name, every: everyMin(p, k, now), last: last || null, next: on ? Math.max(now, last + everyMin(p, k, now) * 60000) : null,
             on: on, needs: p.gemini && who !== 'gemini' ? 'your Gemini account or Google sign-in' : '', via: on && viaGoogle(p) ? 'google' : '',
             saved: mine && mine.saved != null ? mine.saved : null, error: mine && mine.error || null };
  });
}

// The shape of the list. "from"/"until" is when it is worth a glance on my watch, not how long it
// is true: a trip in February matters the day before, not today. On Watch Hub's AI each item also
// says itself at four lengths ("lines"): the hub never sees an item's words, so the face words its
// card from these (fit.fromLines).
var LINES = '"lines":["<the item in at most 16 characters>","<at most 30>","<at most 60>","<at most 120>"],';
var LINE_MAX = [16, 30, 60, 120];
var SHAPE = '{"items":[{"about":"<kind:short-name, e.g. package:rei-order, event:dentist, bill:electric, trip:school-pickup, ' +
  'idea:recipe-miso-salmon>","title":"<=40 characters","detail":"<=120 characters","why":"<=80 characters, why it matters to me",' +
  '"source":"<where it was found: gmail, calendar, tasks, keep, maps, chats, saved info, search>",' +
  '"asof":"<ISO date of that source: when the email came or the note was written>",' +
  '"from":"<ISO time it is first worth a glance on my watch: for something days away, the day before>",' +
  '"until":"<ISO time it stops mattering: when it is over>",' +
  '"time":"<ISO time it happens, when it happens at a set time (a pickup, a delivery window, a reservation), or empty>",' +
  '"leave":"<for a trip: ISO time to leave, or empty>","importance":<1-5>,"icon":"<' + ideas.ICONS.join('|') + '>",' +
  '"place":"<place name exactly as found, or empty>","done":false}],"notes":["<a lasting fact about me, useful for my ' +
  'watch, e.g. I ski at Crystal most winter Saturdays>"]}';
function shapeOf(lines) {
  if (!lines) return SHAPE;
  return SHAPE.replace('"done":false}', LINES + '"done":false}') + ' "lines" is the item said at four lengths for my watch, each ' +
    'complete on its own, facts only, nothing added.';
}

// With an API key, your Gemini account is asked in plain words (asking it for strict JSON in the same
// breath made it answer from memory instead of opening Gmail), and your API model only turns that
// answer into the list: it adds nothing.
function structureText(lines) {
  return 'You turn what someone\'s own Gemini assistant found in their Google apps into a list for their ' +
  'smartwatch. Use only what the text says: never add, guess or complete a name, address, time or number. Drop anything ' +
  'that does not say where it was found, anything already over, and anything that is not about this person. A place to go ' +
  'with a time to leave is a "trip:" item with "leave"; a suggestion for today is an "idea:<topic>" item. Reply with only ' +
  'this JSON: ' + shapeOf(lines) + '. At most 12 items and 5 notes.';
}
var STRUCTURE = structureText(false);

// The list made from your Gemini account's plain answer: by your key's model, or, on Watch Hub's AI,
// by your Gemini account itself, so what it found never goes to Watch Hub. Resolves the JSON or null.
function structure(system, prompt, opts) {
  if (!agent.hosted()) return agent.ask(system, prompt, opts);
  return mygemini.ask(system + '\n\n' + prompt, { full: true }).then(function (r) { return extract(r.text); });
}

// Without your Gemini account: your API model, told what the phone knows, for trips and ideas.
var API_SYSTEM = 'You help run someone\'s smartwatch face. You know only what you are told about them here (their calendar, ' +
  'what they told you, notes, where they are) and what a web search finds. Answer the question with only this JSON: ' + SHAPE +
  '. At most 8 items and 3 notes. "source" is "calendar", "saved info" or "web" for what you used. Never make up a place, ' +
  'name, time or number; with nothing worth saying, reply with an empty list.';

// What a pass asks. snapshot: { place, moving, situation, pos, events: [line], about: [line] }.
function question(now, snapshot, have, pass, prose) {
  pass = pass || PASSES[0];
  var where = snapshot ? [snapshot.place && 'at ' + snapshot.place, snapshot.moving, snapshot.situation].filter(Boolean).join(', ') : '';
  var near = snapshot && snapshot.pos && (pass.key === 'trips' || pass.key === 'life')
    ? ' (near ' + snapshot.pos.lat.toFixed(3) + ', ' + snapshot.pos.lon.toFixed(3) + ')' : '';
  var known = (have.items || []).filter(function (it) { return (it.pass || 'mail') === pass.key; }).slice(0, 12)
    .map(function (it) { return it.about + ' (' + it.title + ')'; });
  var taste = pass.key === 'life' ? ideas.tasteLines(store.get().ratings || {}).join(' ') : '';
  return (typeof pass.ask === 'function' ? pass.ask(snapshot) : pass.ask) + ' It is now ' + new Date(now).toString().slice(0, 21) + ' (' + localIso(now) + ')' + (where ? '; I am ' + where + near : '') +
    '. ' + (taste ? taste + ' ' : '') + 'This is for my smartwatch. Only list what you actually found just now, with where you found it in "source" ' +
    '(gmail, calendar, tasks, keep, maps, chats, saved info, search): never guess, never fill a gap with something likely, never make ' +
    'up a name, address, time or number. If you found nothing, reply with an empty list. Facts only, no advice; never account numbers, ' +
    'codes or passwords. Leave out what is already over, dealt with or replaced by something newer: an old email about something that ' +
    'must have happened by now is not news. Leave out what being where I am makes pointless (directions to a place I am at). ' +
    'Leave out the weather (the watch has its own forecast). ' + text.NO_SEND_OFF + ' ' +
    (known.length ? 'Last time you listed: ' + known.join('; ') + '. Keep those that are still true (same "about"), mark finished ones "done": true. ' : '') +
    standing() +
    (prose ? 'Reply as a plain list, one line per thing: what it is, when (date and time), where, and which app or chat you ' +
             'found it in and the date of that message or note' + (pass.key === 'trips' ? ', and when to leave' : '') + '. At most 12 lines, nothing else.'
           : 'Reply with only this JSON and nothing else: ' + shapeOf(agent.hosted()) + '. At most 12 items and 5 notes.');
}

// Your rules (rules.js), so it doesn't list what you've said not to show. The face takes those out
// anyway; this keeps them from crowding out what you do want.
function standing() {
  var l = rules.lines();
  return (l.length ? 'Never list these, I have said so: ' + l.join(' ') + ' ' : '') +
    'A routine with exceptions ("weekdays except Tuesdays") does not happen on its exception days: check today\'s day before listing one. ';
}

// The API model's question for a pass, with what the phone knows.
function apiQuestion(now, snapshot, have, pass) {
  var lines = [question(now, snapshot, have, pass, false)];
  if (snapshot && snapshot.events && snapshot.events.length) lines.push('My calendar (next 12 hours): ' + snapshot.events.join('; ') + '.');
  if (snapshot && snapshot.about && snapshot.about.length) lines.push('About me: ' + snapshot.about.join('; ') + '.');
  return lines.join('\n');
}

// What came back when it couldn't be read, without what it says: how long, whether there was a list.
function shape(t) {
  t = String(t || '');
  t = t.replace(/[‘’]/g, "'");   // Gemini writes can’t
  return { len: t.length, brace: t.indexOf('{') >= 0,
           refused: /\b(can't|cannot|unable|don't have access|do not have access|not able|isn't available|turn on|connect|enable)\b/i.test(t),
           nothing: /\b(nothing|no (events|plans|appointments|emails?|messages|deliveries|items|reminders|tasks)|don't see any|didn't find|couldn't find|no upcoming)\b/i.test(t) };
}

function extract(text) {
  var t = String(text || '').replace(/\\_/g, '_').replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
  var a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { return null; }
}

function clip(v, n) { v = String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); return v.length > n ? v.slice(0, n - 1) + '…' : v; }
function when(v) { if (v == null || v === '') return null; var t = typeof v === 'number' ? v : Date.parse(v); return isFinite(t) ? t : null; }
function slug(v) { return String(v || '').toLowerCase().replace(/[^a-z0-9:._-]+/g, '-').replace(/-*:-*/g, ':').replace(/^-+|-+$/g, '').slice(0, 60); }

// An answer merged into what the face knew: items by `about` (an item it leaves out stays until its
// window closes, except a pass's own ideas, which each answer replaces; "done" ends it), notes added once.
function merge(prev, o, now, pass, by) {
  var items = {}, retired = prev.retired || {};
  Object.keys(retired).forEach(function (k) { if (retired[k] < now) delete retired[k]; });
  var fresh = o && Array.isArray(o.items);
  (prev.items || []).forEach(function (it) {
    if (it.until < now) return;
    if (fresh && pass === 'life' && /^idea:/.test(it.about)) return;   // last time's ideas give way to this time's
    items[it.about] = it;
  });
  var saved = 0, dropped = 0, told = {};
  ((o && o.items) || []).slice(0, 20).forEach(function (x) {
    if (!x || !x.title || text.sendsOff(x.title, x.detail)) return;
    if (pass && !(x.done === true) && !SOURCES.test(String(x.source || ''))) { dropped++; return; }
    var about = slug(x.about) || 'note:' + slug(x.title);
    if (pass && !(x.done === true) && !fits(pass, about, x.source)) { dropped++; return; }
    if (about.indexOf(':') < 0) about = 'note:' + about;
    if (x.done === true) { delete items[about]; return; }
    if (retired[about]) return;
    var from = when(x.from), until = when(x.until), time = when(x.time), leave = when(x.leave);
    if (until == null || until <= now) until = /^idea:/.test(about) ? now + 4 * 3600000 : now + 86400000;
    until = Math.min(until, now + 7 * 86400000);
    var imp = Math.round(Number(x.importance) || 3);
    var it = { about: about, title: clip(x.title, 60), detail: clip(x.detail, 200), why: clip(x.why, 120),
               from: from, until: until, time: time, importance: Math.max(1, Math.min(5, imp)), place: clip(x.place, 80),
               source: 'gemini', by: by || 'Gemini', at: now, pass: pass || '', src: clip(x.source, 30) };
    var asof = when(x.asof);
    if (asof && asof < now) it.asof = asof;
    told[about] = 1;
    if (leave && /^trip:/.test(about)) it.leave = leave;
    if (x.icon) it.icon = clip(x.icon, 12).toLowerCase();
    var lines = linesOf(x.lines);
    if (lines) it.lines = lines;
    if (/^idea:/.test(about)) ratings.topic(ratings.slug(about.slice(5).split(/[-:]/)[0]), '');
    items[about] = it;
    saved++;
  });
  // Each question says what it listed last time and asks to keep what's still true. One it found other
  // things for but not this one, twice, isn't so any more (relevance.js); one that found nothing says nothing.
  var asked = (prev.items || []).filter(function (it) { return it.pass === pass; }).slice(0, 12).map(function (it) { return it.about; });   // the ones question() names
  if (saved && pass) asked.forEach(function (k) {
    var it = items[k];
    if (!it || it.pass !== pass || told[k]) return;
    items[k] = Object.assign({}, it, { missed: (it.missed || 0) + 1 });
  });
  var notes = (prev.notes || []).slice();
  ((o && o.notes) || []).slice(0, 5).forEach(function (n) {
    var t = clip(typeof n === 'string' ? n : n && n.text, 200);
    if (!t || noteBook.vague(t) || notes.some(function (m) { return m.text.toLowerCase() === t.toLowerCase(); })) return;
    notes.push({ id: 'g' + now.toString(36) + notes.length, text: t, by: by || 'Gemini', at: now });
  });
  var list = newest(Object.keys(items).map(function (k) { return items[k]; }), function (it) { return it.title; }, 0.8);
  // Told twice in other words ("Zoe alternate pickup tomorrow", "Cait Yahnee picking up Zoe"): over by
  // the same hour, and the whole telling shares most of its words.
  list = newest(list, function (it) { return it.title + ' ' + (it.detail || ''); }, 0.6, function (a, b) {
    return a.until != null && b.until != null && Math.abs(a.until - b.until) <= 3 * 3600000;
  }).sort(function (a, b) { return b.importance - a.importance || a.until - b.until; }).slice(0, 40);
  notes = newest(notes, function (m) { return m.text; }, 0.55);
  return { kb: { rev: 'g' + now, items: list, notes: notes.slice(-30), retired: retired, at: now, last: prev.last || {}, failed: prev.failed || {}, inputs: prev.inputs || {} },
           saved: saved, dropped: dropped };
}

// An item's words at four lengths (LINES): strings only, each cut to its length; null with none.
function linesOf(v) {
  if (!Array.isArray(v)) return null;
  var out = [];
  v.slice(0, LINE_MAX.length).forEach(function (l, i) {
    if (typeof l !== 'string') return;
    l = clip(l, LINE_MAX[i]);
    if (l) out.push(l);
  });
  return out.length ? out : null;
}

// The same thing found twice (by two passes, under two names) is kept once: the newest telling.
// Alike means sharing most of their words (and at least three), roughly stemmed.
var STOP = /^(the|and|for|with|from|that|this|are|was|has|have|her|his|its|our|your|their|into|about|on|at|in|of|to|a|an)$/;
function words(t) {
  return String(t || '').toLowerCase().split(/[^a-z0-9]+/).filter(function (w) { return w.length > 1 && !STOP.test(w); })
    .map(function (w) { return (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w.replace(/s$/, '')).slice(0, 5); });
}
function alike(a, b, share) {
  var x = words(a), y = words(b);
  if (!x.length || !y.length) return false;
  if (x.join(' ') === y.join(' ')) return true;
  var set = {}; x.forEach(function (w) { set[w] = 1; });
  var both = 0, seen = {};
  y.forEach(function (w) { if (set[w] && !seen[w]) { seen[w] = 1; both++; } });
  var small = Math.min(Object.keys(set).length, y.filter(function (w, i) { return y.indexOf(w) === i; }).length);
  return both >= 3 && both / small >= share;
}
function newest(list, textOf, share, near) {
  var keep = [];
  list.slice().sort(function (a, b) { return (b.at || 0) - (a.at || 0); }).forEach(function (it) {
    if (!keep.some(function (k) {   // the same pickup on two days is two things
      return !(k.time && it.time && Math.abs(k.time - it.time) > 12 * 3600000) && (!near || near(k, it)) && alike(textOf(k), textOf(it), share);
    })) keep.push(it);
  });
  return list.filter(function (it) { return keep.indexOf(it) >= 0; });
}

function logGem(entry) {
  var list = store.getJson(GEM_SYNCS, []);
  list.unshift(entry);
  store.setJson(GEM_SYNCS, list.slice(0, 12));
}

// Where Gather stands, for settings: under way (and doing what, since when), and how the last went.
function progress() {
  return { running: gst.busy ? { since: gst.since, step: gst.step, pass: gst.pass, n: gst.n, of: gst.of } : null, last: gst.last };
}
function note(error) { gst.last = { at: Date.now(), ok: false, error: String(error || 'Did not start.') }; }

// Signed in to Google: read the pass's mail, or calendar and tasks, straight from Google, then one call
// to your AI (your key, or your Gemini account without one) makes the list.
var GOOGLE_SYSTEM = 'You pick what someone should see on their smartwatch face in the next 48 hours, from their own Gmail, ' +
  'Google Calendar and Google Tasks, given to you below. Use only what is given: never add, guess or complete a name, address, ' +
  'time or number. Leave out newsletters, ads, receipts with nothing to do, anything already over and anything not about this ' +
  'person. An older message about something since settled, or replaced by a newer one, is over. Facts only, no advice; never account numbers, codes or passwords. ' + text.NO_SEND_OFF + ' Worth a card: deliveries and ' +
  'the day they arrive, orders ready to pick up, bills and deadlines, reservations and tickets, appointments and what to bring, ' +
  'trips, messages from real people waiting for a reply, tasks due. The watch already shows the calendar: add an event only when ' +
  'there is something more to know or prepare (who is coming, what to bring), or a place to go, which is a "trip:<short-name>" item ' +
  'with "time" (when to be there) and "place" (the place or address exactly as written). Something days away matters from the day ' +
  'before ("from"). "source" is gmail, calendar or tasks. Reply with only this JSON: ' + SHAPE + '. At most 12 items and 3 notes.';

function googleAsk(pass, now, have, meta) {
  gst.step = pass.key === 'mail' ? 'reading your Gmail' : 'reading your Google Calendar and Tasks';
  var reading = pass.key === 'mail'
    ? google.mail().then(function (m) { return 'GMAIL (recent, newest first): ' + JSON.stringify(m); })
    : Promise.all([google.calendar(now, 48).catch(function (e) { return e; }), google.tasks(now, 48).catch(function (e) { return e; })]).then(function (r) {
        if (r[0] instanceof Error && r[1] instanceof Error) throw r[0];
        return 'CALENDAR (next 48 hours): ' + (r[0] instanceof Error ? 'could not be read' : JSON.stringify(r[0])) +
               '\n\nTASKS (due soon): ' + (r[1] instanceof Error ? 'could not be read' : JSON.stringify(r[1]));
      });
  return reading.then(function (data) {
    // The same mail or calendar as last time it made a list: nothing to ask.
    var h = hashOf(data);
    if (sameAs(store.getJson(GEM_KB, EMPTY), pass, h, now)) return stillSo(pass, now);
    meta.inHash = h;
    var known = (have.items || []).filter(function (it) { return it.pass === pass.key; }).slice(0, 12).map(function (it) { return it.about + ' (' + it.title + ')'; });
    var q = 'It is now ' + new Date(now).toString().slice(0, 21) + ' (' + localIso(now) + ').\n' +
            (known.length ? 'Last time you listed: ' + known.join('; ') + '. Keep the same "about" for the same thing; mark finished ones "done": true.\n' : '') +
            standing() + '\n' + data;
    if (byKey()) {
      gst.step = 'making a list from your ' + (pass.key === 'mail' ? 'mail' : 'calendar and tasks');
      return agent.ask(GOOGLE_SYSTEM, q, { maxTokens: 2500, purpose: 'gather' });
    }
    gst.step = 'asking your Gemini account to make a list';
    return mygemini.ask(GOOGLE_SYSTEM + '\n\n' + q, { full: true }).then(function (r) { return extract(r.text); });
  });
}

// One pass: ask, make the list, save it. Resolves true when it saved something. In a round
// (batch), your Gemini account's plain answer comes back unlisted ({ prose }), for one list-making
// call over the round's answers (listRound).
function runPass(pass, who, now, snapshot, batch) {
  var kbNow = store.getJson(GEM_KB, EMPTY), seen = null, by = who === 'gemini' ? 'Gemini' : agent.name() || 'your AI';
  var asking, meta = {};
  if (viaGoogle(pass)) {
    by = 'Google';
    asking = googleAsk(pass, now, kbNow, meta);
  } else if (who === 'api') {
    gst.step = 'asking ' + by + ' about ' + pass.name.toLowerCase();
    asking = agent.ask(API_SYSTEM, apiQuestion(now, snapshot, kbNow, pass), { search: !!pass.search, maxTokens: 2500, purpose: 'gather' });
  } else {
    // Your key makes the list from Gemini's plain answer; with no key, or your key out of credit for
    // now, Gemini is asked for the list itself. On Watch Hub's AI, Gemini makes the list from its
    // own plain answer in a second question (structure): the hub isn't asked, out of credit or not.
    var hosted = agent.hosted(), prose = hosted || (agent.ready() && !agent.paused()), q = question(now, snapshot, kbNow, pass, prose);
    var ask = function () {   // a connection that drops mid-answer gets one more try straight away
      return mygemini.ask(q, { full: true }).catch(function (e) { if (/dropped|too long/.test(e.message)) return mygemini.ask(q, { full: true }); throw e; });
    };
    // An answer whose list-making failed is kept a while: the next try makes the list from it
    // instead of asking Gemini again.
    var held = prose ? heldFor(pass.key, now) : null;
    gst.step = held ? 'making the list from Gemini\'s last answer about ' + pass.name.toLowerCase() : 'asking your Gemini account about ' + pass.name.toLowerCase();
    asking = (held ? Promise.resolve({ text: held.text, held: true }) : ask()).then(function (r) {
      seen = shape(r.text);
      if (r.partial) seen.partial = true;
      if (r.held) seen.held = true;
      if (!prose) return extract(r.text);
      if (!String(r.text || '').trim()) return null;
      // Some answers need no list-making call: word for word what it said last time, a short "nothing
      // new" (what's known stays until its window closes), or a short "I can't open Gmail".
      var h = hashOf(String(r.text).replace(/\s+/g, ' ').trim()), bare = seen.len < SHORT && onlyWords(r.text);
      if (!r.held && sameAs(kbNow, pass, h, now)) return stillSo(pass, now);
      if (!r.held && bare && seen.nothing && !seen.refused) return { same: true, nothing: true };
      if (!r.held && bare && seen.refused) return null;
      meta.inHash = h;
      if (batch) return { prose: { pass: pass, text: String(r.text).slice(0, 6000), h: h, seen: seen } };
      store.setJson(GEM_HELD, { pass: pass.key, at: held ? held.at : now, text: String(r.text).slice(0, 6000) });
      gst.step = 'making a list of what Gemini found about ' + pass.name.toLowerCase();
      return structure(structureText(hosted), 'Now: ' + localIso(now) + ' (' + new Date(now).toString().slice(0, 15) + ').\n\nWhat it found:\n' +
                       String(r.text).slice(0, 6000), { maxTokens: 2500, purpose: 'list' }).then(function (o) {
        if (o) store.setJson(GEM_HELD, null);
        return o;
      });
    });
  }
  return asking.then(function (o) {
    if (!o) { var err = new Error((who === 'api' ? by : 'Gemini') + '\'s answer had no list I could read'); err.seen = seen; throw err; }
    if (o.prose) return o;
    if (o.same) {   // nothing new: what's known stays, the pass's pace starts again
      var k0 = store.getJson(GEM_KB, EMPTY);
      k0.last = k0.last || {}; k0.failed = k0.failed || {};
      k0.last[pass.key] = now;
      delete k0.failed[pass.key];
      store.setJson(GEM_KB, k0);
      logGem({ by: by, pass: pass.key, at: Date.now(), saved: 0, dropped: 0, items: (k0.items || []).length, same: true, nothing: !!o.nothing, seen: seen });
      return { saved: 0, same: true };
    }
    var m = merge(store.getJson(GEM_KB, EMPTY), o, Date.now(), pass.key, by);
    m.kb.last[pass.key] = now;
    delete m.kb.failed[pass.key];
    if (meta.inHash) { m.kb.inputs = m.kb.inputs || {}; m.kb.inputs[pass.key] = { h: meta.inHash, at: now }; }
    store.setJson(GEM_KB, m.kb);
    logGem({ by: by, pass: pass.key, at: Date.now(), saved: m.saved, dropped: m.dropped, items: m.kb.items.length, prose: who !== 'api' && by !== 'Google', seen: seen });
    return { saved: m.saved };
  }).catch(function (e) {
    var k = store.getJson(GEM_KB, EMPTY);
    k.last = k.last || {}; k.failed = k.failed || {};
    k.failed[pass.key] = Date.now();
    k.last[pass.key] = now;   // its pace starts again; a failure is retried after RETRY_MIN
    store.setJson(GEM_KB, k);
    logGem({ by: by, pass: pass.key, at: Date.now(), error: e.message, errors: [e.message], prose: who !== 'api', seen: e.seen || seen });
    return { error: e.message };
  });
}

// A round's plain answers from your Gemini account made into one list by your key, in one call: each
// item goes back to the pass whose part it came from (or that it fits), and is saved as that pass's.
var ROUND = ' The text comes in parts, each headed [mail], [calendar], [trips] or [life]: give each item "pass": the part it ' +
  'came from. At most 12 items per part.';
function listRound(got, now) {
  var keys = got.map(function (g) { return g.pass.key; });
  var at = (heldFor(keys[0], now) || {}).at || now;
  store.setJson(GEM_HELD, { at: at, round: got.map(function (g) { return { pass: g.pass.key, text: g.text }; }) });
  gst.step = 'making one list of what Gemini found';
  var one = got.length === 1;
  var body = one ? got[0].text : got.map(function (g) { return '[' + g.pass.key + '] About ' + g.pass.name.toLowerCase() + ':\n' + g.text; }).join('\n\n');
  var sys = structureText(agent.hosted());
  return structure(one ? sys : sys + ROUND, 'Now: ' + localIso(now) + ' (' + new Date(now).toString().slice(0, 15) + ').\n\nWhat it found:\n' + body,
                   { maxTokens: Math.min(6000, 2500 + 1200 * (got.length - 1)), purpose: 'list' }).then(function (o) {
    if (!o || !Array.isArray(o.items)) throw new Error('Gemini\'s answers had no list I could read');
    store.setJson(GEM_HELD, null);
    var parts = {};
    keys.forEach(function (k) { parts[k] = []; });
    o.items.forEach(function (x) {
      if (!x) return;
      var about = slug(x.about) || 'note:' + slug(x.title), k = String(x.pass || '').toLowerCase().replace(/[^a-z]/g, '');
      if (one) k = keys[0];
      else if (!parts[k]) k = keys.filter(function (q) { return fits(q, about, x.source); })[0];
      if (k) parts[k].push(x);
    });
    var saved = 0;
    got.forEach(function (g, i) {
      var m = merge(store.getJson(GEM_KB, EMPTY), { items: parts[g.pass.key], notes: i ? [] : o.notes }, Date.now(), g.pass.key, 'Gemini');
      m.kb.last[g.pass.key] = now;
      delete m.kb.failed[g.pass.key];
      m.kb.inputs = m.kb.inputs || {};
      m.kb.inputs[g.pass.key] = { h: g.h, at: now };
      store.setJson(GEM_KB, m.kb);
      logGem({ by: 'Gemini', pass: g.pass.key, at: Date.now(), saved: m.saved, dropped: m.dropped, items: m.kb.items.length, prose: true, round: keys.length, seen: g.seen });
      saved += m.saved;
    });
    return { saved: saved };
  }).catch(function (e) {
    var k = store.getJson(GEM_KB, EMPTY);
    k.last = k.last || {}; k.failed = k.failed || {};
    got.forEach(function (g) {
      k.failed[g.pass.key] = Date.now(); k.last[g.pass.key] = now;
      logGem({ by: 'Gemini', pass: g.pass.key, at: Date.now(), error: e.message, errors: [e.message], prose: true, round: keys.length, seen: g.seen });
    });
    store.setJson(GEM_KB, k);
    return { error: e.message };
  });
}

// Asks what's due. force: true asks for ideas now plus whatever is due; 'all' asks every pass; 'wake' every pass that's due.
// Resolves true when what the face knows changed. Never stays stuck: a run past STUCK_MS is let go.
function pullGemini(screen, snapshot, force) {
  var now = Date.now();
  if (gst.busy && now - gst.since < STUCK_MS * Math.max(1, gst.of || 1)) return Promise.resolve(false);
  var who = asker();
  if (!who) {
    if (force) {
      var why = mygemini.enabled() ? 'Your Gemini account needs signing in again (settings, Your AI).' : 'No AI to ask: sign in to your Gemini account or add a key.';
      note(why);
      return Promise.reject(new Error(why));
    }
    return Promise.resolve(false);
  }
  if (snapshot && snapshot.asleep && !force) return Promise.resolve(false);
  skiArea = snapshot && snapshot.ski ? String(snapshot.ski).slice(0, 60) : '';
  var have = store.getJson(GEM_KB, EMPTY);
  var where = snapshot ? (snapshot.place || '') + '|' + (snapshot.situation || '') : '';
  var moved = !!(gst.situation && where && where !== gst.situation);
  var list = duePasses(have, now, who, moved);
  if (force === 'all') list = passesFor(who);
  else if (force === 'wake') { /* back on your wrist: every pass that's due, in one go */ }
  else if (force) list = [passOf('life')].concat(list.filter(function (p) { return p.key !== 'life'; }));
  else if (list.length) list = duePasses(have, now, who, moved, true);   // a round: what's due, and what's half way there
  if (!list.length) return Promise.resolve(false);
  gst.situation = where;
  var run = { since: now };
  gst.busy = true; gst.since = now; gst.of = list.length; gst.run = run;
  gst.n = 1; gst.pass = list[0].key; gst.step = 'starting: ' + list[0].name.toLowerCase();
  var changed = false, errors = [], saved = 0, prose = [];
  var chain = Promise.resolve();
  list.forEach(function (pass, i) {
    chain = chain.then(function () {
      if (gst.run !== run) return;   // let go as stuck; a newer run is under way
      gst.n = i + 1; gst.pass = pass.key;
      return runPass(pass, who, now, snapshot, list.length > 1).then(function (r) {
        if (r.prose) prose.push(r.prose);
        else if (r.error) errors.push(pass.name + ': ' + r.error);
        else if (!r.same) { changed = true; saved += r.saved; if (gst.onChange) gst.onChange(); }
      });
    });
  });
  // One list from the round's answers.
  chain = chain.then(function () {
    if (gst.run !== run || !prose.length) return;
    return listRound(prose, now).then(function (r) {
      if (r.error) errors.push((prose.length === 1 ? prose[0].pass.name : 'The list') + ': ' + r.error);
      else if (!r.same) { changed = true; saved += r.saved || 0; if (gst.onChange) gst.onChange(); }
    });
  });
  return chain.then(function () {
    if (gst.run !== run) return changed;
    gst.error = errors.length && !changed ? errors[0] : null;
    gst.last = { at: Date.now(), ok: !errors.length || changed, error: errors.join(' · '), saved: saved, passes: list.length };
    gst.busy = false; gst.run = null;
    return changed;
  });
}
function onChange(fn) { gst.onChange = fn; }

// Items whose window is open now, most important first.
function active(k, now) {
  return ((k && k.items) || []).filter(function (it) {
    return (it.from == null || it.from <= now) && it.until >= now;
  }).sort(function (a, b) { return (b.importance - a.importance) || ((a.from || 0) - (b.from || 0)); });
}

// What your assistant knows, split into what is worth a card now and background the agents should
// know but not show. A card is for something within about a day: at a set time in the next 24 hours,
// or ending within 36. A trip in February, a laptop you were researching, the places you like: those
// are background. An item about a calendar event that has ended, or whose time is over an hour gone,
// is over: neither.
var CARD_AHEAD = 24 * 3600000, CARD_SPAN = 36 * 3600000, OVER_AFTER = 3600000;
function split(k, now, events) {
  var ended = (events || []).filter(function (e) { return e.end <= now && e.end > now - 18 * 3600000; });
  var later = (events || []).filter(function (e) { return e.end > now; });
  var out = { cards: [], background: [], ideas: [] };
  ((k && k.items) || []).forEach(function (it) {
    if (it.until < now) return;
    if (/^idea:/.test(it.about || '')) { if (it.from == null || it.from <= now) out.ideas.push(it); return; }   // ideas.js shows these
    if (it.time && it.time < now - OVER_AFTER) return;
    if (eventFor(it, ended) && !eventFor(it, later)) return;
    var open = it.from == null || it.from <= now;
    var soon = it.time ? it.time <= now + CARD_AHEAD : it.until - now <= CARD_SPAN;
    if (open && soon) out.cards.push(it);
    else out.background.push(it);
  });
  out.cards.sort(function (a, b) { return (b.importance - a.importance) || ((a.from || 0) - (b.from || 0)); });
  out.background.sort(function (a, b) { return b.importance - a.importance; });
  return out;
}
// Background as short lines for a prompt ("Tokyo ski trip via YVR: departing Feb 13…").
function backgroundLines(k, now, events) {
  return split(k, now, events).background.slice(0, 8).map(function (it) {
    return clip(it.title + (it.detail ? ': ' + it.detail : ''), 160);
  });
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

// Each link with when its assistant last used it (from the relay's last answer); a link the relay
// has that this phone lost shows too, without its address, so it can be cut off.
function linkStatus() {
  var theirs = st.links || null, mine = links();
  var out = mine.map(function (l) {
    var t = theirs && theirs.filter(function (x) { return x.id === l.id; })[0];
    return { id: l.id, name: l.name, url: l.url, ingest: l.url.replace('/mcp/', '/ingest/'), at: l.at || (t && t.at) || 0, used: t ? t.used || 0 : null, gone: !!(theirs && !t) };
  });
  (theirs || []).forEach(function (t) {
    if (!mine.some(function (l) { return l.id === t.id; })) out.push({ id: t.id, name: t.name, url: '', ingest: '', at: t.at || 0, used: t.used || 0, lost: true });
  });
  return out;
}
function status() {
  var k = kb(), src = source();
  var c = connector();
  return { on: on(), source: src, inbox: inbox(), google: google.status(), relayOn: relayOn(), configured: configured(), gemini: mygemini.enabled() ? mygemini.status().state : 'off',
           url: base(), connector: c, ingest: c ? c.replace('/mcp/', '/ingest/') : '', links: linkStatus(),
           syncs: store.getJson(src === 'gemini' ? GEM_SYNCS : SYNCS, []), lastSync: src === 'gemini' ? (k.at || 0) : st.last,
           error: src === 'gemini' ? gst.error : st.error, rev: k.rev, items: k.items, notes: k.notes, at: k.at || null,
           asker: src === 'gemini' ? asker() : null, pace: store.get().gatherPace || 'normal',
           passes: src === 'gemini' ? schedule(k, Date.now()) : [], progress: progress() };
}

module.exports = {
  _alike: alike, split: split, backgroundLines: backgroundLines, sync: sync, kb: kb, active: active, eventFor: eventFor, newConnector: newConnector, cutOff: cutOff, links: links, connector: connector,
                   forget: forget, retire: retire, onAsk: onAsk, inbox: inbox, poll: function () { return relaySync(null, null, true); }, wipe: wipe, status: status, on: on, source: source, _norm: norm,
                   _merge: merge, _question: question, _structureText: structureText, _linesOf: linesOf, PASSES: PASSES, _extract: extract, _shape: shape,
                   duePasses: duePasses, progress: progress, note: note, onChange: onChange, asker: asker, _stuckMs: function (ms) { STUCK_MS = ms; } };
