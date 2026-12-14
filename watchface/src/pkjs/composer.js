// The composer: your AI decides what the screen shows right now. Pure; runs in Node tests.
//
// The face's own sources make candidate cards (compose.build: calendar, trip, weather, signals,
// your assistant's knowledge items, ideas from check-ins). The composer sees them all, with the
// situation, what it knows about you and your feedback, and answers with a plan: which cards, in
// what order, at what size, sometimes in better words, and a card or two of its own. Nothing is
// fixed: two cards, five, or one across the whole screen, as the moment calls for.
//
// The plan names cards by what they're about, not by their numbers, so it stays good while their
// live values (countdowns, traffic, temperature) change every minute: each render applies the
// plan to fresh candidates and the packer (pack.js) lays them out. A plan is made again when the
// set of things to show changes, when you dismiss a card (keeping the spirit of the rest), when
// you ask for new cards, or when it gets old. Without an AI key, the rules' own ranking stands.
var P = require('./protocol');
var text = require('./text');
var SIZE = P.SIZE, KIND = P.KIND;

var SIZES = { T: SIZE.T, Q: SIZE.Q, S: SIZE.S, M: SIZE.M, L: SIZE.L, V3: SIZE.V3, V4: SIZE.V4, FULL: SIZE.FULL };
var SIZE_NAME = {};
Object.keys(SIZES).forEach(function (k) { SIZE_NAME[SIZES[k]] = k; });
var COLORS = ['blue', 'cerulean', 'picton', 'green', 'jaeger', 'purple', 'indigo', 'orange', 'red', 'folly', 'yellow', 'teal'];
var ICONS = ['spark', 'calendar', 'sun', 'cloud', 'rain', 'snow', 'run', 'walk', 'car', 'mountain', 'fork', 'briefcase', 'home',
             'pin', 'alert', 'lift', 'clock', 'wind', 'gift', 'money', 'flight', 'tide', 'moon'];
var ID_OWN = 80;   // the composer's own cards: 80..83
var MAX_CARDS = 5, MAX_OWN = 2;

var SYSTEM = [
  'You compose the screen of a round smartwatch face for its wearer, right now. You get the situation, what is known about',
  'them, their feedback, and candidate cards the watch can show (each with a ref). Decide what matters most at this moment',
  'and lay it out: pick the cards, order them (most useful first), and give each a size. You may reword a card marked',
  '"words: yours" to make it more useful, and add up to ' + MAX_OWN + ' cards of your own from the facts given (never invent facts).',
  'Situations are personal: work out what is going on from the facts (a ski day, a school run, a flight), not from a fixed list.',
  'The screen is small and round: a grid 2 columns wide and 4 rows tall, each cell about 95x46 pixels. What each size shows:',
  'S (2x1): a title and one line of about 22 characters. M (2x2): a title and about 3 lines of 21 characters. L (2x3): a',
  'title and about 6 lines. FULL: the whole screen, one card alone, only when one thing matters far more than anything else.',
  'Half-width sizes are tiny: Q (1x2) shows an icon, ONE big value of at most 7 characters ("4°", "8:40", "45m", "12k") and',
  'a 2-line label under it; T (1x1) shows only one value of at most 8 characters; V3 (1x3) and V4 (1x4) are columns 10',
  'characters wide (about 4 and 6 short lines). Use a half-width size only for a card that is a value with a label (give',
  'its "value"), or a few short words, and only when the card beside it also needs little room. Sentences go in S, M or L.',
  'A time, a countdown, a temperature or a count is a value: show it small (Q, or T beside another small card) with its',
  'label, using its short form ("10:50pm" Bedtime, "33°" Cloudy, "45m" Dentist), never as a sentence in a big card.',
  'An hour-by-hour forecast needs M (its hours with their times); in a single cell use its short form, never S.',
  'Fill the screen without leaving empty rows, but never by cramming: a card whose words do not fit its size is worse',
  'than one fewer card and a bigger neighbour. A few good cards beat many; never two cards showing the same value.',
  'Every card names what it is in its title (a card without one reads as blank). ' + text.NO_SEND_OFF,
  'Never show the same thing twice (an event and a note about it are one card: keep the better one). Leave out what does',
  'not matter now. Cards marked "live" keep their own words (they update every minute); you choose only whether, where and',
  'how big. Titles at most 24 characters, bodies at most 120, no emoji, no markdown.',
  'Reply with JSON only: {"situation":"<=24 chars, what is going on, e.g. Ski day at Crystal","color":"<one of ' + COLORS.join('|') + '>",',
  '"calm":false,"cards":[{"ref":"<a candidate ref>","size":"S|M|L|Q|T|V3|V4|FULL","title":"<optional, words: yours only>",',
  '"body":"<optional, words: yours only>","value":"<optional, at most 7 characters, for Q or T>"},{"own":{"title":"...","body":"...",',
  '"value":"<optional, for Q or T>","icon":"<one of ' + ICONS.join('|') + '>",',
  '"about":"<what it is about, e.g. event:dentist or package:rei>"},"size":"S"}]}. At most ' + MAX_CARDS + ' cards.',
  '"calm":true means nothing needs attention: then give one card and the face shows it small under a big clock.'
].join(' ');

function trim(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

// A card's stable name: what it's about, not its id (ids shift as lists change) or its words
// (countdowns change every minute).
function ref(c) {
  if (c.key) return c.key;
  var r = c.rate || '';
  if (/^(idea\.|tips|insight|order)/.test(r) || !r) return (r || 'card') + '|' + trim(c.title, 40).toLowerCase();
  return r;
}

// Words the composer may rewrite: ideas, insights, your assistant's items. Everything else is live.
function own(c) { return c.kind === KIND.TEXT && (/^(idea\.|tips|insight|know\.|order)/.test(c.rate || '')); }

// What makes a new plan worth asking for: the things on offer and the situation, not their values.
function signature(ctx, cands) {
  return ctx + '|' + cands.map(ref).sort().join(',');
}

function hhmm(ms) { var d = new Date(ms); return (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes(); }

// input: { now, situation: {ctx, place, moving, weather}, cands, about: [text], likes: [text], dislikes: [text],
//          previous: [{ref,title,size}], dismissed: title|null, fresh: bool }
function prompt(input) {
  var L = [];
  var s = input.situation || {};
  L.push('Now: ' + new Date(input.now).toDateString() + ' ' + hhmm(input.now) + '.');
  L.push('Situation the phone senses: ' + [s.ctx && 'mode ' + s.ctx, s.place && 'at ' + s.place, s.moving && s.moving,
                                           s.weather && 'weather ' + s.weather].filter(Boolean).join(', ') + '.');
  if (input.about && input.about.length) L.push('About the wearer: ' + input.about.join('; ') + '.');
  if (input.likes && input.likes.length) L.push('They want more of: ' + input.likes.join(', ') + '.');
  if (input.dislikes && input.dislikes.length) L.push('They want less of: ' + input.dislikes.join(', ') + '.');
  L.push('Candidate cards:');
  input.cands.forEach(function (c) {
    var words = [c.title, c.body, String(c.items || '').replace(/\t/g, ' ').replace(/\n/g, '; ')].filter(Boolean).join(' / ');
    L.push('- ref ' + JSON.stringify(ref(c)) + ': ' + trim(words, 200) + ' (usefulness ' + Math.round(c.prio * 10) / 10 + '/10, ' +
           (own(c) ? 'words: yours' : 'live') + (c.kind === KIND.MAP ? ', a map: needs M or L' : '') +
           (c.glance ? ', short form for Q/T: "' + c.glance.value + '" ' + c.glance.label : '') + ')');
  });
  if (input.previous && input.previous.length)
    L.push('The screen until now: ' + input.previous.map(function (p) { return p.title + ' (' + p.size + ')'; }).join(', ') + '.');
  if (input.dismissed)
    L.push('They just dismissed "' + input.dismissed + '": done with it for now. Lay out what is left in the spirit of the screen ' +
           'until now: grow, shrink or drop cards, show fewer, or one alone, whatever reads best now.');
  if (input.fresh) L.push('They asked for different cards: prefer good cards that were not on the screen until now.');
  return L.join('\n');
}

function short(v) { v = String(v == null ? '' : v).trim(); return v && v.length <= 8 ? v : ''; }

function sizeOf(v) { var z = SIZES[String(v || '').toUpperCase()]; return z == null ? null : z; }

// The model's answer, checked against the candidates. Returns null if there's nothing usable.
function clean(o, cands, now) {
  if (!o || !Array.isArray(o.cards)) return null;
  var refs = {};
  cands.forEach(function (c) { refs[ref(c)] = c; });
  var cards = [], seen = {}, owns = 0;
  o.cards.forEach(function (x) {
    if (!x || cards.length >= MAX_CARDS) return;
    if (x.own && String(x.own.title || '').trim() && owns < MAX_OWN && !text.sendsOff(x.own.title, x.own.body)) {
      owns++;
      cards.push({ own: { title: trim(x.own.title, 31), body: trim(x.own.body, 127), value: short(x.own.value || x.value),
                          icon: ICONS.indexOf(String(x.own.icon || '').toLowerCase()) >= 0 ? String(x.own.icon).toLowerCase() : 'spark',
                          about: trim(x.own.about, 60) }, size: sizeOf(x.size) });
      return;
    }
    var r = String(x.ref || '');
    if (!refs[r] || seen[r]) return;
    seen[r] = true;
    var p = { ref: r, size: sizeOf(x.size) };
    if (short(x.value)) p.value = short(x.value);
    if (own(refs[r]) && !text.sendsOff(x.title, x.body)) {
      if (trim(x.title, 31)) p.title = trim(x.title, 31);
      if (trim(x.body, 127)) p.body = trim(x.body, 127);
    }
    cards.push(p);
  });
  if (!cards.length) return null;
  // One full-screen card is alone on the screen.
  var full = cards.filter(function (p) { return p.size === SIZE.FULL; })[0];
  if (full) cards = [full];
  return { at: now, situation: trim(o.situation, 24), color: COLORS.indexOf(String(o.color || '')) >= 0 ? o.color : null,
           calm: o.calm === true && cards.length === 1, cards: cards, offered: Object.keys(refs) };
}

// The plan applied to this minute's candidates: its cards in its order and sizes, with fresh
// values. A card that has turned urgent since the plan was made (a meeting about to start) joins
// until the next plan; one that's gone is simply skipped.
function apply(plan, cands, card) {
  if (!plan) return cands;
  var byRef = {};
  cands.forEach(function (c) { byRef[ref(c)] = c; });
  var out = [], ownIx = 0;
  plan.cards.forEach(function (p, i) {
    var c;
    var rank = 10 - i * 0.6;
    if (p.own) {
      var o = p.own;
      c = card({ id: ID_OWN + ownIx++, size: p.size != null && p.size !== SIZE.FULL ? p.size : SIZE.M,
                 icon: P.ICON[o.icon.toUpperCase()] || P.ICON.SPARK, color: P.COLOR.purple, title: o.title, body: o.body, prio: rank });
      c.rate = 'composer';
      if (o.about) { c.key = 'own:' + o.about; c.name = o.title; }
      if (o.value) c.glance = { value: o.value, label: o.title };
      if (p.size === SIZE.FULL) c.size = SIZE.FULL;
    } else {
      if (!byRef[p.ref]) return;
      c = Object.assign({}, byRef[p.ref]);
      c.prio = Math.max(c.prio >= 9 ? c.prio : 0, rank);
      if (p.title) c.title = p.title;
      if (p.body) c.body = p.body;
      if (p.value) c.glance = { value: p.value, label: (c.glance && c.glance.label) || c.name || c.title };
    }
    if (p.size === SIZE.FULL) c.size = SIZE.FULL;
    else if (p.size != null) c.asked = p.size;
    c.planned = true;
    out.push(c);
  });
  var offered = {};
  (plan.offered || []).forEach(function (r) { offered[r] = true; });
  cands.forEach(function (c) {
    if (!offered[ref(c)] && c.prio >= 9 && !out.some(function (x) { return ref(x) === ref(c); })) out.push(c);
  });
  return out.length ? out : cands;
}

// The plan's colour for the rail, if it chose one.
function railColor(plan) { return plan && plan.color ? P.COLOR[plan.color] : null; }

module.exports = { SYSTEM: SYSTEM, prompt: prompt, clean: clean, apply: apply, ref: ref, own: own, signature: signature,
                   railColor: railColor, SIZE_NAME: SIZE_NAME, ID_OWN: ID_OWN };
