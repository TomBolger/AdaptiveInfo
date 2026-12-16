// How long a card stays on the watch. Pure; runs in Node tests.
//
// You look at the watch hundreds of times a day: news you've seen there a while is read, whether or
// not you dismissed it. So a card that tells you something once (an email, an idea, the place you
// just arrived at) has a lifetime on the screen, counted from when it first showed; past it, it's
// read (read.js: it stays off while it's the same news, and comes back if it changes or turns
// urgent). Cards that keep themselves current (the weather, your calendar, the trip you're about
// to take, your car, your steps) have none.
//
// Cards with a lifetime are temporary: the screen always keeps room for one (pack.js), and they
// can push the long-lived ones smaller or off it.

var MIN = 60000;
// [rate, minutes]: the first that matches.
var LIFE = [
  [/^venue$/, 10],                                   // where you just arrived: hours, what's there
  [/^know\.car$/, null],                             // your car: true until it isn't
  [/^know\./, 45],                                   // email, your assistant's news
  [/^(idea\.|composer|tips|insight|order|free)/, 30],   // ideas: drinks, recipes, something to do
  [/^sig\./, 90]                                     // alerts and nearby things
];

// Minutes on screen, or null: no limit.
function minutes(c) {
  var r = String(c && c.rate || '');
  if (!r && c && /^own:/.test(c.key || '')) r = 'composer';
  for (var i = 0; i < LIFE.length; i++) if (LIFE[i][0].test(r)) return LIFE[i][1];
  return null;
}
function temporary(c) { return minutes(c) != null; }

// seen: { key: first shown at }. Cards now on the watch are noted; what's not been on it for a day
// is forgotten. keyOf: read.keyOf. Returns the new map.
function note(seen, cards, now, keyOf) {
  var out = {};
  Object.keys(seen || {}).forEach(function (k) { if (now - seen[k] < 86400000) out[k] = seen[k]; });
  (cards || []).forEach(function (c) {
    if (!temporary(c)) return;
    var k = keyOf(c);
    if (out[k] == null) out[k] = now;
  });
  return out;
}

// The cards on the watch whose time is up.
function due(seen, cards, now, keyOf) {
  return (cards || []).filter(function (c) {
    var m = minutes(c), at = m != null && seen ? seen[keyOf(c)] : null;
    return at != null && now - at >= m * MIN;
  });
}

// When the next one is up (ms), or null.
function next(seen, cards, now, keyOf) {
  var t = null;
  (cards || []).forEach(function (c) {
    var m = minutes(c), at = m != null && seen ? seen[keyOf(c)] : null;
    if (at == null) return;
    var end = at + m * MIN;
    if (t == null || end < t) t = end;
  });
  return t;
}

module.exports = { minutes: minutes, temporary: temporary, note: note, due: due, next: next, LIFE: LIFE };
