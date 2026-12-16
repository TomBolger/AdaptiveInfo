// Your score for each card type: shifts usefulness, +10 pins (3 at most), -10 blocks.
const test = require('node:test');
const assert = require('node:assert');
global.localStorage = { _d: {}, getItem(k) { return this._d[k] || null; }, setItem(k, v) { this._d[k] = String(v); } };
const C = require('../src/pkjs/compose');
const P = require('../src/pkjs/protocol');
const R = require('../src/pkjs/ratings');
const ideas = require('../src/pkjs/ideas');
const signals = require('../src/pkjs/signals');

const at = (h, m) => new Date(2026, 11, 10, h, m || 0).getTime();
const W = { temp: 41, text: 'Cloudy', icon: P.ICON.CLOUDY, wx: P.WX.CLOUDY, moon: -1, high: 46, low: 33 };
const idea = (type, useful, title) => ({ title: title || type, body: 'Something about ' + type + '.', icon: 'spark', type, useful });
const sig = (key, score) => ({ key, title: key, body: key + ' now', type: 'sky', score });

function base(extra) {
  return Object.assign({ ctx: P.CTX.IDLE, now: at(15), weather: W, events: [], idleCards: 'none', feed: [], signals: [] }, extra);
}
const rates = cards => cards.map(c => c.rate);

test('every type in the catalog has a label; card builders tag their cards', () => {
  assert.ok(R.CATALOG.length > 35);
  assert.ok(!R.CATALOG.some(c => /^idea\./.test(c.key)), "the agent names its own topics");
  assert.equal(new Set(R.CATALOG.map(c => c.key)).size, R.CATALOG.length);
  signals.KEYS.forEach(k => assert.ok(R.CATALOG.some(c => c.key === 'sig.' + k), k));
  const built = C.build(base({ feed: [idea('recipe', 5)], signals: [sig('moon', 3)], idleCards: 'weather' }));
  assert.deepEqual(rates(built).sort(), ['idea.recipe', 'sig.moon', 'weather']);
});

test('scores shift usefulness; -10 never shows', () => {
  const d = base({ feed: [idea('recipe', 5), idea('news', 3)], signals: [sig('moon', 4)] });
  const plain = C.build(d);
  const prio = (cards, k) => (cards.find(c => c.rate === k) || {}).prio;
  const shifted = C.build(Object.assign({}, d, { ratings: { 'idea.recipe': 3, 'sig.moon': -2, 'idea.news': -10 } }));
  assert.equal(prio(shifted, 'idea.recipe'), prio(plain, 'idea.recipe') + 3);
  assert.equal(prio(shifted, 'sig.moon'), 2);
  assert.equal(prio(shifted, 'idea.news'), undefined);
  assert.equal(C.build(Object.assign({}, d, { ratings: { 'idea.recipe': 9 } })).find(c => c.rate === 'idea.recipe').prio, 10, 'capped at 10');
});

test('+10 pins: shown even where the context would leave it out, first in line', () => {
  // Desk context never adds the weather, a run never adds signals below 8 or ideas.
  const desk = C.compose(base({ ctx: P.CTX.DESK, workEnd: 17, ratings: { weather: 10 } }));
  assert.ok(desk.cards.some(c => c.rate === 'weather' && c.pin));
  const run = C.compose(base({ ctx: P.CTX.RUN, run: { startedAt: at(14, 40), distM: 3000 }, signals: [sig('moon', 3)],
                               feedAll: [idea('recipe', 5)], ratings: { 'sig.moon': 10, 'idea.recipe': 10 } }));
  assert.deepEqual(rates(run.cards).filter(Boolean).sort(), ['idea.recipe', 'sig.moon']);
  assert.ok(run.cards.some(c => c.id === C.ID.RUN), 'the run itself stays');
  // Not while asleep.
  assert.equal(C.compose(base({ ctx: P.CTX.SLEEP, ratings: { weather: 10 } })).cards.length, 0);
});

test('more than 3 pinned: the 3 most useful stay pinned', () => {
  const d = base({ idleCards: 'weather', signals: [sig('moon', 2), sig('golden', 5), sig('meteors', 4), sig('aurora', 3)],
                   ratings: { 'sig.moon': 10, 'sig.golden': 10, 'sig.meteors': 10, 'sig.aurora': 10 } });
  const built = C.build(d);
  assert.deepEqual(built.filter(c => c.pin).map(c => c.rate).sort(), ['sig.aurora', 'sig.golden', 'sig.meteors']);
  assert.equal(built.find(c => c.rate === 'sig.moon').prio, 10);
});

test('calm screen: one pin keeps it calm and is the card shown; two pins do not', () => {
  const one = C.compose(base({ feed: [idea('recipe', 4)], signals: [sig('moon', 3)], ratings: { 'sig.moon': 10 } }));
  assert.equal(one.calm, true);
  assert.deepEqual(rates(one.cards), ['sig.moon']);
  const two = C.compose(base({ feed: [idea('recipe', 4)], signals: [sig('moon', 3)], ratings: { 'sig.moon': 10, 'idea.recipe': 10 } }));
  assert.equal(two.calm, false);
  // One card per category: the pinned moon takes Weather and sky's place from the weather card.
  assert.deepEqual(rates(two.cards).sort(), ['idea.recipe', 'sig.moon']);
});

test('ideas: blocked types are dropped, pinned types come first, and Gather is told', () => {
  const list = [idea('news', 3), idea('recipe', 8), idea('project', 5), idea('play', 6)];
  const ratings = { 'idea.recipe': -10, 'idea.project': 10 };
  assert.deepEqual(ideas.pick(list, at(15), 2, ratings).map(c => c.type), ['project', 'play']);
  assert.deepEqual(ideas.live(list, at(15), ratings).map(c => c.type), ['news', 'project', 'play']);
  const q = ideas.tasteLines({ 'idea.recipe': -10, 'idea.project': 10, 'idea.news': -4 }).join(' ');
  assert.match(q, /especially want: project/);
  assert.match(q, /Never suggest: recipe/);
  assert.match(q, /rarely want: news/);
});

test('settings list: most recently shown first, then the rest', () => {
  R.saw([{ rate: 'weather' }, { rate: 'sig.tide' }, { rate: '' }], at(9));
  R.saw([{ rate: 'sig.tide' }], at(10));
  const list = R.list();
  assert.deepEqual(list.slice(0, 2).map(x => x.key), ['sig.tide', 'weather']);
  assert.equal(list[0].seen, at(10));
  assert.equal(list.length, R.CATALOG.length);
  assert.equal(list[2].seen, 0);
});

test('the agent names its topics; they join the list with what you did about them', () => {
  const key = R.topic('Maps review', 'Google Maps reviews');
  assert.equal(key, 'idea.maps-review');
  assert.equal(R.labelOf(key), 'Google Maps reviews');
  R.saw([{ rate: key }], at(9));
  R.saw([{ rate: key }], at(9) + 5 * 60000);     // still the same showing
  R.saw([{ rate: key }], at(11));                // back two hours later
  R.feedback(key, 'dismissed');
  const t = R.list(null, { 'idea.legacy-thing': -3 });
  const row = t.find(x => x.key === key);
  assert.deepEqual(row.stats, { shown: 2, dismissed: 1, hidden: 0 });
  assert.equal(row.agent, true);
  assert.equal(t.find(x => x.key === 'idea.legacy-thing').label, 'Legacy thing');
  assert.equal(R.labelOf('idea.recipe'), 'Recipe ideas', 'old topics keep their names');
  assert.deepEqual(R.ideaTaste({ 'idea.maps-review': -10 }).never, ['maps-review']);
});

test('a topic you rated before it was ever shown counts 0, not a crash (it stopped every check-in)', () => {
  const got = R.agentTopics({ 'idea.never-shown-topic': -2 });
  const t = got.filter(x => x.key === 'idea.never-shown-topic')[0];
  assert.ok(t, 'listed');
  assert.equal(t.shown, 0);
  assert.equal(t.dismissed, 0);
  assert.equal(t.score, -2);
});
