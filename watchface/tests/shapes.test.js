// Your scores per shape (settings, Cards): a liked shape wins more often, a pinned one is on screen
// in that shape, a shape at -10 is never used.
const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/pkjs/compose');
const A = require('../src/pkjs/composer');
const R = require('../src/pkjs/ratings');
const pack = require('../src/pkjs/pack');
const P = require('../src/pkjs/protocol');
const S = P.SIZE;

function cards() {
  return [
    C.card({ id: 31, rate: 'next', size: S.S, icon: P.ICON.CALENDAR, color: P.COLOR.cerulean, title: 'Design review', body: 'Room 4B at 11:00, bring the budget numbers', prio: 7 }),
    C.card({ id: 32, rate: 'tips', size: S.S, icon: P.ICON.SPARK, color: P.COLOR.purple, title: 'Focus block', body: 'Two clear hours before the review', prio: 6 }),
    C.card({ id: 33, rate: 'sig.wind', size: S.S, icon: P.ICON.WIND || P.ICON.CLOUD, color: P.COLOR.cerulean, title: 'Gusts to 40', body: 'Strong wind this afternoon', prio: 5 }),
    C.card({ id: 34, rate: 'weather', size: S.S, icon: P.ICON.CLOUD, color: P.COLOR.cerulean, title: 'Cloudy', body: '41° now, 46° later', prio: 2 })
  ];
}
const sizeOf = (placed, rate) => (placed.find(c => c.rate === rate) || {}).size;

test('shape scores are read per type, and a pinned shape pins the type', () => {
  const ratings = { 'weather@2x2': 10, 'weather@1x1': -10, 'next@2x1': 4, tips: -3 };
  assert.deepEqual(R.shapeScores(ratings, 'weather'), { [S.M]: 10, [S.T]: -10 });
  assert.equal(R.pinnedShape(ratings, 'weather'), S.M);
  assert.ok(R.pinned(ratings, 'weather'));
  const out = R.apply(cards(), ratings);
  const w = out.find(c => c.rate === 'weather');
  assert.equal(w.pin, true);
  assert.equal(w.pinSize, S.M);
  assert.equal(out.find(c => c.rate === 'next').shapes[S.S], 4);
});

test('a pinned shape is on screen in that shape, even for the least useful card', () => {
  const placed = pack.pack(R.apply(cards(), { 'weather@2x2': 10 }), { platform: 'gabbro' });
  assert.equal(sizeOf(placed, 'weather'), S.M);
});

test('a shape at -10 is never used; a liked shape wins over the size the card would take', () => {
  const plain = pack.pack(R.apply(cards(), {}), { platform: 'gabbro' });
  const first = sizeOf(plain, 'next');
  assert.ok(first != null);
  const never = pack.pack(R.apply(cards(), { ['next@' + R.SHAPES.find(x => x[1] === first)[0]]: -10 }), { platform: 'gabbro' });
  assert.notEqual(sizeOf(never, 'next'), first);
  // Among screens holding the same cards (a liked shape never pushes a card off: pin it for that).
  const two = () => cards().slice(0, 2);
  assert.equal(sizeOf(pack.pack(R.apply(two(), {}), { platform: 'gabbro' }), 'next'), S.M);
  assert.equal(sizeOf(pack.pack(R.apply(two(), { 'next@2x1': 9 }), { platform: 'gabbro' }), 'next'), S.S);
});

test('the composer cannot leave out or resize a pinned card', () => {
  const cands = R.apply(cards(), { 'weather@1x2': 10 });
  const plan = { cards: [{ ref: A.ref(cands[0]), size: S.M }, { ref: A.ref(cands[1]), size: S.M }], offered: cands.map(A.ref) };
  const out = A.apply(plan, cands, C.card);
  const w = out.find(c => c.rate === 'weather');
  assert.ok(w, 'kept although the plan left it out');
  assert.equal(w.want, S.Q);
  // On the screen it's that shape, or the full width where nothing goes beside it (no hole).
  const placed = pack.pack(out, { platform: 'gabbro' });
  assert.ok([S.Q, S.M].includes(sizeOf(placed, 'weather')));
});
