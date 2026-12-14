// Cards you've read. Dismissing a card from the shake menu (and waiting at "Why?") says "got it",
// not "never again": the watch did its job. "Fetch new cards?" says the same of every card up.
// A read card stays off the face while it's the same news, and comes back by itself when it
// isn't any more:
//   - it's about something else under the same name (next year's Geminids, a different forecast),
//   - it has turned urgent since (an event you read about at noon, now about to start),
//   - or what it's about is over (the event ended, the shower's peak passed), or the day turned.
// Nothing here scores a kind of card down: that's the thumbs-down at "Why?" (ratings.js).
// Pure: the caller keeps the list (index.js stores it on the phone).

var URGENT = 9;               // prio at which a card is about to matter (an event starting)
var MAX_MS = 3 * 86400000;    // nothing stays read longer than this
var STOP = { a: 1, an: 1, the: 1, of: 1, at: 1, in: 1, on: 1, to: 1, for: 1, and: 1, with: 1, now: 1, next: 1, until: 1,
             tonight: 1, today: 1, tomorrow: 1, night: 1, min: 1, h: 1, m: 1, am: 1, pm: 1 };

// What a card is about: its thing (an event, a knowledge item, a shower) or else its kind and words.
function keyOf(c) {
  if (c.key) return String(c.key);
  var r = c.rate || '';
  if (r && !/^(idea\.|tips|insight|order|composer)/.test(r)) return r;
  return (r || 'card') + '|' + words(said(c)).slice(0, 3).join(' ');
}

// What it says it is: the title it came with, before the composer reworded it or a small form cut it.
function said(c) { return c.origTitle || c.title || ''; }
// How much it mattered on its own, before the plan ranked it.
function prioOf(c) { return c.origPrio != null ? c.origPrio : c.prio || 0; }

// The words that say which thing it is: no numbers (a countdown ticks), no filler.
function words(s) {
  return String(s || '').toLowerCase().replace(/[^a-zÀ-ɏ ]+/g, ' ').split(/\s+/)
    .filter(function (w) { return w.length > 1 && !STOP[w]; });
}

// The same news: one's words are mostly the other's ("Geminids peak tonight" and "Geminids peak
// tomorrow night" are; "Rain soon" and "Partly cloudy" aren't).
function same(a, b) {
  if (!a.length || !b.length) return a.length === b.length;
  var n = 0;
  a.forEach(function (w) { if (b.indexOf(w) >= 0) n++; });
  return n / Math.min(a.length, b.length) >= 0.6;
}

function shared(a, b) { return a.filter(function (x) { return b.indexOf(x) >= 0; }).length; }

// When reading it stops counting: what it's about ends, else the next morning (4am), at least 6 hours.
function untilOf(c, now) {
  if (c.keyUntil && c.keyUntil > now) return Math.min(c.keyUntil, now + MAX_MS);
  var d = new Date(now);
  var morning = new Date(d.getFullYear(), d.getMonth(), d.getDate() + (d.getHours() >= 4 ? 1 : 0), 4).getTime();
  return Math.min(Math.max(morning, now + 6 * 3600000), now + MAX_MS);
}

// A name the composer will recognise: its title, or for "Next · in 2h" what comes next.
function nameOf(c) {
  if (words(said(c)).length) return said(c);
  return String(c.body || '').split(/ · |\n/)[0] || c.name || c.title || '';
}

function entry(c, now) {
  var k = keyOf(c);
  // A card the composer wrote itself may say what another card says ("Geminids tonight" for the
  // sky card): matched by its words, whatever the other is filed under.
  return { key: k, loose: /^(composer|own:)/.test(k) || undefined, words: words(said(c)), urgent: prioOf(c) >= URGENT,
           title: nameOf(c).slice(0, 40), at: now, until: untilOf(c, now) };
}

// Mark cards read. Returns the new list (one entry per thing, the newest wins).
function mark(list, cards, now) {
  var out = live(list, now);
  (cards || []).forEach(function (c) {
    var e = entry(c, now);
    out = out.filter(function (x) { return x.key !== e.key; });
    out.push(e);
  });
  return out.slice(-40);
}

function live(list, now) { return (list || []).filter(function (x) { return x.until > now; }); }

// Is this card one you've read, and still the same news?
function has(list, c, now) {
  var k = keyOf(c);
  var w = words(said(c));
  return live(list, now).some(function (x) {
    if (x.key !== k && !(x.loose && x.words.length && shared(w, x.words) >= Math.min(2, x.words.length))) return false;
    if (prioOf(c) >= URGENT && !x.urgent) return false;   // it has come up since
    return same(w, x.words);
  });
}

// The read cards' names, for the composer.
function titles(list, now) { return live(list, now).map(function (x) { return x.title; }).filter(Boolean); }

module.exports = { mark: mark, has: has, live: live, titles: titles, keyOf: keyOf, words: words, same: same, URGENT: URGENT };
