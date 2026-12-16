// The specific cards the watch has shown ("Salmon teriyaki rice bowl", "Your REI package arrives
// today"), for settings: under each category, the latest ones with a thumbs up or down.
//   up:   more like this. This card comes first when it's around, and the AIs hear you liked it.
//   down: not this. It never shows again (nor a card that says the same thing), and the AIs hear
//         you didn't want it, so they suggest fewer like it.
// Only cards about one thing are kept: the weather or the next event is a kind of card, scored
// by its category, not a suggestion. Keeps 21 days, cards you voted on 60.
var store = require('./store');
var read = require('./read');
var cats = require('./categories');
var KIND = require('./protocol').KIND;

var KEY = 'ai.history';
var MAX = 160, KEEP = 21 * 86400000, KEEP_VOTED = 60 * 86400000, TOUCH = 10 * 60000;

function all() { var l = store.getJson(KEY, []); return Array.isArray(l) ? l : []; }
function save(list) { store.setJson(KEY, list); }

// A card about one thing, as an entry; null for a kind of card.
function entryOf(c) {
  if (!c || c.kind === KIND.NAV || c.kind === KIND.MAP || !c.rate) return null;
  var k = read.keyOf(c);
  if (!k || k === c.rate) return null;
  var title = String(c.name || c.origTitle || c.title || String(c.items || '').split('\t')[0] || '').replace(/\s+/g, ' ').trim();
  if (!title) return null;
  return { key: k, rate: c.rate, cat: cats.of(c.rate), title: title.slice(0, 60),
           body: String(c.body || '').replace(/\s+/g, ' ').trim().slice(0, 140), words: read.words(title) };
}

function prune(list, now) {
  return list.filter(function (x) { return now - Math.max(x.last, x.votedAt || 0) < (x.v ? KEEP_VOTED : KEEP); }).slice(0, MAX);
}

// The cards on screen now. Writes only when something is new or an hour-old entry comes back.
function note(cards, now) {
  var list = all(), changed = false;
  (cards || []).forEach(function (c) {
    var e = entryOf(c);
    if (!e) return;
    var i = -1;
    for (var j = 0; j < list.length; j++) if (list[j].key === e.key) { i = j; break; }
    if (i < 0) { e.at = e.last = now; list.unshift(e); changed = true; return; }
    var x = list[i];
    if (now - x.last < TOUCH && x.title === e.title) return;
    list.splice(i, 1);
    list.unshift(Object.assign(x, { title: e.title, body: e.body || x.body, words: e.words, cat: e.cat, rate: e.rate, last: now }));
    changed = true;
  });
  if (changed) save(prune(list, now));
}

// Your vote on one: 1 up, -1 down, 0 none.
function vote(key, v, now) {
  var list = all(), hit = false;
  v = v > 0 ? 1 : v < 0 ? -1 : 0;
  list.forEach(function (x) { if (x.key === key) { hit = true; if (v) { x.v = v; x.votedAt = now; } else { delete x.v; delete x.votedAt; } } });
  if (hit) save(list);
  return hit;
}

// Every thumb taken back (the cards stay listed).
function clearVotes() { save(all().map(function (x) { delete x.v; delete x.votedAt; return x; })); }

function voted(list, v) { return (list || all()).filter(function (x) { return x.v === v; }); }

// Is this card one you voted on (v: 1 or -1)? The same key, or the same thing in other words
// under the same kind (the AI's next "Salmon teriyaki bowl" after you said no to "Salmon teriyaki rice bowl").
function matches(list, c, v) {
  var e = entryOf(c);
  if (!e) return false;
  return voted(list, v).some(function (x) {
    return x.key === e.key || x.rate === e.rate && x.words.length >= 2 && e.words.length >= 2 && read.same(e.words, x.words);
  });
}

// For the AIs: what you liked and didn't, newest first.
function taste(list) {
  var by = function (v) {
    return voted(list, v).sort(function (a, b) { return (b.votedAt || 0) - (a.votedAt || 0); }).slice(0, 8)
      .map(function (x) { return x.title + (x.body ? ' (' + x.body.slice(0, 60) + ')' : ''); });
  };
  return { liked: by(1), disliked: by(-1) };
}

// For settings: per category, the latest first, at most n each.
function forSettings(n) {
  var out = {};
  all().forEach(function (x) {
    var l = out[x.cat] = out[x.cat] || [];
    if (l.length < (n || 15)) l.push({ key: x.key, title: x.title, body: x.body, at: x.at, last: x.last, v: x.v || 0 });
  });
  return out;
}

module.exports = { clearVotes: clearVotes, note: note, vote: vote, matches: matches, taste: taste, forSettings: forSettings, all: all, entryOf: entryOf };
