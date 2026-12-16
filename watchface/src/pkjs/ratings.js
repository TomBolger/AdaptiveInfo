// Your say on each type of card: a score from -10 to +10 set in settings (0 by default).
//
//   +1..+9   added to the card's usefulness (0-10), so it wins more often
//   +10      pinned: on screen whenever the face has one, up to 3 at a time (with more than 3
//            pinned, the 3 most useful of them stay pinned and the rest are just very useful)
//   -1..-9   taken off its usefulness
//   -10      never shown again (and the agent is told not to suggest it)
//
// Every card the face can show carries a `rate` key: the face's own cards from CATALOG, and the
// agent's cards 'idea.<topic>', where the agent names the topic itself ("maps-review", "recipe",
// "team-score") and gives it a label ("Google Maps reviews"). The cards that are the screen itself
// (the run, the map, turn-by-turn) and warnings about the face (the Gemini link) have none.
// The settings page lists the types most recently shown first. Pure apart from the stored
// seen/topic records: runs in Node.
var store = require('./store');
var cats = require('./categories');
var KIND = require('./protocol').KIND;

var SEEN = 'ai.seen';
var TOPICS = 'ai.topics';   // { 'idea.<topic>': { label, shown, dismissed, hidden, at } }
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
                ['order', 'What to order'], ['skiSnow', 'Snow conditions (skiing)'], ['lift', 'Nearest lift'],
                ['know.car', 'Your Tesla']];

// The face's own cards. The agent's topics are added as it names them (topics()).
var CATALOG = BUILT_IN.map(function (x) { return { key: x[0], label: x[1] }; })
  .concat(Object.keys(SIGNALS).map(function (k) { return { key: 'sig.' + k, label: SIGNALS[k] }; }));
var LABEL = {};
CATALOG.forEach(function (c) { LABEL[c.key] = c.label; });
// Labels for the topics the agent used before it named its own (scores you gave them still count).
Object.keys(FEED).forEach(function (t) { LABEL['idea.' + t] = FEED[t]; });

// ---- the agent's topics ------------------------------------------------------------------------
function topics() { return store.getJson(TOPICS, {}) || {}; }

function slug(t) { return String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'other'; }

// The agent names a topic and how it reads in settings.
function topic(name, label) {
  var key = 'idea.' + slug(name), all = topics(), t = all[key] || { shown: 0, dismissed: 0, hidden: 0 };
  var l = String(label || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (l && t.label !== l) { t.label = l; all[key] = t; store.setJson(TOPICS, all); }
  else if (!all[key]) { all[key] = t; store.setJson(TOPICS, all); }
  return key;
}

function labelOf(key) {
  if (!key) return null;
  if (/^cat\./.test(key)) return key.indexOf('@') > 0 ? null : cats.label(key.slice(4));
  var t = topics()[key];
  if (t && t.label) return t.label;
  if (LABEL[key]) return LABEL[key];
  if (/^idea\./.test(key)) { var w = key.slice(5).replace(/-/g, ' '); return w.charAt(0).toUpperCase() + w.slice(1); }
  if (/^know\./.test(key)) { var k = key.slice(5).replace(/-/g, ' '); return 'From your assistant: ' + k; }
  return null;
}

// Back to neutral: the agent's topics keep their names, not their tally of shown and hidden.
function resetTopics() {
  var all = topics();
  Object.keys(all).forEach(function (k) { all[k] = { label: all[k].label, shown: 0, dismissed: 0, hidden: 0 }; });
  store.setJson(TOPICS, all);
}

// You dismissed or hid a card of this type: the agent hears about it at its next check-in.
function feedback(key, kind) {
  if (!key) return;
  var all = topics(), t = all[key] || { shown: 0, dismissed: 0, hidden: 0 };
  t[kind] = (t[kind] || 0) + 1;
  t.at = Date.now();
  all[key] = t;
  store.setJson(TOPICS, all);
}

// ---- shapes ---------------------------------------------------------------------------------------
// Each type can also be scored per shape, "<type>@<columns>x<rows>" (weather@2x2): up or down makes
// the face pick that shape more or less, +10 pins the type in that shape (on screen whenever it has
// one, in that shape unless the screen can't hold it), -10 never uses that shape.
var SIZE = require('./protocol').SIZE;
var SHAPES = [['1x1', SIZE.T], ['1x2', SIZE.Q], ['2x1', SIZE.S], ['1x3', SIZE.V3], ['2x2', SIZE.M], ['1x4', SIZE.V4],
              ['2x3', SIZE.L], ['2x4', SIZE.FULL]];
var SHAPE_SIZE = {}, SHAPE_NAME = {};
SHAPES.forEach(function (x) { SHAPE_SIZE[x[0]] = x[1]; SHAPE_NAME[x[1]] = x[0]; });
function shapeKey(type, size) { return type + '@' + (SHAPE_NAME[size] || size); }
// { size: score } for the shapes of this type you scored.
function shapeScores(ratings, type) {
  var out = null;
  if (!type || !ratings) return out;
  Object.keys(ratings).forEach(function (k) {
    var at = k.lastIndexOf('@');
    if (at < 0 || k.slice(0, at) !== type || SHAPE_SIZE[k.slice(at + 1)] == null) return;
    var v = clampScore(ratings[k]);
    if (v) (out = out || {})[SHAPE_SIZE[k.slice(at + 1)]] = v;
  });
  return out;
}
// The shape this type is pinned in, if any (the larger, if two).
function pinnedShape(ratings, type) { return pinOf(shapeScores(ratings, type)); }
function pinOf(sh) {
  var best = null;
  if (sh) SHAPES.forEach(function (x) { if (sh[x[1]] >= 10) best = x[1]; });
  return best;
}

// ---- categories (categories.js) -------------------------------------------------------------------
// A kind's own score wins; with none, its category's counts. Its layouts the same way, shape by
// shape, but only the layouts this card can take at all (a map is never one row).
function catKey(key) { return key && !/^cat\./.test(key) ? cats.key(cats.of(key)) : null; }
function eff(ratings, key) {
  var own = score(ratings, key);
  return own || !key ? own : score(ratings, catKey(key));
}
function suits(c, size) {
  if (c.fixed || c.kind === KIND.NAV) return false;
  if (c.kind === KIND.MAP) return size === SIZE.M || size === SIZE.L;
  if (c.kind === KIND.METRICS) return size !== SIZE.V3 && size !== SIZE.V4;
  return true;
}
function cardShapes(ratings, c) {
  var own = shapeScores(ratings, c.rate), cat = c.rate ? shapeScores(ratings, catKey(c.rate)) : null, out = null;
  if (cat) Object.keys(cat).forEach(function (z) { if (suits(c, Number(z))) (out = out || {})[z] = cat[z]; });
  if (own) Object.keys(own).forEach(function (z) { (out = out || {})[z] = own[z]; });
  return out;
}

function clampScore(v) { v = Math.round(Number(v) || 0); return v > MAX ? MAX : v < -MAX ? -MAX : v; }
function score(ratings, key) { return key && ratings ? clampScore(ratings[key]) : 0; }
function blocked(ratings, key) { return eff(ratings, key) <= -MAX; }
function pinnedKey(ratings, key) {
  return eff(ratings, key) >= MAX || pinnedShape(ratings, key) != null || !!key && pinnedShape(ratings, catKey(key)) != null;
}

// Scores the cards: drops the blocked ones, shifts the rest, pins up to 3 (the most useful first).
// Returns new card objects; a pinned card has pin: true and sorts above everything else.
function apply(cards, ratings) {
  var out = [], pins = [];
  (cards || []).forEach(function (c) {
    var r = eff(ratings, c.rate);
    if (r <= -MAX) return;
    var x = Object.assign({}, c), sh = cardShapes(ratings, c), pin = pinOf(sh);
    if (sh) x.shapes = sh;
    if (pin != null) {
      x.pinSize = pin; x.want = pin;
      if (pin === SIZE.FULL) x.size = SIZE.FULL;
    }
    if (r >= MAX || pin != null) pins.push(x);
    else if (r) x.prio = Math.max(0, Math.min(10, x.prio + r));
    out.push(x);
  });
  pins.sort(function (a, b) { return b.prio - a.prio; }).forEach(function (x, i) {
    if (i < PINS) { x.pin = true; x.prio = PINNED_PRIO; }
    else {   // past the 3 pins: just very useful, its shape a strong wish
      x.prio = 10;
      if (x.pinSize === SIZE.FULL) x.size = SIZE.L;
      delete x.pinSize;
    }
  });
  return out;
}

// The agent's topics you scored, for its prompt.
function ideaTaste(ratings) {
  var likes = [], never = [], fewer = [], keys = {};
  Object.keys(ratings || {}).concat(Object.keys(topics())).forEach(function (k) { if (/^idea\./.test(k)) keys[k.slice(5)] = true; });
  Object.keys(keys).forEach(function (t) {
    var r = score(ratings, 'idea.' + t);
    if (r >= 3) likes.push(t); else if (r <= -MAX) never.push(t); else if (r <= -3) fewer.push(t);
  });
  // Whole categories of idea you scored.
  ['food', 'ideas', 'places', 'active'].forEach(function (id) {
    var r = score(ratings, cats.key(id)), l = cats.label(id).toLowerCase();
    if (r >= 3) likes.push(l); else if (r <= -MAX) never.push(l); else if (r <= -3) fewer.push(l);
  });
  return { likes: likes, never: never, fewer: fewer };
}

// ---- when each type was last on the watch ----------------------------------------------------------

function seen() { return store.getJson(SEEN, {}) || {}; }

// Records the types on screen now. Writes at most once a minute per type; an agent topic back on
// screen after half an hour counts as shown again.
function saw(cards, now) {
  var s = seen(), changed = false, all = null;
  (cards || []).forEach(function (c) {
    [c.rate].concat(c.also || []).forEach(function (k) {
      if (!k || !labelOf(k) || now - (s[k] || 0) < 60000) return;
      if (/^idea\./.test(k) && now - (s[k] || 0) > 30 * 60000) {
        all = all || topics();
        var t = all[k] || { shown: 0, dismissed: 0, hidden: 0 };
        t.shown = (t.shown || 0) + 1;
        all[k] = t;
      }
      s[k] = now;
      changed = true;
    });
  });
  if (changed) store.setJson(SEEN, s);
  if (all) store.setJson(TOPICS, all);
}

// For the settings page: the face's own types and the agent's topics (those it has named, shown
// or you scored), the most recently shown first, then the rest in catalog order.
function list(seenMap, ratings) {
  seenMap = seenMap || seen();
  var keys = {}, all = topics(), out = CATALOG.slice();
  Object.keys(all).concat(Object.keys(seenMap), Object.keys(ratings || {})).forEach(function (k) {
    if (/^(idea|know)\./.test(k) && !keys[k]) { keys[k] = true; out.push({ key: k, label: labelOf(k) }); }
  });
  return out.map(function (c, i) {
    var t = all[c.key];
    return { key: c.key, label: c.label, seen: seenMap[c.key] || 0, i: i, agent: /^idea\./.test(c.key),
             stats: t ? { shown: t.shown || 0, dismissed: t.dismissed || 0, hidden: t.hidden || 0 } : null };
  }).sort(function (a, b) { return b.seen - a.seen || a.i - b.i; })
    .map(function (x) { return { key: x.key, label: x.label, seen: x.seen, agent: x.agent, stats: x.stats }; });
}

// The topics the agent named for its cards, with what you did with them. A topic you rated before
// it was ever shown has no counts yet: that is 0, not a crash that stops every check-in.
function agentTopics(R) {
  return list(null, R).filter(function (t) { return t.agent; }).map(function (t) {
    var n = t.stats || {};
    return { key: t.key, label: t.label, shown: n.shown || 0, dismissed: n.dismissed || 0, hidden: n.hidden || 0, score: score(R, t.key) };
  });
}

module.exports = { resetTopics: resetTopics, SHAPES: SHAPES, shapeKey: shapeKey, shapeScores: shapeScores, pinnedShape: pinnedShape, agentTopics: agentTopics, CATALOG: CATALOG, topic: topic, topics: topics, labelOf: labelOf, feedback: feedback, slug: slug, apply: apply, score: score, eff: eff, catKey: catKey, blocked: blocked, pinned: pinnedKey, ideaTaste: ideaTaste,
                   saw: saw, seen: seen, list: list, MAX: MAX, PINS: PINS };
