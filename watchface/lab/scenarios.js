// The layout lab's scenarios: many made-up moments of a day, each run through the face's real
// pipeline (compose.build, then a plan, then compose.arrange). Seeded, so a run can be repeated.
//
// A moment is one of the demo scenes at a random time, with a random calendar, random items from
// your assistant, random signals and weather. Half of them get a plan the way the AI composer
// would answer, in its forms (some good, some careless: forms over their room, values without a
// label, sentences where a value belongs), so the lab sees what the packer makes of each.
var P = require('../src/pkjs/protocol');
var demo = require('../src/pkjs/demo');
var C = require('../src/pkjs/compose');
var composer = require('../src/pkjs/composer');
var CTX = P.CTX;

function rng(seed) {
  var a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

var EVENTS = [
  ['Design review', 'Room 4B'], ['1:1 with Sam', ''], ['Dentist (Zoe)', 'Bright Smiles Dental, 410 Main St'], ['Standup', 'Zoom'],
  ['Quarterly planning with the leadership team', 'Conference room Rainier'], ['Pick up Ava', 'Roosevelt Elementary'],
  ['Flight UA 1423 to Denver', 'SEA'], ['Yoga', ''], ['Dinner with Priya and Marcus', 'Tavolata'], ['Parent-teacher conference', 'Room 12'],
  ['Haircut', ''], ['Call Mom', ''], ['Budget review: FY27 headcount', 'https://meet.google.com/abc-defg-hij']
];
var KNOW = [
  { about: 'package:rei', title: 'REI package today', detail: 'Arrives by 8pm', why: 'needs a signature', importance: 3 },
  { about: 'bill:pse', title: 'PSE bill due Friday', detail: '$142.18, autopay is off', importance: 4 },
  { about: 'person:mom', title: "Mom's birthday Sunday", detail: 'She mentioned wanting the new Louise Penny book', importance: 3 },
  { about: 'trip:denver', title: 'Denver trip Thursday', detail: 'Check-in opens 24h before: seat 14C is still unassigned', importance: 4 },
  { about: 'school:form', title: 'Zoe dentist form', detail: 'Fill in the new-patient form tonight', importance: 3 },
  { about: 'work:deadline', title: 'Design doc due tomorrow', detail: 'Sections 3 and 4 still empty; Dana reviews at 10am', importance: 4 },
  { about: 'reservation:tavolata', title: 'Tavolata 7:30pm', detail: 'Table for 4, under Bolger', importance: 3 },
  { about: 'ski:crystal', title: 'Crystal: 14" overnight', detail: 'Gondola opens 9am · chains required on 410 · lots full by 8:15', importance: 4 }
];
var SIGNALS = [
  { key: 'bedtime', title: 'Bed by 10:50pm', body: '8 h before Dentist (Zoe) at 7:50am', icon: P.ICON.MOON, type: 'sleep', score: 6,
    glance: { value: '10:50pm', label: 'Bedtime' } },
  { key: 'fx', title: '1 EUR = 1.09 USD', body: '20 EUR ≈ 21.7 USD', icon: P.ICON.MONEY, type: 'money', score: 6 },
  { key: 'tide', title: 'High tide 4:12pm', body: 'Low 10:31pm · water 61° · waves 3 ft', icon: P.ICON.TIDE, type: 'sea', score: 6 },
  { key: 'golden', title: 'Golden hour 4:40pm', body: 'Sunset 5:18pm, clear skies', icon: P.ICON.SUNSET, type: 'sky', score: 5 },
  { key: 'wind', title: 'Wind advisory', body: 'Gusts to 45 mph from 2pm to 9pm; secure the patio furniture', icon: P.ICON.WIND, type: 'wind', score: 7 },
  { key: 'aqi', title: 'Air quality 162', body: 'Unhealthy: wildfire smoke until tomorrow morning', icon: P.ICON.ALERT, type: 'health', score: 7,
    glance: { value: '162', label: 'Air quality' } }
];
var INSIGHTS = [
  { title: 'Focus block', body: 'Two clear hours before the review: good time for the budget doc', icon: 'clock' },
  { title: 'Leave early', body: 'Traffic on 520 is building; leave by 4:40 to make pickup', icon: 'car' },
  null, null
];
// What an AI composer writes for its own cards: good ones, and careless ones.
var OWN = [
  { title: 'Bedtime', value: '10:50pm', label: 'Bedtime', line: '8h before Zoe at 7:50am', body: 'Sleep by 10:50pm for 8 hours before the dentist at 7:50am', icon: 'moon', about: 'sleep:tonight' },
  { title: 'Snow tonight', value: '3-5"', label: 'Snow by 6am', line: '3 to 5 inches by 6am', body: '3 to 5 inches by 6am · roads icy until 9 · leave 20 min early', icon: 'snow', about: 'weather:snow' },
  { title: 'Leave by 4:40', value: '4:40', label: 'Leave for pickup', line: '520 is slow: 32 min to school', body: '520 is slow: 32 min to Roosevelt · pickup 5:15', icon: 'car', about: 'event:pick-up-ava' },
  { title: 'Steps', value: '6,840', label: 'of 10k today', line: '3,160 to go: a 30 min walk', icon: 'walk', about: 'health:steps' },
  // careless: a line too long, a value with no label, a sentence as a value
  { title: 'Remember the umbrella today because it will rain', line: 'Rain from 3pm until late evening, heaviest around six', body: 'Rain from 3pm until late evening, heaviest around six o\'clock when you leave work', icon: 'rain', about: 'weather:rain' },
  { title: 'Gym', value: '6pm', body: 'Leg day', icon: 'run', about: 'event:gym' },
  { title: 'Prep for review', value: 'Bring the deck', label: 'Review', body: 'Bring the printed deck and the Q3 numbers', icon: 'briefcase', about: 'event:design-review' }
];
var WORDS = [   // the AI's rewording of a card it may reword
  function (c) { return { title: c.title, line: String(c.body || '').split(/[·.,:]/)[0].trim().slice(0, 30) }; },
  function (c) { return { title: String(c.title || '').slice(0, 20), body: c.body }; },
  function (c) { return {}; }
];

function pick(r, a) { return a[Math.floor(r() * a.length)]; }
function some(r, a, lo, hi) {
  var n = lo + Math.floor(r() * (hi - lo + 1)), pool = a.slice(), out = [];
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(r() * pool.length), 1)[0]);
  return out;
}

var SCENES = [];
for (var i = 0; i < demo.count; i++) SCENES.push(i);

// One moment: { name, data, plan }.
function moment(seed) {
  var r = rng(seed);
  var day = new Date(2026, 11, 14, 0, 0).getTime();
  var now = day + Math.floor((7 + r() * 15) * 60) * 60000;
  var i = pick(r, SCENES), sc = demo.scene(i, now);
  var d = sc.data;
  if (d.ctx === CTX.DRIVE) d.ctx = CTX.DESK;   // driving draws its own screen
  d.twelveHour = r() < 0.7;
  d.events = some(r, EVENTS, 0, 4).map(function (e) {
    var start = now + Math.round((r() * 10 - 0.5) * 60) * 60000;
    return { id: e[0], title: e[0], location: e[1], start: start, end: start + (30 + Math.floor(r() * 4) * 30) * 60000 };
  }).sort(function (a, b) { return a.start - b.start; });
  d.knowledge = some(r, KNOW, 0, 3).map(function (k) { return Object.assign({ until: now + 12 * 3600000 }, k); });
  // Timed ones get their time today (a row on the timeline when it's there).
  var at = { bedtime: [22, 50, 'Bed'], tide: [16, 12, 'High tide'], golden: [16, 40, 'Golden hour'] };
  d.signals = some(r, SIGNALS, 0, 3).map(function (x) {
    var t = at[x.key];
    return t ? Object.assign({}, x, { at: day + (t[0] * 60 + t[1]) * 60000, row: t[2] }) : x;
  });
  d.knowledge = d.knowledge.map(function (k) { return k.about === 'reservation:tavolata' ? Object.assign({ time: day + (19 * 60 + 30) * 60000 }, k) : k; });
  d.insight = pick(r, INSIGHTS);
  if (d.weather) d.weather = Object.assign({}, d.weather, { temp: Math.round(10 + r() * 70) });
  var cands = C.build(d);
  var plan = null;
  if (cands.length && r() < 0.6) {
    var picked = some(r, cands, 1, Math.min(5, cands.length));
    var cards = picked.map(function (c) {
      var x = { ref: composer.ref(c) };
      if (composer.own(c)) Object.assign(x, pick(r, WORDS)(c));
      return x;
    });
    some(r, OWN, 0, 2).forEach(function (o) { cards.splice(Math.floor(r() * (cards.length + 1)), 0, { own: o }); });
    if (r() < 0.5) cards[Math.floor(r() * cards.length)].hero = true;
    plan = composer.clean({ situation: 'Lab', cards: cards }, cands, now);
  }
  return { name: sc.name + ' #' + seed, data: d, cands: cands, plan: plan };
}

// The moment laid out: compose.arrange's layout, and the cards it left off.
function layout(m, platform) {
  var d = Object.assign({}, m.data, { plan: m.plan, platform: platform, prev: null });
  var cands = m.cands.map(function (c) { return Object.assign({}, c); });
  var L = C.arrange(d, cands);
  var on = {};
  L.cards.forEach(function (c) { on[c.id] = true; });
  var wanted = m.plan ? composer.apply(m.plan, m.cands.map(function (c) { return Object.assign({}, c); }), C.card) : m.cands;
  var left = wanted.filter(function (c) { return !on[c.id] && c.size !== P.SIZE.FULL; });
  return { layout: L, left: left };
}

module.exports = { moment: moment, layout: layout, rng: rng };
