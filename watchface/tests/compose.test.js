const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/pkjs/compose');
const P = require('../src/pkjs/protocol');
const demo = require('../src/pkjs/demo');

function overlaps(cards) {
  const grid = {};
  const units = { 0: [1, 1], 1: [1, 2], 2: [2, 1], 3: [2, 2], 4: [2, 3], 5: [1, 3], 6: [1, 4] };
  for (const c of cards) {
    if (c.size === P.SIZE.FULL) continue;
    const [w, h] = units[c.size];
    assert.ok(c.col + w <= 2 && c.row + h <= 4, 'inside grid');
    for (let y = c.row; y < c.row + h; y++) for (let x = c.col; x < c.col + w; x++) {
      assert.ok(!grid[x + ',' + y], 'no overlap');
      grid[x + ',' + y] = 1;
    }
  }
}

test('every demo scene packs into the grid', () => {
  for (let i = 0; i < demo.count; i++) {
    const sc = demo.scene(i, Date.now());
    const layout = C.compose(sc.data);
    overlaps(layout.cards);
    for (const c of layout.cards) {
      assert.ok(c.title.length <= 31 && c.body.length <= 127 && c.items.length <= 199, 'fits watch buffers');
    }
  }
});

test('fullscreen map is alone', () => {
  const sc = [...Array(demo.count).keys()].map(i => demo.scene(i, Date.now())).find(s => s.name === 'Drive');
  const layout = C.compose(sc.data);
  assert.strictEqual(layout.cards.length, 1);
  assert.strictEqual(layout.cards[0].size, P.SIZE.FULL);
});

test('packer shrinks cards that do not fit', () => {
  const mk = (id, size, prio) => ({ id, size, prio, kind: 0, title: '', body: 'x'.repeat(60), items: '' });
  const placed = C.pack([mk(1, P.SIZE.L, 9), mk(2, P.SIZE.L, 8)]);
  assert.strictEqual(placed.length, 2);
  overlaps(placed);
  assert.ok(placed.every(c => c.size !== P.SIZE.L), 'two large cards can\'t both stay large');
});

test('formatting', () => {
  assert.strictEqual(C.fmt.pace(1609.34, 480000, true), '8:00');
  assert.strictEqual(C.fmt.duration(3725000), '1:02:05');
  const noon = new Date(2026, 5, 1, 12, 0).getTime();   // not the real clock: near midnight it's "tomorrow"
  assert.strictEqual(C.fmt.until(noon + 12 * 60000 + 1000, noon), 'in 12 min');
});

test('ski: the whole trail map takes three rows on top; the row left is a closure, else the weather', () => {
  const scenes = [...Array(demo.count).keys()].map(i => demo.scene(i, Date.now()));
  for (const name of ['Ski', 'Ski (stopped)']) {
    const sc = scenes.find(s => s.name === name);
    sc.data.idleCards = 'none';
    const cards = C.compose(sc.data).cards;
    const map = cards.find(c => c.kind === P.KIND.MAP);
    assert.ok(map, name + ': the map is on');
    assert.strictEqual(map.value, -4, 'an area map: all of it, fitted in the card');
    assert.strictEqual(map.size, P.SIZE.L);
    assert.strictEqual(map.row, 0);
    assert.strictEqual(cards.length, 2);
    const other = cards.find(c => c !== map);
    if (name === 'Ski') assert.strictEqual(other.kind, P.KIND.METRICS, 'the weather and new snow');
    else assert.match(other.title, /closed/, 'a closure beats the weather');
  }
});
