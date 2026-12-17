// Is the watch on your wrist and in use (wear.js)? Resting leaves your AI alone; wearing it again
// is one full check-in.
const test = require('node:test');
const assert = require('node:assert');
const wear = require('../src/pkjs/wear');

const MIN = 60000;
// One heartbeat's worth: use bits as the watch packs them.
function hb(o) {
  o = o || {};
  const use = (o.lights || 0) | (o.taps || 0) << 6 | (o.plugged ? 1 << 12 : 0) | (o.hr ? 1 << 13 : 0) | (o.minutes == null ? 20 : o.minutes) << 16;
  return { hb: 1, steps: o.steps || 1000, use, vmc: o.vmc || 0, turns: (o.turns || 0) | (o.recentSteps || 0) << 8 };
}

test('on the charger: resting at once; picked up and used: awake, a full check-in after a long rest', () => {
  const st = wear.fresh(0);
  wear.heartbeat(st, 0, hb({ steps: 1000 }));
  assert.deepEqual(wear.heartbeat(st, 5 * MIN, hb({ plugged: true })), { rest: 'on the charger' });
  assert.equal(st.resting, true);
  assert.equal(wear.heartbeat(st, 20 * MIN, hb({ plugged: true })), null, 'already resting');
  assert.equal(wear.heartbeat(st, 8 * 60 * MIN, hb({ turns: 0 })), null, 'off the charger, lying there: still resting');
  const ch = wear.heartbeat(st, 8 * 60 * MIN + MIN, hb({ lights: 1 }));
  assert.equal(ch.wake, 'in use');
  assert.equal(ch.full, true);
  assert.equal(st.resting, false);
});

test('lying still off your wrist for 20 minutes rests; on a wrist, even not looked at, never does', () => {
  const st = wear.fresh(0);
  wear.heartbeat(st, 0, hb({ lights: 1 }));
  assert.equal(wear.heartbeat(st, 10 * MIN, hb({ turns: 0, vmc: 4 })), null, 'not long enough');
  assert.deepEqual(wear.heartbeat(st, 21 * MIN, hb({ turns: 0, vmc: 10 })), { rest: 'lying still' });
  const on = wear.fresh(0);
  for (let t = 0; t <= 4 * 60; t += 15) assert.equal(wear.heartbeat(on, t * MIN, hb({ turns: 6, vmc: 900 })), null);
  assert.equal(on.resting, false, 'turning on a wrist for four hours: still in use');
  const hr = wear.fresh(0);
  assert.equal(wear.heartbeat(hr, 90 * MIN, hb({ turns: 0, vmc: 0, hr: true })), null, 'a heart rate means a wrist');
});

test('no Health records: nothing used for an hour rests; steps wake it, but only a long rest is a full check-in', () => {
  const st = wear.fresh(0);
  wear.heartbeat(st, 0, hb({ minutes: 0, steps: 500 }));
  assert.equal(wear.heartbeat(st, 40 * MIN, hb({ minutes: 0, steps: 500 })), null);
  assert.deepEqual(wear.heartbeat(st, 61 * MIN, hb({ minutes: 0, steps: 500 })), { rest: 'not in use' });
  const ch = wear.heartbeat(st, 70 * MIN, hb({ minutes: 0, steps: 520 }));
  assert.equal(ch.wake, 'in use');
  assert.equal(ch.full, false, 'rested nine minutes: carry on');
});

test('the face opening, a shake or the menu wakes it; no heartbeat for a while is out of touch', () => {
  const st = wear.fresh(0);
  wear.heartbeat(st, 0, hb({ lights: 1 }));
  assert.equal(wear.check(st, 15 * MIN, 1), null);
  assert.deepEqual(wear.check(st, 21 * MIN, 1), { rest: 'out of touch' });
  assert.equal(wear.check(st, 30 * MIN, 1), null, 'once');
  const ch = wear.used(st, 3 * 60 * MIN, 'the face opened');
  assert.equal(ch.wake, 'the face opened');
  assert.equal(ch.full, true);
  const slow = wear.fresh(0);
  wear.heartbeat(slow, 0, hb({ lights: 1 }));
  assert.equal(wear.check(slow, 40 * MIN, 15), null, 'a watch asked to beat every 15 minutes gets 45');
});

test('driving is never resting; an older watch that can\'t say changes nothing', () => {
  const st = wear.fresh(0);
  wear.heartbeat(st, 0, hb({ lights: 1 }));
  assert.equal(wear.heartbeat(st, 70 * MIN, hb({ turns: 0, vmc: 0 }), { driving: true }), null);
  const old = wear.fresh(0);
  assert.equal(wear.heartbeat(old, 5 * 60 * MIN, { hb: 1, steps: 10 }), null);
  assert.equal(old.resting, false);
});

test('the watch packs its signals as the phone reads them', () => {
  const s = wear.signals(hb({ lights: 3, taps: 2, plugged: true, hr: true, minutes: 18, vmc: 1234, turns: 5, recentSteps: 300 }));
  assert.deepEqual([s.lights, s.taps, s.plugged, s.hr, s.minutes, s.vmc, s.turns, s.recentSteps], [3, 2, true, true, 18, 1234, 5, 300]);
});
