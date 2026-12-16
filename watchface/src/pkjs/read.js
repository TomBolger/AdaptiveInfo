// Cards you've read. Dismissing a card from the shake menu says "got it", not "never again": the
// watch did its job. "Fetch new cards?" says the same of the short-lived cards up, and a card whose
// time on the screen is up (life.js) is read too.
//
// A read card drops a tier: one read once is tier 2, read again (after it came back) tier 3, and so
// on. A card's usefulness shrinks by TIER_K a tier (tierPrio), so a read card only takes room when
// little that's new is left: the most useful tier-2 card (10 → 1.2) just beats the least useful new
// one, and nothing more. The screen never runs dry, and what you've read sinks under what you haven't.
//
// It's back at tier 1 (forgotten) as soon as there's a reason:
//   - it's about something else under the same name (next year's Geminids, a different forecast),
//   - it has turned urgent since (an event you read about at noon, now about to start),
//   - what it's about is over (the event ended, the shower's peak passed),
//   - a card about where you are (categories.js: places): you've moved on (PLACE_M),
//   - anything else: the day turned.
// Nothing here scores a kind of card down: that's the thumbs-down at "Why?" (ratings.js).
// Pure: the caller keeps the list (index.js stores it on the phone).
var cats = require('./categories');

var URGENT = 9;               // prio at which a card is about to matter (an event starting)
var MAX_MS = 7 * 86400000;    // nothing stays read longer than this
var TIER_K = 0.12;            // usefulness kept per tier down
var PLACE_M = 800;            // a card about where you are is news again this far away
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

// A card about the place you're at: read there, news again somewhere else.
function placeBound(c) { return cats.ofCard(c) === 'places'; }

function far(a, b) {
  if (!a || !b) return false;
  var kx = Math.cos(a.lat * Math.PI / 180) * 111320, dx = (b.lon - a.lon) * kx, dy = (b.lat - a.lat) * 110540;
  return Math.sqrt(dx * dx + dy * dy) > PLACE_M;
}

// When reading it stops counting: what it's about ends; a place card when you leave (else a week);
// anything else the next morning (4am), at least 6 hours.
function untilOf(c, now, bound) {
  if (c.keyUntil && c.keyUntil > now) return Math.min(c.keyUntil, now + MAX_MS);
  if (bound) return now + MAX_MS;
  var d = new Date(now);
  var morning = new Date(d.getFullYear(), d.getMonth(), d.getDate() + (d.getHours() >= 4 ? 1 : 0), 4).getTime();
  return Math.min(Math.max(morning, now + 6 * 3600000), now + MAX_MS);
}

// A name the composer will recognise: its title, or for "Next · in 2h" what comes next.
function nameOf(c) {
  if (words(said(c)).length) return said(c);
  return String(c.body || '').split(/ · |\n/)[0] || c.name || c.title || '';
}

function entry(c, now, here) {
  var k = keyOf(c), bound = placeBound(c) && !!here;
  // A card the composer wrote itself may say what another card says ("Geminids tonight" for the
  // sky card): matched by its words, whatever the other is filed under.
  return { key: k, loose: /^(composer|own:)/.test(k) || undefined, words: words(said(c)), urgent: prioOf(c) >= URGENT,
           title: nameOf(c).slice(0, 40), at: now, until: untilOf(c, now, bound), tier: 2,
           pos: bound ? { lat: here.lat, lon: here.lon } : undefined };
}

function live(list, now) { return (list || []).filter(function (x) { return x.until > now; }); }

// The entry that says this card is read, if it still holds. here: where you are now (optional).
function find(list, c, now, here) {
  var k = keyOf(c), w = words(said(c)), best = null;
  live(list, now).forEach(function (x) {
    if (x.key !== k && !(x.loose && x.words.length && shared(w, x.words) >= Math.min(2, x.words.length))) return;
    if (prioOf(c) >= URGENT && !x.urgent) return;   // it has come up since
    if (x.pos && far(x.pos, here)) return;          // you've moved on from where you read it
    if (!same(w, x.words)) return;
    if (!best || (x.tier || 2) > (best.tier || 2)) best = x;
  });
  return best;
}

// Mark cards read. Returns the new list (one entry per thing, the newest wins). A card read again
// while it was still read (it came back because little else was left) drops one more tier.
function mark(list, cards, now, here) {
  var out = live(list, now);
  (cards || []).forEach(function (c) {
    var e = entry(c, now, here), was = find(out, c, now, here);
    if (was) e.tier = (was.tier || 2) + 1;
    out = out.filter(function (x) { return x.key !== e.key && x !== was; });
    out.push(e);
  });
  return out.slice(-80);
}

// 1: news; 2: read once; 3: read twice; ...
function tier(list, c, now, here) { var x = find(list, c, now, here); return x ? x.tier || 2 : 1; }
// Is this card one you've read, and still the same news?
function has(list, c, now, here) { return !!find(list, c, now, here); }
// Its usefulness at its tier.
function tierPrio(prio, t) { return t > 1 ? prio * Math.pow(TIER_K, t - 1) : prio; }

// The read cards' names, for the composer.
function titles(list, now) { return live(list, now).map(function (x) { return x.title; }).filter(Boolean); }

module.exports = { mark: mark, has: has, tier: tier, tierPrio: tierPrio, TIER_K: TIER_K, live: live, titles: titles, keyOf: keyOf, words: words, same: same, URGENT: URGENT };
