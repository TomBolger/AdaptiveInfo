// Your lasting corrections, enforced by the face itself: "no Zoe pickup cards on Tuesdays". A note
// asks the AI to take something into account, and an AI can miss it (a Gemini answer built a
// Tuesday pickup from "every weekday except Tuesdays"). A rule doesn't depend on that: anything about
// those words, on those days, is taken out of what the face knows, of your calendar and of trips
// before any AI or card sees it. Made by the chat agent's block_cards tool; listed and removed in
// settings. Kept on this phone only.
var store = require('./store');

var KEY = 'ai.rules', MAX = 30;
var DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
var DAY_NAMES = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];

function norm(t) { return String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
function list() { var l = store.getJson(KEY, []); return Array.isArray(l) ? l : []; }

// "Tuesday", "tues", "weekends", "weekdays", or day numbers; nothing: every day.
function parseDays(days) {
  var out = [];
  (Array.isArray(days) ? days : String(days || '').split(/[\s,;/]+|\band\b/)).forEach(function (d) {
    if (typeof d === 'number' && d >= 0 && d < 7) { out.push(d); return; }
    var s = norm(d);
    if (!s) return;
    if (/^weekend/.test(s)) { out.push(0, 6); return; }
    if (/^weekday/.test(s)) { out.push(1, 2, 3, 4, 5); return; }
    var i = DAYS.indexOf(s.slice(0, 3));
    if (i >= 0) out.push(i);
  });
  return out.filter(function (d, i) { return out.indexOf(d) === i; }).sort();
}

function describe(r) {
  return 'No cards about "' + r.words + '"' + (r.days.length ? ' on ' + r.days.map(function (d) { return DAY_NAMES[d]; }).join(', ').replace(/, ([^,]*)$/, ' or $1') : '');
}

function add(words, days) {
  var w = norm(words).split(' ').filter(function (x) { return x.length > 1; }).slice(0, 6).join(' ');
  if (!w) return null;
  var r = { id: 'r' + Date.now().toString(36), words: w, days: parseDays(days), at: Date.now() };
  var l = list().filter(function (x) { return !(x.words === r.words && String(x.days) === String(r.days)); });
  l.push(r);
  store.setJson(KEY, l.slice(-MAX));
  return describe(r) + '.';
}
// By id, or every rule whose words contain these words.
function remove(what) {
  var w = norm(what), l = list();
  var keep = l.filter(function (r) { return r.id !== what && !(w && r.words.indexOf(w) >= 0); });
  store.setJson(KEY, keep);
  return l.length - keep.length;
}

// Every word of the rule appears in the text: as the start of a word ("pickup" matches "pickups"),
// or with the spaces taken out ("pickup" matches "pick up"); a plural rule word matches the singular.
function matches(r, text) {
  var t = norm(text);
  if (!t) return false;
  var words = t.split(' '), joined = t.replace(/ /g, '');
  return r.words.split(' ').every(function (w) {
    if (w.length > 3) w = w.replace(/(es|s)$/, '');   // "ideas" matches "idea", "pickups" "pickup"
    return words.some(function (x) { return x.indexOf(w) === 0; }) || joined.indexOf(w) >= 0;
  });
}
// Is something with this text, on the day of `at` (ms), blocked?
function blocks(text, at) {
  var day = new Date(at || Date.now()).getDay();
  return list().some(function (r) { return (!r.days.length || r.days.indexOf(day) >= 0) && matches(r, text); });
}

// What the face knows: an item's day is when it happens (or starts, or you leave).
function items(list0, now) {
  return (list0 || []).filter(function (it) {
    return !blocks([it.title, it.detail, it.about && it.about.replace(/^[a-z]+:/, '').replace(/-/g, ' '), it.place && (it.place.name || it.place)].join(' '),
                   it.time || it.leave || it.from || now);
  });
}
function events(list0) {
  return (list0 || []).filter(function (e) { return !blocks([e.title, e.location].join(' '), e.start); });
}
// For prompts: the rules as plain sentences, so the AIs don't suggest these either.
function lines() { return list().map(function (r) { return describe(r) + ' (I said so).'; }); }

function clear() { store.setJson(KEY, []); }

module.exports = { clear: clear, list: list, add: add, remove: remove, blocks: blocks, items: items, events: events, lines: lines, describe: describe, parseDays: parseDays };
