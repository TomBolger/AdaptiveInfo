// What may go to Watch Hub, the hosted AI (agent.js, provider 'hub'). The rule lives here, in one
// place: what is private never goes there, only a label for it ("a private email card, at 15:00").
// Pure; runs in Node tests.
//
// Private is anything about the wearer: what their assistant found (email, calendar, notes, the
// relay's inbox, Tesla), calendar events, trips and the places they saved, and the notes the face
// keeps about them. Public is data anyone could look up: the weather and the sky, tides, quakes,
// holidays, exchange rates, air, places near you, and the watch's own battery and steps. A card
// is private unless its kind is listed public here, so a new kind of card starts private.
//
// With your own key (BYOK) none of this applies: that AI is your own account, and it sees what it
// always has. index.js, talk.js and knowledge.js ask agent.hosted() and come here when it's true.
//
// Labels: a private thing the hub may need to point at (a candidate card, a saved place) gets a
// token ("p3" for a card, "P2" for a place). The hub answers in tokens; fromHub puts the real
// names back on the phone. What goes back to it later is its own words, as it wrote them.
var cats = require('./categories');
var composer = require('./composer');

// Kinds of card made from public data (compose.js rates).
var PUBLIC_RATES = { weather: 1, walkSteps: 1, skiSnow: 1, lift: 1, venue: 1 };
// Signals (signals.js) from public data, and the watch's own battery and steps. Not here, so
// private: parked (your car), birthday, trip and bedtime (from your calendar).
var PUBLIC_SIGNALS = { alert: 1, quake: 1, rainSoon: 1, air: 1, tide: 1, fx: 1, abroad: 1, holiday: 1, aurora: 1, meteors: 1,
                       eclipse: 1, moon: 1, golden: 1, daylight: 1, clocks: 1, frost: 1, wind: 1, snow: 1, uv: 1, battery: 1,
                       steps: 1, nearby: 1, pollen: 1 };

function isPublic(c) {
  if (!c || c.priv) return false;
  var r = String(c.rate || '');
  if (PUBLIC_RATES[r]) return true;
  var m = /^sig\.(.+)$/.exec(r);
  return !!(m && PUBLIC_SIGNALS[m[1]]);
}
// Marks the private cards where they are built (compose.js). Only ever adds the mark.
function mark(cards) {
  (cards || []).forEach(function (c) { if (c && !isPublic(c)) c.priv = true; });
  return cards;
}
// A card made from several (compose.mergeRelated, a timeline): private if any of them was.
function anyPrivate(list) { return (list || []).some(function (c) { return c && c.priv; }); }

function pad(n) { return (n < 10 ? '0' : '') + n; }
function hhmm(ms) { var d = new Date(ms); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
// When, as a label may say it: "15:00", "tomorrow 09:30", "Fri 18:00".
function whenText(ms, now) {
  if (!ms) return '';
  var a = new Date(ms), b = new Date(now || Date.now());
  var days = Math.round((new Date(a.getFullYear(), a.getMonth(), a.getDate()) - new Date(b.getFullYear(), b.getMonth(), b.getDate())) / 86400000);
  return (days === 0 ? '' : days === 1 ? 'tomorrow ' : days === -1 ? 'yesterday ' : DAYS[a.getDay()] + ' ') + hhmm(ms);
}
// The lengths a card's own words come in (knowledge items' `lines`), for a label.
function lengths(c) {
  var L = [16, 30, 60, 120], out = [];
  (Array.isArray(c.lines) ? c.lines : []).forEach(function (l, i) { if (typeof l === 'string' && l && L[i]) out.push(L[i]); });
  return out;
}

var TOKEN_CARD = /\bp\d{1,3}\b/i, TOKEN_ALL = /\b[pP]\d{1,3}\b/;

// ---- the composer (composer.js prompt, index.js maybePlan) ---------------------------------------
// The input with private cards as labels, and without what's known about the wearer: no notes, no
// place names, no past cards' words. Returns { input, labels }.
function screenInput(input) {
  var labels = { refs: {}, privRefs: {}, names: {} }, n = 0, byTitle = {};
  var cands = (input.cands || []).map(function (c) {
    var real = composer.ref(c);
    var t = [c.title, c.origTitle, c.name].filter(Boolean);
    if (isPublic(c)) { t.forEach(function (x) { byTitle[x] = { title: x }; }); return c; }
    var tok = 'p' + (++n);
    labels.refs[tok] = real;
    labels.privRefs[real] = true;
    t.forEach(function (x) { byTitle[x] = { title: 'private card ' + tok }; });
    return { key: tok, kind: c.kind, prio: c.prio, tier: c.tier, priv: true,
             hubLabel: { cat: cats.ofCard(c) || 'other', when: whenText(c.when || c.at, input.now), lengths: lengths(c) } };
  });
  // Titles from earlier screens: a public card's as it is, a private one's as its label, anything
  // else (no longer on offer: can't be told apart) left out.
  function title(t) { var x = byTitle[t]; return x ? x.title : null; }
  var s = input.situation || {};
  var out = Object.assign({}, input, {
    cands: cands, hub: true,
    situation: { ctx: s.ctx, moving: s.moving, weather: s.weather },
    about: [], likedCards: [], dislikedCards: [],
    previous: (input.previous || []).map(function (p) { var t = title(p.title); return t ? { title: t, size: p.size } : null; }).filter(Boolean),
    read: (input.read || []).map(title).filter(Boolean),
    dismissed: input.dismissed ? title(input.dismissed) : null
  });
  return { input: out, labels: labels };
}

// The plan back from the hub: tokens become the cards' own refs; a private card keeps its own words
// (the hub never saw them), and a card of the hub's own that names a private one is dropped.
function screenAnswer(json, labels) {
  if (!json || !Array.isArray(json.cards)) return json;
  var own = function (o) { return [o.title, o.line, o.body, o.value, o.label, o.about].some(function (v) { return TOKEN_CARD.test(String(v || '')); }); };
  var cards = json.cards.map(function (x) {
    if (!x || typeof x !== 'object') return null;
    if (x.own) return own(x.own) ? null : x;
    var r = String(x.ref || ''), real = labels.refs[r] || r;
    if (labels.refs[r] || labels.privRefs[real]) return { ref: real, score: x.score };
    return x;
  }).filter(Boolean);
  return Object.assign({}, json, { cards: cards, situation: TOKEN_CARD.test(String(json.situation || '')) ? '' : json.situation });
}

// ---- the shake menu and the settings chat (talk.js) ----------------------------------------------
// The screen with private cards as labels, saved places as tokens, the calendar as times only, and
// nothing of what's known about the wearer (talk.describe leaves those out for sc.hub). Home and
// Work stay as words: they say nothing about where. Returns { sc, labels }.
function talkScreen(sc, now) {
  var labels = { names: {}, refs: {}, privRefs: {} }, n = 0, byName = {};
  function token(name) {
    if (!name) return name;
    if (name === 'Home' || name === 'Work') return name;
    if (byName[name]) return byName[name];
    var t = 'P' + (++n);
    labels.names[t] = name;
    byName[name] = t;
    return t;
  }
  var out = {
    hub: true, time: sc.time, ctx: sc.ctx, hour: sc.hour, weekday: sc.weekday, driving: sc.driving,
    dest: sc.dest ? { name: token(sc.dest.name), guess: sc.dest.guess, why: 'the face\'s guess' } : null,
    cards: (sc.cards || []).map(function (c) {
      if (isPublic(c)) return c;
      return { n: c.n, id: c.id, rate: c.rate, title: 'a private ' + (c.cat || cats.ofCard(c) || 'other') + ' card', body: '', prio: c.prio, pin: c.pin };
    }),
    places: (sc.places || []).map(function (p) {
      return { name: token(p.name), km: p.km, ahead: p.ahead, visits: p.visits, nearNow: p.nearNow };
    }),
    next: sc.nextAt ? 'an event at ' + whenText(sc.nextAt, now) : '',
    event: sc.event ? { title: 'your calendar event', location: 'its place', when: sc.event.when } : null,
    today: (sc.todayAt || []).map(function (e) { return 'an event ' + whenText(e.start, now) + '-' + hhmm(e.end); }),
    hidden: []
  };
  return { sc: out, labels: labels };
}

// Tokens in the hub's answer (a question, a "go", a fact to remember, a reply) become the real
// names again, here on the phone. Works through objects and arrays.
function restore(v, labels) {
  if (typeof v === 'string') return v.replace(/\b[pP]\d{1,3}\b/g, function (t) { return labels.names[t] || t; });
  if (Array.isArray(v)) return v.map(function (x) { return restore(x, labels); });
  if (v && typeof v === 'object') {
    var o = {};
    Object.keys(v).forEach(function (k) { o[k] = restore(v[k], labels); });
    return o;
  }
  return v;
}
// ---- the one rule ---------------------------------------------------------------------------------
// forHub(what, x): what of x may go to Watch Hub.
//   'screen': x is the composer's input → { input, labels }
//   'fit':    x is fit.needs' requests → only those for public cards (private ones are worded on the
//             phone from their own lines: fit.fromLines)
//   'talk':   x is talk's screen → { sc, labels }
// fromHub(what, answer, labels): the answer made ready for the phone.
function forHub(what, x, now) {
  if (what === 'screen') return screenInput(x);
  if (what === 'fit') return (x || []).filter(function (q) { return q && q.card && !q.card.priv; });
  if (what === 'talk') return talkScreen(x || {}, now);
  throw new Error('privacy: nothing goes to the hub as ' + what);
}
function fromHub(what, answer, labels) {
  if (what === 'screen') return screenAnswer(answer, labels);
  return restore(answer, labels);
}
// A text with a token the phone couldn't put back (the hub made one up): not worth showing.
function hasToken(t) { return TOKEN_ALL.test(String(t || '')); }

module.exports = { isPublic: isPublic, mark: mark, anyPrivate: anyPrivate, forHub: forHub, fromHub: fromHub, restore: restore,
                   hasToken: hasToken, whenText: whenText, PUBLIC_RATES: PUBLIC_RATES, PUBLIC_SIGNALS: PUBLIC_SIGNALS };
