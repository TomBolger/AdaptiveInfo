// Words written for the room (fit.js): once the screen is planned, the AI writes each card it may
// word again for the room it got; the words are measured, and only words that show whole are kept.
const test = require('node:test');
const assert = require('node:assert');
const F = require('../src/pkjs/fit');
const K = require('../src/pkjs/pack');
const A = require('../src/pkjs/composer');
const C = require('../src/pkjs/compose');
const P = require('../src/pkjs/protocol');
const S = P.SIZE;
const NOW = new Date(2026, 11, 16, 15, 0).getTime();

function know(id, prio, title, body, kind) {
  const c = C.card({ id, size: S.L, title, body, prio });
  c.rate = 'know.' + kind; c.key = 'know:' + kind + ':' + id; c.about = kind + ':' + id;
  return c;
}
const cands = () => [
  know(60, 8, 'Rubber Chicken Game Tonight', 'Doors 4:30 PM, arrive 5 PM. LC seating sec 102-123. Halftime dance signup at the booth.', 'event'),
  know(61, 6, 'Garbage night', 'Weekly Wednesday reminder · Take out the garbage and the recycling before 9pm tonight', 'trip'),
  know(62, 5, '401k review', 'Review and update the 401k task in Google Tasks: contribution change is due Friday', 'money')
];
const data = (extra) => Object.assign({ ctx: P.CTX.IDLE, now: NOW, platform: 'gabbro', fitOn: true, fitCache: {} }, extra || {});

test('the rooms to write for: cards the AI may word whose words do not fit where they landed', () => {
  const d = data();
  const layout = C.arrange(d, cands());
  assert.ok(layout.cards.length >= 2, 'two, with two rows each: ' + layout.cards.map(c => c.title));
  const pool = {}; d.pool.forEach(c => { pool[c.id] = c; });
  const placed = layout.cards.map(c => Object.assign({}, pool[c.id], { size: c.size, col: c.col, row: c.row }));
  const reqs = F.needs([placed], {}, 'gabbro', A.ref, NOW);
  assert.ok(reqs.length >= 1);
  reqs.forEach(q => {
    assert.ok(q.room.title >= 15 && q.room.body >= 15, JSON.stringify(q.room));
    assert.ok(q.card.body.length > q.room.body, 'only words that do not fit');
  });
  const text = F.prompt(reqs);
  assert.match(text, /(title: keep|title up to \d+ characters), words up to \d+ characters/);
  assert.match(F.system(), /never add a fact/);
});

test('written words are measured: kept when whole and true, else tried again later', () => {
  const d = data();
  const layout = C.arrange(d, cands());
  const pool = {}; d.pool.forEach(c => { pool[c.id] = c; });
  const placed = layout.cards.map(c => Object.assign({}, pool[c.id], { size: c.size, col: c.col, row: c.row }));
  const reqs = F.needs([placed], {}, 'gabbro', A.ref, NOW);
  const answer = { cards: reqs.map((q, i) => i === 0 ? { id: q.id, title: q.card.title.slice(0, 12), words: 'x '.repeat(200) }   // too long
    : i === 1 ? { id: q.id, title: 'Garbage night', words: 'Out by 7pm' }                                                       // 7pm: made up
    : { id: q.id, title: q.card.title.slice(0, 12), words: 'Due Friday' }) };
  const got = F.clean(answer, reqs, 'gabbro', NOW, A.madeUp, A.factsOf);
  assert.ok(got[reqs[0].spots[0].key].failed, 'too long for its room');
  if (reqs[1]) assert.ok(got[reqs[1].spots[0].key].failed, 'a time from nowhere');
  if (reqs[2]) assert.strictEqual(got[reqs[2].spots[0].key].body, 'Due Friday');
  // Failed ones wait before they're asked again.
  const cache = F.merge({}, got, NOW);
  assert.strictEqual(F.needs([placed], cache, 'gabbro', A.ref, NOW + 60000).length, 0);
});

test('the words written for a card show on the watch in its room, whole', () => {
  const d0 = data();
  const layout0 = C.arrange(d0, cands());
  const pool = {}; d0.pool.forEach(c => { pool[c.id] = c; });
  const placed = layout0.cards.map(c => Object.assign({}, pool[c.id], { size: c.size, col: c.col, row: c.row }));
  const reqs = F.needs([placed], {}, 'gabbro', A.ref, NOW);
  const q = reqs[0];
  const words = 'Doors 4:30 · arrive 5'.slice(0, q.room.body);
  const cache = F.merge({}, F.clean({ cards: [{ id: q.id, title: 'Rubber Chicken', words }] }, [q], 'gabbro', NOW, A.madeUp, A.factsOf), NOW);
  assert.ok(!cache[q.spots[0].key].failed);
  const layout = C.arrange(data({ fitCache: cache }), cands());
  const shown = layout.cards.find(c => A.ref(c) === q.ref);
  assert.strictEqual(shown.body, words);
  assert.deepStrictEqual(require('../src/pkjs/measure').card(shown, shown.size, shown.col, shown.row, 'gabbro').lost, []);
  // The card's own words change: written again.
  const changed = cands(); changed[0].body = 'Game moved to Friday';
  assert.strictEqual(F.forCard(cache, q.ref, changed[0], 'gabbro'), null);
});

test('no AI: no card counts on words to come, and none shows as a headline alone', () => {
  const layout = C.arrange(data({ fitOn: false }), cands());
  layout.cards.forEach(c => assert.ok(String(c.body).length > 0, c.title));
});

test('words written for one row are tried on another row of the same size, and asked again only if they do not read whole', () => {
  const c = C.card({ id: 90, size: S.S, title: '401k', body: 'Review and update the 401k task in Google Tasks: contribution change is due Friday', prio: 5 });
  c.rate = 'know.money'; c.fittable = true;
  c.fit = {};
  c.fit[K.spotKey(S.S, 0, 1)] = { title: '', body: 'Due Friday' };
  // Short enough for any row: no ask for row 2.
  assert.strictEqual(K.fitNeed(Object.assign({}, c, { size: S.S, col: 0, row: 2 }), 'gabbro'), null);
  // Too wide for the narrow bottom row: asked again for that row.
  c.fit[K.spotKey(S.S, 0, 1)] = { title: '', body: 'Review and update task' };
  const n = K.fitNeed(Object.assign({}, c, { size: S.S, col: 0, row: 3 }), 'gabbro');
  assert.ok(n && n.row === 3, JSON.stringify(n));
});
