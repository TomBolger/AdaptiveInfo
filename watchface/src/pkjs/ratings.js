// Your say on each type of card: a score from -10 to +10 set in settings (0 by default).
//
//   +1..+9   added to the card's usefulness (0-10), so it wins more often
//   +10      pinned: on screen whenever the face has one, up to 3 at a time (with more than 3
//            pinned, the 3 most useful of them stay pinned and the rest are just very useful)
//   -1..-9   taken off its usefulness
//   -10      never shown again (and the agent is told not to suggest it)
//
// Every card the face can show carries a `rate` key from CATALOG; the cards that are the screen
// itself (the run, the map, turn-by-turn) and warnings about the face (the Gemini link) don't.
// The settings page lists the types most recently shown first. Pure apart from seen(): runs in Node.
var store = require('./store');

var SEEN = 'ai.seen';
var MAX = 10, PINS = 3, PINNED_PRIO = 10.5;

var FEED = { recipe: 'Recipe ideas', drink: 'Drink ideas', watch: 'Something to watch', read: 'Something to read',
             listen: 'Something to listen to', play: 'Games to play', project: 'Your projects', outing: 'Things to do nearby',
             errand: 'Errands', health: 'Health', social: 'Friends and family', learn: 'Something to learn', deal: 'Deals',
             sport: 'Sport', news: 'News', other: 'Other ideas' };

var SIGNALS = { alert: 'Severe weather alerts', quake: 'Earthquakes', rainSoon: 'Rain starting soon', air: 'Air quality',
                tide: 'Tides and the sea', fx: 'Exchange rates abroad', abroad: 'Tips in another country', holiday: 'Public holidays',
                aurora: 'Aurora', meteors: 'Meteor showers', eclipse: 'Eclipses', moon: 'Full and new moon', golden: 'Golden hour',
                daylight: 'Shortest and longest day', clocks: 'Clock changes', frost: 'Frost tonight', wind: 'Strong wind',
                snow: 'Snow tomorrow', uv: 'High UV', parked: 'Where you parked', battery: 'Low watch battery',
                steps: 'Steps left to your goal', birthday: 'Birthdays', trip: 'Flights', bedtime: 'Bedtime before an early start',
                nearby: 'Notable places nearby', pollen: 'Pollen' };

var BUILT_IN = [['weather', 'Weather'], ['next', 'Next event'], ['agenda', 'Today\'s meetings'], ['free', 'Free until…'],
                ['trip', 'Time to leave'], ['tripWeather', 'Weather for a trip'], ['insight', 'Planner notes'],
                ['tips', 'Tips from the agent'], ['walkSteps', 'Steps while walking'], ['venue', 'Where you are eating'],
                ['order', 'What to order'], ['skiSnow', 'Snow conditions (skiing)'], ['lift', 'Nearest lift']];

var CATALOG = BUILT_IN.map(function (x) { return { key: x[0], label: x[1] }; })
  .concat(Object.keys(FEED).map(function (t) { return { key: 'idea.' + t, label: FEED[t] }; }))
  .concat(Object.keys(SIGNALS).map(function (k) { return { key: 'sig.' + k, label: SIGNALS[k] }; }));
var LABEL = {};
CATALOG.forEach(function (c) { LABEL[c.key] = c.label; });

function clampScore(v) { v = Math.round(Number(v) || 0); return v > MAX ? MAX : v < -MAX ? -MAX : v; }
function score(ratings, key) { return key && ratings ? clampScore(ratings[key]) : 0; }
function blocked(ratings, key) { return score(ratings, key) <= -MAX; }
function pinnedKey(ratings, key) { return score(ratings, key) >= MAX; }

// Scores the cards: drops the blocked ones, shifts the rest, pins up to 3 (the most useful first).
// Returns new card objects; a pinned card has pin: true and sorts above everything else.
function apply(cards, ratings) {
  var out = [], pins = [];
  (cards || []).forEach(function (c) {
    var r = score(ratings, c.rate);
    if (r <= -MAX) return;
    var x = Object.assign({}, c);
    if (r >= MAX) pins.push(x);
    else if (r) x.prio = Math.max(0, Math.min(10, x.prio + r));
    out.push(x);
  });
  pins.sort(function (a, b) { return b.prio - a.prio; }).forEach(function (x, i) {
    if (i < PINS) { x.pin = true; x.prio = PINNED_PRIO; } else x.prio = 10;
  });
  return out;
}

// Idea types (feed.js) you scored, for the agent's prompt.
function ideaTaste(ratings) {
  var likes = [], never = [], fewer = [];
  Object.keys(FEED).forEach(function (t) {
    var r = score(ratings, 'idea.' + t);
    if (r >= 3) likes.push(t); else if (r <= -MAX) never.push(t); else if (r <= -3) fewer.push(t);
  });
  return { likes: likes, never: never, fewer: fewer };
}

// ---- when each type was last on the watch ----------------------------------------------------------

function seen() { return store.getJson(SEEN, {}) || {}; }

// Records the types on screen now. Writes at most once a minute per type.
function saw(cards, now) {
  var s = seen(), changed = false;
  (cards || []).forEach(function (c) {
    [c.rate].concat(c.also || []).forEach(function (k) {
      if (k && LABEL[k] && !(now - (s[k] || 0) < 60000)) { s[k] = now; changed = true; }
    });
  });
  if (changed) store.setJson(SEEN, s);
}

// For the settings page: every type, the most recently shown first, then the rest in catalog order.
function list(seenMap) {
  seenMap = seenMap || seen();
  return CATALOG.map(function (c, i) { return { key: c.key, label: c.label, seen: seenMap[c.key] || 0, i: i }; })
    .sort(function (a, b) { return b.seen - a.seen || a.i - b.i; })
    .map(function (x) { return { key: x.key, label: x.label, seen: x.seen }; });
}

module.exports = { CATALOG: CATALOG, apply: apply, score: score, blocked: blocked, pinned: pinnedKey, ideaTaste: ideaTaste,
                   saw: saw, seen: seen, list: list, MAX: MAX, PINS: PINS };
