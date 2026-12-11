const test = require('node:test');
const assert = require('node:assert');
const power = require('../src/pkjs/power');
const C = require('../src/pkjs/compose');

test('battery profiles: a profile, or your own mix', () => {
  assert.equal(power.resolve({}).profile, 'normal');
  assert.equal(power.resolve({ battery: 'saver' }).hbStill, 10);
  assert.equal(power.resolve({ battery: 'aggressive' }).scrollEvery, 1);
  // custom: yours where valid, Normal's otherwise
  const p = power.resolve({ battery: 'custom', power: { hbStill: '5', scrollEvery: 0, puck: 'warp' } });
  assert.equal(p.profile, 'custom');
  assert.equal(p.hbStill, 5);
  assert.equal(p.scrollEvery, 0);
  assert.equal(p.puck, 'normal');
  // a profile ignores leftover custom values
  assert.equal(power.resolve({ battery: 'normal', power: { hbStill: 15 } }).hbStill, 3);
  assert.equal(power.hbLong(power.resolve({})), 5);
  assert.equal(power.hbLong(power.resolve({ battery: 'saver' })), 15);
  assert.ok(power.drive(power.resolve({ battery: 'saver' })).tune.ahead > power.drive(power.resolve({ battery: 'aggressive' })).tune.ahead);
});

test('countdowns follow the profile', () => {
  const now = Date.UTC(2026, 11, 10, 12, 0);
  try {
    C.setCountdown('exact');
    assert.equal(C.fmt.until(now + 37 * 60000, now), 'in 37 min');
    C.setCountdown('steps');
    assert.equal(C.fmt.until(now + 13 * 60000, now), 'in 13 min');
    assert.equal(C.fmt.until(now + 37 * 60000, now), 'in 35 min');
    assert.equal(C.fmt.until(now + 82 * 60000, now), 'in 1h 15m');
    C.setCountdown('coarse');
    assert.equal(C.fmt.until(now + 13 * 60000, now), 'in 15 min');
    assert.equal(C.fmt.until(now + 3 * 60000, now), 'in 3 min');
  } finally { C.setCountdown('steps'); }
});
