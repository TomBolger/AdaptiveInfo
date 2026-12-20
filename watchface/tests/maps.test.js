const test = require('node:test');
const assert = require('node:assert');
const maps = require('../src/pkjs/maps');
const osm = require('../src/pkjs/osm');
const agent = require('../src/pkjs/agent');

const c = { lat: 40.75, lon: -73.99 };
const off = (dx, dy) => ({ lat: c.lat + dy / 110540, lon: c.lon + dx / (Math.cos(c.lat * Math.PI / 180) * 111320) });

test('centre projects to 128,128 and radius to the edge', () => {
  const p = maps.projector(c, 1000);
  const [x, y] = p(c);
  assert.ok(Math.abs(x - 128) < 0.01 && Math.abs(y - 128) < 0.01);
  const [x2] = p(off(1000, 0));
  assert.ok(Math.abs(x2 - 256) < 0.5);
});

test('encode clips, simplifies and stays under budget', () => {
  const layers = [];
  for (let i = 0; i < 400; i++) layers.push({ style: 1, pts: [off(-5000, i * 10 - 2000), off(5000, i * 10 - 2000)] });
  const bytes = maps.encode(c, 1000, layers);
  assert.ok(bytes.length <= maps.MAX_BYTES);
  for (let i = 0; i < bytes.length;) {
    const n = bytes[i + 1];
    assert.ok(n >= 2);
    for (let k = 0; k < n * 2; k++) assert.ok(bytes[i + 2 + k] >= 0 && bytes[i + 2 + k] <= 255);
    i += 2 + n * 2;
  }
});

test('opening hours', () => {
  const t = new Date('2026-12-09T13:00:00').getTime();   // a Wednesday
  assert.deepStrictEqual(osm.hoursToday('Mo-Fr 11:00-22:00; Sa,Su 12:00-23:00', t, true), { open: true, text: 'Open until 10pm' });
  assert.strictEqual(osm.hoursToday('Mo-Fr 17:00-02:00', t, false).text, 'Opens 17:00');
  assert.strictEqual(osm.hoursToday('24/7', t).open, true);
  assert.strictEqual(osm.hoursToday('We off', t).open, false);
});

test('agent output is validated', () => {
  const v = agent.validate(agent.extractJson('Sure! {"cards":[{"title":"What to order","body":"The cacio e pepe.","icon":"fork","size":"L"},{"title":"x"}]}'));
  assert.strictEqual(v.length, 1);
  assert.strictEqual(v[0].icon, 'fork');
  assert.deepStrictEqual(agent.validate(null), []);
});

test('an area map holds all of the ski area, you first, loosening detail rather than leaving runs off', () => {
  const P = require('../src/pkjs/protocol');
  const zig = (x0, y0, n) => Array.from({ length: n }, (_, k) => off(x0 + (k % 2) * 40, y0 - k * 30));
  const layers = [];
  for (let i = 0; i < 60; i++) layers.push({ style: P.MS.PISTE_MID, pts: zig(-3000 + i * 100, 1500, 60) });
  layers.push({ style: P.MS.LIFT, pts: [off(2900, -400), off(3200, 1600)] });   // the last layer, far east
  const here = off(0, 0);
  const a = maps.area(layers, here);
  assert.ok(a.bytes.length <= maps.MAX_BYTES);
  assert.deepEqual(a.bytes.slice(0, 2), [P.MS.HERE, 1], 'you, first');
  const styles = [];
  for (let i = 0; i + 1 < a.bytes.length; i += 2 + a.bytes[i + 1] * 2) styles.push(a.bytes[i]);
  assert.ok(styles.includes(P.MS.LIFT), 'the last layer made it in');
  assert.equal(styles.filter((s) => s === P.MS.PISTE_MID).length >= 60, true, 'every run');
  let x0 = 255, x1 = 0;
  for (let i = 0; i + 1 < a.bytes.length;) {
    const n = a.bytes[i + 1];
    for (let k = 0; k < n; k++) { x0 = Math.min(x0, a.bytes[i + 2 + k * 2]); x1 = Math.max(x1, a.bytes[i + 2 + k * 2]); }
    i += 2 + n * 2;
  }
  assert.ok(x0 <= 4 && x1 >= 251, 'fitted edge to edge: ' + x0 + '..' + x1);
  assert.equal(maps.area([], null), null);
});
