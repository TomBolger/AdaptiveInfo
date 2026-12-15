// The battery report (stats.js): per-hour counts and how fast the battery falls between charges.
global.localStorage = { _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
const test = require('node:test');
const assert = require('node:assert');
const stats = require('../src/pkjs/stats');
const H = 3600000;

test('counts add up over the last hours, and the drain is measured since the last charge', () => {
  stats._reset();
  const t0 = Date.parse('2026-12-15T08:00:00Z');
  stats.heartbeat(t0, { frames: 30, msgsIn: 12, batt: 100 });
  stats.heartbeat(t0 + 10 * 60000, { frames: 50, msgsIn: 3, batt: 90 });   // charged? no: falling
  stats.sent(t0 + 11 * 60000, 'layout');
  stats.ai(t0 + 12 * 60000, 'screen');
  stats.heartbeat(t0 + 3 * H, { frames: 10, msgsIn: 1, batt: 87 });
  const s = stats.summary(t0 + 3 * H, 24);
  assert.strictEqual(s.frames, 90);
  assert.strictEqual(s.msgsIn, 16);
  assert.strictEqual(s.sent.layout, 1);
  assert.strictEqual(s.ai.screen, 1);
  assert.deepStrictEqual(s.drain, { from: 100, to: 87, hours: 3, perDay: 104 });
  assert.strictEqual(stats.summary(t0 + 3 * H, 1).frames, 10, 'the last hour alone');
});

test('a charge in between starts the drain over', () => {
  const list = [{ t: 0, pct: 50 }, { t: H, pct: 40 }, { t: 2 * H, pct: 100 }, { t: 4 * H, pct: 96 }];
  assert.deepStrictEqual(stats._drain(list, 4 * H), { from: 100, to: 96, hours: 2, perDay: 48 });
  assert.strictEqual(stats._drain([{ t: 0, pct: 100 }], H), null);
});
