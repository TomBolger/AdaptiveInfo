// The few categories settings groups cards into. Every kind of card (ratings.js keys: "weather",
// "sig.tide", "know.package", "idea.<topic the AI named>") falls in exactly one, so a topic the AI
// names on the fly ("idea.salmon-teriyaki") lands in Food and drink, not in a menu of its own.
//
// Each category lists the layouts that make sense for what its cards say: a recipe is words, so
// it goes across the screen at one, two or three rows or the whole screen, never in a narrow
// column; the weather reads in a half-width column as well as across.
// Scores live in the same ratings as before: "cat.<id>" for the category, "cat.<id>@<cols>x<rows>"
// for one of its layouts (ratings.apply). Pure: runs in Node.

// Layouts, by how they sit on the screen. Codes are columns x rows of the 2x4 grid.
var ACROSS = ['2x1', '2x2', '2x3', '2x4'];
var HALF = ['1x1', '1x2', '1x3', '1x4'];
var LAYOUT_NAMES = {
  '2x1': 'One row', '2x2': 'Two rows', '2x3': 'Three rows', '2x4': 'Whole screen',
  '1x1': 'One cell', '1x2': 'Two rows', '1x3': 'Three rows', '1x4': 'Full height'
};

var CATS = [
  { id: 'day', label: 'Your day', icon: '📅', color: '#ff2d55', blurb: 'Your calendar, free time, birthdays, bedtime',
    layouts: ['2x1', '2x2', '2x3', '1x1', '1x2', '1x3', '1x4'] },
  { id: 'weather', label: 'Weather and sky', icon: '☀', color: '#0a84ff', blurb: 'Forecast, rain, wind, air, tides, moon and stars',
    layouts: ['2x1', '2x2', '2x3', '1x2', '1x3', '1x4'] },
  { id: 'travel', label: 'Getting around', icon: '🚗', color: '#5e5ce6', blurb: 'Time to leave, flights, your car, where you parked, abroad',
    layouts: ['2x1', '2x2', '2x3'] },
  { id: 'mail', label: 'From your email', icon: '✉', color: '#af52de', blurb: 'Packages, bills, reservations, people, school and work',
    layouts: ['2x1', '2x2', '2x3'] },
  { id: 'places', label: 'Where you are', icon: '📍', color: '#ff9500', blurb: 'The place you\'re at, what to order, places nearby',
    layouts: ['2x1', '2x2', '2x3', '2x4'] },
  { id: 'food', label: 'Food and drink', icon: '🍴', color: '#ff6b35', blurb: 'Recipes and drinks',
    layouts: ['2x1', '2x2', '2x3', '2x4'] },
  { id: 'ideas', label: 'Ideas and interests', icon: '✦', color: '#ffcc00', blurb: 'Things to watch, read, play or learn; projects, news, tips',
    layouts: ['2x1', '2x2', '2x3', '2x4'] },
  { id: 'active', label: 'Activity and outdoors', icon: '🏃', color: '#34c759', blurb: 'Steps, walks, skiing and lifts',
    layouts: ['2x1', '2x2', '2x3', '1x2', '1x3'] }
];
var BY_ID = {};
CATS.forEach(function (c) { BY_ID[c.id] = c; });

var EXACT = {
  weather: 'weather', tripWeather: 'weather',
  next: 'day', agenda: 'day', free: 'day', insight: 'day',
  trip: 'travel', 'know.car': 'travel',
  venue: 'places', order: 'places',
  walkSteps: 'active', skiSnow: 'active', lift: 'active',
  tips: 'ideas', composer: 'ideas'
};
var SIG = {
  alert: 'weather', quake: 'weather', rainSoon: 'weather', air: 'weather', aqi: 'weather', tide: 'weather', aurora: 'weather',
  meteors: 'weather', eclipse: 'weather', moon: 'weather', golden: 'weather', daylight: 'weather', frost: 'weather',
  wind: 'weather', snow: 'weather', uv: 'weather', pollen: 'weather',
  holiday: 'day', birthday: 'day', bedtime: 'day', clocks: 'day', battery: 'day',
  trip: 'travel', parked: 'travel', fx: 'travel', abroad: 'travel',
  nearby: 'places', steps: 'active'
};
// Your assistant's items ("know.<what it's about>"): by the kind of thing.
var KNOW = [
  [/^(event|meeting|appointment|task|todo|deadline|reminder|birthday|work|school|class|kid|pickup)/, 'day'],
  [/^(trip|flight|travel|train|drive|car|hotel|commute|parking)/, 'travel'],
  [/^(ski|hike|run|workout|gym|fitness|health|sport)/, 'active'],
  [/^(place|venue|restaurant)/, 'places']
];
// The AI's own topics ("idea.<topic>"), by their words.
var FOOD = /recipe|cook|bak(e|ing)|food|meal|dinner|lunch|breakfast|brunch|dish|bowl|soup|salad|pasta|curry|taco|pizza|snack|dessert|drink|coffee|tea\b|wine|beer|cocktail|smoothie|grill|salmon|chicken|teriyaki/;
var PLACES = /maps|review|outing|nearby|location|area\b|neighbo|landmark|place|restaurant|cafe|bar\b|museum|park|shop|store|venue|visit|explore|local/;
var ACTIVE = /health|fitness|workout|run|walk|hike|ski|bike|cycl|swim|yoga|gym|sport|steps|outdoor/;
var DAY = /errand|chore|social|friend|family|birthday|plan|schedule/;

// The category a kind of card belongs to.
function of(rate) {
  var k = String(rate || '');
  if (/^cat\./.test(k)) return BY_ID[k.slice(4).split('@')[0]] ? k.slice(4).split('@')[0] : 'ideas';
  k = k.split('@')[0];
  if (EXACT[k]) return EXACT[k];
  if (/^sig\./.test(k)) return SIG[k.slice(4)] || 'weather';
  if (/^own:/.test(k)) return 'ideas';
  if (/^know\./.test(k)) {
    var w = k.slice(5);
    for (var i = 0; i < KNOW.length; i++) if (KNOW[i][0].test(w)) return KNOW[i][1];
    return 'mail';
  }
  if (/^idea\./.test(k)) {
    var t = k.slice(5);
    if (FOOD.test(t)) return 'food';
    if (PLACES.test(t)) return 'places';
    if (ACTIVE.test(t)) return 'active';
    if (DAY.test(t)) return 'day';
    return 'ideas';
  }
  return 'ideas';
}

// The category of a card on the screen: its kind's, or for one the composer wrote itself, what it
// is about ("event:dentist" is your day, "package:rei" your email, "idea:recipe-..." food).
function ofCard(c) {
  if (!c) return null;
  if (c.cat) return c.cat;
  var about = String(c.about || (/^own:/.test(c.key || '') ? c.key.slice(4) : '') || '');
  if (c.rate && c.rate !== 'composer') return of(c.rate);
  if (about) {
    var at = about.indexOf(':'), kind = at > 0 ? about.slice(0, at) : about, rest = at > 0 ? about.slice(at + 1) : '';
    return kind === 'idea' ? of('idea.' + rest) : kind === 'weather' || kind === 'sky' ? 'weather' : of('know.' + kind);
  }
  return 'ideas';
}

function key(id) { return 'cat.' + id; }
function get(id) { return BY_ID[id] || null; }
function label(id) { var c = BY_ID[id]; return c ? c.label : null; }
// Does this category offer that layout?
function offers(id, code) { var c = BY_ID[id]; return !!c && c.layouts.indexOf(code) >= 0; }

module.exports = { CATS: CATS, ACROSS: ACROSS, HALF: HALF, LAYOUT_NAMES: LAYOUT_NAMES, of: of, ofCard: ofCard, key: key, get: get, label: label, offers: offers };
