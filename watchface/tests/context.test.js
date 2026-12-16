const test = require('node:test');
const assert = require('node:assert');
const context = require('../src/pkjs/context');
const P = require('../src/pkjs/protocol');

const base = (over) => Object.assign({ now: new Date('2026-12-09T10:00:00').getTime(), act: 0, cadence: 0, speed: null,
  pos: { lat: 40, lon: -74 }, enabled: {}, dwellMin: 0, venue: [] }, over);

test('starts idle', () => {
  const s = context.newState();
  assert.strictEqual(context.step(s, base()).ctx, P.CTX.IDLE);
});

test('driving needs two beats (one above ~50 km/h) and leaving needs three', () => {
  const s = context.newState();
  s.ctx = P.CTX.WALK;
  assert.strictEqual(context.step(s, base({ speed: 10 })).ctx, P.CTX.WALK);
  assert.strictEqual(context.step(s, base({ speed: 10 })).ctx, P.CTX.DRIVE);
  const fast = context.newState();
  fast.ctx = P.CTX.WALK;
  assert.strictEqual(context.step(fast, base({ speed: 15 })).ctx, P.CTX.DRIVE);
  // a red light
  assert.strictEqual(context.step(s, base({ speed: 0 })).ctx, P.CTX.DRIVE);
  assert.strictEqual(context.step(s, base({ speed: 0 })).ctx, P.CTX.DRIVE);
  assert.strictEqual(context.step(s, base({ speed: 0 })).ctx, P.CTX.IDLE);
});

test('pebble health run wins over walking', () => {
  const s = context.newState();
  context.step(s, base({ act: context.ACT_RUN, cadence: 165 }));
  assert.strictEqual(s.ctx, P.CTX.RUN);
});

test('desk only at work in work hours', () => {
  const s = context.newState();
  const r = context.step(s, base({ distWork: 50, workStart: 8, workEnd: 18 }));
  assert.strictEqual(r.ctx, P.CTX.DESK);
  const s2 = context.newState();
  const r2 = context.step(s2, base({ distWork: 50, workStart: 8, workEnd: 18, now: new Date('2026-12-09T21:00:00').getTime() }));
  assert.notStrictEqual(r2.ctx, P.CTX.DESK);
});

test('venue after dwelling, with alternatives', () => {
  const s = context.newState();
  const r = context.step(s, base({ dwellMin: 4, speed: 0, venue: [{ name: "Joe's" }] }));
  assert.strictEqual(r.ctx, P.CTX.VENUE);
  assert.ok(Array.isArray(r.alts));
});

test('override holds until you move away', () => {
  const s = context.newState();
  const t = base().now;
  context.setOverride(s, P.CTX.SKI, t, { lat: 40, lon: -74 }, 45);
  assert.strictEqual(context.step(s, base({ speed: 20 })).ctx, P.CTX.SKI);
  assert.notStrictEqual(context.step(s, base({ pos: { lat: 40.01, lon: -74 } })).ctx, P.CTX.SKI);
});

test('disabled contexts never fire', () => {
  const s = context.newState();
  context.step(s, base({ speed: 20, enabled: { drive: false } }));
  context.step(s, base({ speed: 20, enabled: { drive: false } }));
  assert.notStrictEqual(s.ctx, P.CTX.DRIVE);
});

test('arriving ends the drive at once, even rolling into the car park', () => {
  const s = context.newState();
  s.ctx = P.CTX.DRIVE;
  assert.notStrictEqual(context.step(s, base({ speed: 4, enabled: { drive: false }, arrived: true })).ctx, P.CTX.DRIVE);
});

test('context: "Exit driving mode?" leaves at once; force goes straight back', () => {
  const st = context.newState();
  const sig = { now: Date.now(), speed: 20, cadence: 0, enabled: {} };
  context.step(st, sig);
  assert.equal(context.step(st, sig).ctx, P.CTX.DRIVE);
  const off = Object.assign({}, sig, { enabled: { drive: false }, noDrive: true });
  assert.notEqual(context.step(st, off).ctx, P.CTX.DRIVE);       // one beat, not three
  context.force(st, P.CTX.DRIVE, Date.now());
  assert.equal(context.step(st, sig).ctx, P.CTX.DRIVE);
});

test('driving starts from the way you\'ve come when the fix lands at a red light, and at once when the car says so', () => {
  const s = context.newState();
  s.ctx = P.CTX.WALK;
  assert.strictEqual(context.step(s, base({ speed: 0, avgSpeed: 7 })).ctx, P.CTX.WALK);
  assert.strictEqual(context.step(s, base({ speed: 0, avgSpeed: 7 })).ctx, P.CTX.DRIVE, '25 km/h on average, stopped now');
  const brisk = context.newState();
  brisk.ctx = P.CTX.WALK;
  context.step(brisk, base({ speed: 1.5, avgSpeed: 2, cadence: 110 }));
  assert.strictEqual(context.step(brisk, base({ speed: 1.5, avgSpeed: 2, cadence: 110 })).ctx, P.CTX.WALK, 'walking pace is walking');
  const car = context.newState();
  car.ctx = P.CTX.HOME;
  context.step(car, base({ speed: null }));
  assert.strictEqual(context.step(car, base({ speed: 0, carDriving: true })).ctx, P.CTX.DRIVE, 'the car is in drive: one beat');
  const off = context.newState();
  assert.strictEqual(context.step(off, base({ carDriving: true, enabled: { drive: false } })).ctx, P.CTX.IDLE, 'driving off in settings');
});
