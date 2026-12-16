// Settings groups cards in a few categories (categories.js): scores and layouts there count for every
// kind in it, unless you scored that kind itself; and the specific cards the watch showed get a
// thumbs up or down (history.js).
global.localStorage = { _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
const test = require('node:test');
const assert = require('node:assert');
const cats = require('../src/pkjs/categories');
const ratings = require('../src/pkjs/ratings');
const history = require('../src/pkjs/history');
const P = require('../src/pkjs/protocol');
const SIZE = P.SIZE;

test('every kind falls in one of a few categories, the AI\'s own topics too', () => {
  assert.ok(cats.CATS.length <= 8);
  assert.equal(cats.of('weather'), 'weather');
  assert.equal(cats.of('sig.tide'), 'weather');
  assert.equal(cats.of('next'), 'day');
  assert.equal(cats.of('know.package'), 'mail');
  assert.equal(cats.of('know.trip'), 'travel');
  assert.equal(cats.of('idea.recipe'), 'food');
  assert.equal(cats.of('idea.salmon-teriyaki'), 'food', 'a dish the AI named as a topic');
  assert.equal(cats.of('idea.maps-review'), 'places');
  assert.equal(cats.of('idea.board-games'), 'ideas');
  assert.equal(cats.of('walkSteps'), 'active');
});

test('a recipe never takes a narrow column; across the screen it takes every height', () => {
  const food = cats.get('food');
  assert.deepEqual(food.layouts.filter((c) => c[0] === '1'), []);
  assert.deepEqual(food.layouts, ['2x1', '2x2', '2x3', '2x4']);
});

test('a category score counts for its kinds; a kind\'s own score wins', () => {
  const R = { 'cat.food': 3, 'idea.drink': -2 };
  const out = ratings.apply([{ rate: 'idea.recipe', prio: 4 }, { rate: 'idea.drink', prio: 4 }, { rate: 'weather', prio: 4 }], R);
  assert.deepEqual(out.map((c) => c.prio), [7, 2, 4]);
  assert.equal(ratings.apply([{ rate: 'idea.recipe', prio: 4 }], { 'cat.food': -10 }).length, 0, 'never');
  assert.ok(ratings.blocked({ 'cat.food': -10 }, 'idea.recipe'));
  assert.ok(!ratings.blocked({ 'cat.food': -10, 'idea.recipe': 2 }, 'idea.recipe'));
});

test('a category layout pins its cards in it, but never a map in one row', () => {
  const R = { 'cat.food@2x3': 10, 'cat.travel@2x1': 10 };
  const [recipe] = ratings.apply([{ rate: 'idea.recipe', prio: 4, kind: P.KIND.TEXT }], R);
  assert.equal(recipe.pinSize, SIZE.L);
  assert.ok(recipe.pin);
  const [trip] = ratings.apply([{ rate: 'trip', prio: 6, kind: P.KIND.MAP }], R);
  assert.equal(trip.pinSize, undefined);
  const [fx] = ratings.apply([{ rate: 'sig.fx', prio: 3, kind: P.KIND.TEXT }], R);
  assert.equal(fx.pinSize, SIZE.S);
  assert.equal(ratings.labelOf('cat.food'), 'Food and drink');
});

test('the watch\'s specific cards are kept by category; kinds of card are not', () => {
  localStorage._d = {};
  const t = Date.now();
  history.note([{ rate: 'idea.recipe', key: 'idea:recipe-miso', title: 'Miso salmon', body: 'Sheet pan, 25 min' },
                { rate: 'weather', title: '42°', body: 'Cloudy' },
                { rate: 'know.package', key: 'know:package:rei', title: 'REI package today' }], t);
  const s = history.forSettings();
  assert.deepEqual(Object.keys(s).sort(), ['food', 'mail']);
  assert.equal(s.food[0].title, 'Miso salmon');
});

test('thumbs down: that card never again, nor the same thing in other words; up: it comes first', () => {
  localStorage._d = {};
  const t = Date.now();
  history.note([{ rate: 'idea.recipe', key: 'idea:recipe-salmon-bowl', title: 'Salmon teriyaki rice bowl' },
                { rate: 'idea.drink', key: 'idea:drink-toddy', title: 'Hot toddy tonight' }], t);
  history.vote('idea:recipe-salmon-bowl', -1, t);
  history.vote('idea:drink-toddy', 1, t);
  const votes = history.all();
  assert.ok(history.matches(votes, { rate: 'idea.recipe', key: 'idea:recipe-salmon-bowl', title: 'Salmon teriyaki rice bowl' }, -1));
  assert.ok(history.matches(votes, { rate: 'idea.recipe', key: 'idea:recipe-teriyaki-2', title: 'Salmon teriyaki bowl' }, -1), 'reworded');
  assert.ok(!history.matches(votes, { rate: 'idea.recipe', key: 'idea:recipe-miso', title: 'Miso soup' }, -1));
  assert.ok(history.matches(votes, { rate: 'idea.drink', key: 'idea:drink-toddy', title: 'Hot toddy tonight' }, 1));
  const tasted = history.taste();
  assert.equal(tasted.liked.length, 1);
  assert.match(tasted.disliked[0], /Salmon teriyaki/);
  history.vote('idea:recipe-salmon-bowl', 0, t);
  assert.ok(!history.matches(history.all(), { rate: 'idea.recipe', key: 'idea:recipe-salmon-bowl', title: 'Salmon teriyaki rice bowl' }, -1), 'undone');
});
