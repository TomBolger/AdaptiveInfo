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
