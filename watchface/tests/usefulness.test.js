// Usefulness scores, one card of each type, the calm main screen and the hourly weather card.
const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/pkjs/compose');
const P = require('../src/pkjs/protocol');
const feed = require('../src/pkjs/feed');
const W = require('../src/pkjs/weather');

const at = (h, m) => new Date(2026, 11, 10, h, m || 0).getTime();

function wx(now, sky, extra) {
  const hours = sky.map((x, i) => ({ t: Math.floor(now / 3600000) * 3600000 + (i + 1) * 3600000, temp: 40 + i, wx: x, moon: -1,
                                     pop: x >= P.WX.LIGHT_RAIN && x <= P.WX.RAIN_SNOW ? 80 : 5 }));
  return Object.assign({ temp: 41, feels: 38, text: 'Partly cloudy', icon: P.ICON.PARTLY, wx: P.WX.PARTLY, moon: -1,
                         high: 46, low: 33, imperial: true, hours }, extra);
}
const DRY = [0, 0, 1, 1, 2, 2, 1, 0];
const WET = [1, 2, 3, 4, 3, 2, 1, 0];

test('the agent scores its picks; news never above 3; types are kept', () => {
  const cards = feed.clean({ cards: [
    { title: 'Shelf', body: 'Sand before staining.', icon: 'home', type: 'project', useful: 6 },
    { title: 'Markets', body: 'Stocks flat.', type: 'news', useful: 9 },
    { title: 'Odd', body: 'No type or score.' }
  ] }, at(15));
  assert.deepEqual(cards.map(c => [c.type, c.useful]), [['project', 6], ['news', 3], ['other', 4]]);
  assert.match(feed.SYSTEM, /"useful"/);
});

test('pick: the most useful first, never two of a type', () => {
  const cards = [
    { title: 'News A', body: 'a', type: 'news', useful: 3 },
    { title: 'Recipe', body: 'b', type: 'recipe', useful: 7 },
    { title: 'News B', body: 'c', type: 'news', useful: 3 },
    { title: 'Game', body: 'd', type: 'play', useful: 5 }
  ];
  const two = feed.pick({ cards }, at(18), 2);
  assert.deepEqual(two.map(c => c.title), ['Recipe', 'Game']);
  const three = feed.pick({ cards }, at(18), 3);
  assert.equal(three.filter(c => c.type === 'news').length, 1, 'one news card at most');
});

test('at home with only filler: the calm screen, one card near the bottom', () => {
  const now = at(15);
  const l = C.compose({ ctx: P.CTX.HOME, now, events: [], idleCards: 'none', weather: wx(now, DRY), twelveHour: true,
                        feed: [{ title: 'Shelf', body: 'Sand the walnut shelf before staining.', type: 'project', useful: 5 },
                               { title: 'Markets', body: 'Stocks flat.', type: 'news', useful: 2 }] });
  assert.equal(l.calm, true);
  assert.equal(l.cards.length, 1);
  const c = l.cards[0];
  assert.equal(c.id, C.ID.WEATHER, 'the sky beats a middling pick');
  // As little room as it needs to show whole (the round face's bottom row is short: a sentence
  // that would glide by there gets two rows), at the bottom, under the clock.
  assert.ok(c.size === P.SIZE.S || c.size === P.SIZE.M, 'size ' + c.size);
  assert.equal(c.row + (c.size === P.SIZE.S ? 1 : 2), 4, 'at the bottom, under the clock');
  const shown = require('../src/pkjs/measure').card(c, c.size, c.col, c.row, 'gabbro');
  assert.deepEqual(shown.lost, []);
});

test('the calm screen shows the hourly weather when it is the most useful thing', () => {
  const now = at(15);
  const l = C.compose({ ctx: P.CTX.IDLE, now, events: [], idleCards: 'none', weather: wx(now, DRY), twelveHour: true,
                        feed: [{ title: 'Markets', body: 'Stocks flat.', type: 'news', useful: 2 }] });
  assert.equal(l.calm, true);
  assert.equal(l.cards[0].id, C.ID.WEATHER);
  assert.equal(l.cards[0].kind, P.KIND.HOURLY);
  assert.equal(l.cards[0].size, P.SIZE.M);
  assert.equal(l.cards[0].row, 2);
});

test('something useful: the usual grid, weather next to it, never two of a type', () => {
  const now = at(18);
  const l = C.compose({ ctx: P.CTX.HOME, now, events: [], idleCards: 'none', weather: wx(now, DRY), twelveHour: true,
                        feed: [{ title: 'Dinner', body: 'Miso salmon, 25 min.', type: 'recipe', useful: 8 },
                               { title: 'Soup', body: 'Leek and potato.', type: 'recipe', useful: 6 }] });
  assert.equal(l.calm, false);
  const ids = l.cards.map(c => c.id);
  assert.ok(ids.includes(C.ID.FEED) && !ids.includes(C.ID.FEED + 1), 'one recipe');
  assert.ok(ids.includes(C.ID.WEATHER), 'the weather joins the picks');
});

test('weather: rain on its way makes it worth showing on its own, and says when', () => {
  const now = at(13);
  const dry = C.weatherCard(wx(now, DRY), P.SIZE.S, now, true);
  const wet = C.weatherCard(wx(now, WET), P.SIZE.S, now, true);
  assert.equal(dry.prio, 5.5);
  assert.ok(wet.prio >= 7);
  assert.equal(wet.body, 'Rain from 4pm');
  const l = C.compose({ ctx: P.CTX.IDLE, now, events: [], idleCards: 'none', weather: wx(now, WET) });
  // Alone, it shows the hours under a big clock rather than stretching over the screen.
  assert.equal(l.calm, true);
  assert.deepEqual(l.cards.map(c => c.id), [C.ID.WEATHER]);
  assert.equal(l.cards[0].size, P.SIZE.M);
  assert.ok(C.weatherCard(wx(at(7), DRY), P.SIZE.S, at(7), true).prio > dry.prio, 'more useful while getting dressed');
});

test('hourly items: now, then each hour with its condition and the moon at night', () => {
  const now = at(16, 50);
  const w = wx(now, DRY, { moon: 200 });
  w.hours[1].moon = 210;   // 5pm is too close to now to get its own column
  const c = C.weatherCard(w, P.SIZE.M, now, true);
  const lines = c.items.split('\n');
  assert.equal(lines[0], 'Now\t41 1 200');
  assert.equal(lines[1], '6p\t41 0 210');
  assert.equal(lines.length, 8);
  assert.equal(C.weatherCard(w, P.SIZE.T, now, true).kind, P.KIND.TEXT, 'one cell: just the temperature');
});

test('Open-Meteo codes become the Weather app conditions; the moon has its phase', () => {
  assert.equal(W.wxType(0), P.WX.SUN);
  assert.equal(W.wxType(2), P.WX.PARTLY);
  assert.equal(W.wxType(61), P.WX.LIGHT_RAIN);
  assert.equal(W.wxType(65), P.WX.HEAVY_RAIN);
  assert.equal(W.wxType(95), P.WX.HEAVY_RAIN);
  assert.equal(W.wxType(75), P.WX.HEAVY_SNOW);
  assert.equal(W.wxType(67), P.WX.RAIN_SNOW);
  assert.equal(W.wxType(45), P.WX.GENERIC);
  const e = ms => W.moonElongation(ms);
  const near = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b)) < 4;
  assert.ok(near(e(Date.UTC(2024, 0, 11, 11, 57)), 0), 'new moon, 11 Jan 2024');
  assert.ok(near(e(Date.UTC(2024, 0, 25, 17, 54)), 180), 'full moon, 25 Jan 2024');
  assert.ok(near(e(Date.UTC(2024, 0, 18, 3, 53)), 90), 'first quarter, 18 Jan 2024');
});

test('a wind advisory, the gust warning and frost are one weather story: one bigger, more useful card', () => {
  const d = { ctx: P.CTX.DESK, now: at(13), events: [], workEnd: 17, signals: [
    { key: 'alert', title: 'Wind Advisory', body: 'Until 6pm Thu', type: 'alert', score: 7 },
    { key: 'wind', title: 'Gusts to 45 mph', body: 'Strongest around 3pm', type: 'wind', score: 6 },
    { key: 'frost', title: 'Frost tonight', body: 'Down to 28°', type: 'cold', score: 5 }] };
  const cards = C.build(d).filter(c => /^sig\./.test(c.rate));
  assert.equal(cards.length, 1);
  const wind = cards.find(c => c.rate === 'sig.alert');
  assert.equal(wind.title, 'Wind Advisory');
  assert.equal(wind.body, 'Until 6pm Thu. Gusts to 45 mph: Strongest around 3pm. Frost tonight: Down to 28°');
  assert.equal(wind.prio, 7.5);
  assert.deepEqual(wind.also, ['sig.wind', 'sig.frost']);
});

test('generic advice is filler, and the desk leaves filler ideas out', () => {
  const cards = feed.clean({ cards: [
    { title: 'Get some air', body: 'Take a short walk around the block before your 2pm.', type: 'health', useful: 6 },
    { title: 'Lunch', body: 'Time for lunch: grab something nearby.', type: 'outing', useful: 5 },
    { title: 'PR review', body: 'Your pull request on the parser has two new comments.', type: 'project', useful: 6 }
  ] }, at(12));
  assert.deepEqual(cards.map(c => c.useful), [1, 1, 6]);
  const desk = C.build({ ctx: P.CTX.DESK, now: at(12), events: [], workEnd: 17, feed: cards.slice(0, 2) });
  assert.ok(!desk.some(c => /^idea\./.test(c.rate)), 'no walk or lunch nudges at the desk');
  assert.match(feed.SYSTEM, /Generic advice/);
});

test('one card per weather story: fog in the sky, a fog advisory and a foggy idea are one weather card', () => {
  const now = at(9);
  const sky = C.card({ rate: 'weather', id: C.ID.WEATHER, kind: P.KIND.HOURLY, size: P.SIZE.M, icon: P.ICON.CLOUD, color: P.COLOR.cerulean,
                       title: '39° Fog', body: 'H 42° L 33°', items: 'Now\t39 1 -1\n10a\t40 1 -1\n11a\t41 1 -1', prio: 5.5 });
  sky.vz = { wx: { cond: 1, moon: -1 } };
  const idea = C.card({ rate: 'composer', id: 80, size: P.SIZE.M, icon: P.ICON.SPARK, color: P.COLOR.purple, title: 'Foggy morning', body: 'Leave 10 min early for pickup', prio: 7 });
  let out = C.mergeRelated([sky, idea]);
  assert.equal(out.length, 1);
  assert.equal(out[0].rate, 'weather');
  assert.equal(out[0].kind, P.KIND.HOURLY);   // keeps its hours and its picture
  assert.ok(out[0].vz && out[0].vz.wx);
  assert.match(out[0].body, /Leave 10 min early/);
  assert.ok(out[0].prio > 7);
  // An alert names the card.
  const alert = C.card({ rate: 'sig.alert', id: 50, size: P.SIZE.M, icon: P.ICON.ALERT || P.ICON.CLOUD, color: P.COLOR.red, title: 'Dense Fog Advisory', body: 'Until 11am', prio: 9 });
  out = C.mergeRelated([sky, alert, idea]);
  assert.equal(out.length, 1);
  assert.equal(out[0].title, '39° Dense Fog Advisory');
  assert.match(out[0].body, /^Until 11am/);
  // An idea that only mentions the weather in passing is its own story.
  const gym = C.card({ rate: 'composer', id: 81, size: P.SIZE.M, icon: P.ICON.SPARK, color: P.COLOR.purple, title: 'Climbing gym open late', body: 'Indoor option if the fog stays', prio: 6 });
  assert.equal(C.mergeRelated([sky, gym]).length, 2);
  // Gusts on a clear day are still the weather: one card, the weather's, saying both.
  const clear = Object.assign({}, sky, { title: '45° Clear' });
  const gusts = C.card({ rate: 'sig.wind', id: 56, size: P.SIZE.S, icon: P.ICON.CLOUD, color: P.COLOR.cerulean, title: 'Gusts to 42 mph', body: 'Strongest around 5am', prio: 8 });
  out = C.mergeRelated([clear, gusts]);
  assert.equal(out.length, 1);
  assert.equal(out[0].rate, 'weather');
  assert.match(out[0].body, /^Gusts to 42 mph: Strongest around 5am/);
  void now;
});

test('a block that fills the day is background; the next real event leads; a lone card is calm', () => {
  const now = at(13, 3), h = 3600000;
  const work = { title: 'Work', start: at(9), end: at(17) };
  const pickup = { title: 'Zoe Pickup - Roosevelt Elementary', location: 'Roosevelt Elementary, Spokane', start: at(17, 15), end: at(17, 45) };
  const walk = C.build({ ctx: P.CTX.WALK, now, events: [work, pickup], twelveHour: true, ratings: {} });
  const next = walk.find(c => c.rate === 'next');
  assert.match(next.title, /^Next/);
  assert.equal(next.body, 'Zoe Pickup - Roosevelt Elementary');   // its place not said twice
  // Only the block: it's there, but it doesn't matter much.
  const only = C.build({ ctx: P.CTX.WALK, now, events: [work], twelveHour: true, ratings: {} }).find(c => c.rate === 'next');
  assert.ok(only.prio <= 3);
  // A plan of one card shows it at its own size under a big clock.
  const CM = require('../src/pkjs/composer');
  const plan = { cards: [{ ref: CM.ref(only) }], offered: [CM.ref(only)], calm: false };
  const r = C.arrange({ ctx: P.CTX.WALK, now, plan, platform: 'gabbro' }, [only]);
  assert.equal(r.calm, true);
  assert.equal(r.cards.length, 1);
  assert.notEqual(r.cards[0].size, P.SIZE.L);
  void h;
});

test('timed cards are rows on the timeline when it is there; rows earn their room; a full screen must beat the rest', () => {
  const now = at(15), h = 3600000;
  const golden = { key: 'golden', title: 'Golden hour 4:05pm', body: 'Sunset 4:20pm, clear skies', type: 'sky', score: 3, at: at(16, 5), row: 'Golden hour', vz: { sun: 0.3 } };
  const pickup = { title: 'Zoe Pickup', start: at(17, 15), end: at(17, 45) };
  const cards = C.build({ ctx: P.CTX.DESK, now, events: [pickup], signals: [golden], twelveHour: true, ratings: {} });
  assert.ok(!cards.some(c => c.rate === 'sig.golden'), 'golden hour is a row, not a card');
  const tl = cards.find(c => c.rate === 'next');
  assert.equal(tl.kind, P.KIND.LIST);
  assert.deepEqual(tl.items.split('\n').map(x => x.split('\t')), [['Golden hour', '4:05pm'], ['Zoe Pickup', '5:15pm']]);
  assert.match(tl.title, /^Today · next/);   // golden hour comes first: the header is the day
  assert.ok(tl.vz.timeline);
  // A shorter form leaves golden hour off and is worth less than the whole timeline.
  const pack = require('../src/pkjs/pack');
  const fs = pack.forms(tl, P.SIZE.M);
  assert.equal(fs.length, 2);
  assert.equal(fs[1].d.items.split('\n').length, 1);
  assert.ok(fs[1].info < 1);
  // Without a calendar there's no timeline to join: golden hour stays a card of its own.
  assert.ok(C.build({ ctx: P.CTX.DESK, now, events: [], signals: [golden], twelveHour: true, ratings: {} }).some(c => c.rate === 'sig.golden'));
  // An urgent one keeps its own card.
  const soon = Object.assign({}, golden, { score: 8 });
  assert.ok(C.build({ ctx: P.CTX.DESK, now, events: [pickup], signals: [soon], twelveHour: true, ratings: {} }).some(c => c.rate === 'sig.golden'));
  // A "full" card one point more useful than four others doesn't take all their room.
  const mk = (id, prio, title) => C.card({ id, size: P.SIZE.S, icon: 1, color: 1, title, body: 'A short line', prio });
  const big = Object.assign(mk(90, 8, 'The big one'), { size: P.SIZE.FULL, fallback: P.SIZE.L });
  const out = pack.pack([big, mk(91, 7, 'One'), mk(92, 7, 'Two'), mk(93, 7, 'Three'), mk(94, 7, 'Four')], { platform: 'gabbro' });
  assert.ok(out.length > 1);
  assert.ok(out.every(c => c.size !== P.SIZE.FULL));
  // But it does when the rest are trifles.
  const out2 = pack.pack([Object.assign(mk(95, 9, 'Leave now'), { size: P.SIZE.FULL }), mk(96, 1, 'Daylight')], { platform: 'gabbro' });
  assert.equal(out2.length, 1);
  void h;
});
