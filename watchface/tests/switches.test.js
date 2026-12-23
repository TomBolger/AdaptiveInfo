// The shake menu and driving mode can be turned off (settings, Billy's tab, or by asking the assistant).
global.localStorage = { _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const keys = {}; require('../package.json').pebble.messageKeys.forEach((k, i) => { keys[k.replace(/\[.*$/, '')] = 10000 + i; });
const resolve0 = Module._resolveFilename;
Module._resolveFilename = function (r, ...a) { return r === 'message_keys' ? 'message_keys' : resolve0.call(this, r, ...a); };
require.cache.message_keys = { id: 'message_keys', filename: 'message_keys', loaded: true, exports: keys };
const sent = [];
global.Pebble = { addEventListener: () => {}, sendAppMessage: (m, ok) => { sent.push(m); setImmediate(ok); }, getActiveWatchInfo: () => ({ platform: 'gabbro' }) };
global.navigator = { geolocation: { getCurrentPosition: (ok, bad) => bad({ code: 2, message: 'none' }), watchPosition: () => 0, clearWatch: () => {} } };
global.XMLHttpRequest = function () { this.open = () => {}; this.setRequestHeader = () => {}; this.send = () => { setImmediate(() => this.onerror && this.onerror()); }; };

const idx = require('../src/pkjs/index');
const store = require('../src/pkjs/store');
const P = require('../src/pkjs/protocol');
const S = idx._S, DRIVE = P.CTX.DRIVE;
const at = (m, o) => { S.pos = { lat: 47.65 + m / 111195, lon: -117.42, t: Date.now() }; Object.assign(S, { speed: 0, cadence: 0, act: 0 }, o); idx._decide(); };
const parked = () => JSON.parse(localStorage.getItem('ai.parked') || 'null');
const settle = () => new Promise((r) => setTimeout(r, 30));

test('driving mode on: the driving view, and leaving it parks the car', () => {
  at(0, { speed: 20 }); at(1200, { speed: 20 });
  assert.equal(S.decision.ctx, DRIVE);
});

test('turned off while driving: back to the cards at once, and the car isn\'t parked there', () => {
  localStorage.removeItem('ai.parked');
  assert.match(idx._act({ set: 'driveMode', value: 'false' }), /driveMode/);
  assert.notEqual(S.decision.ctx, DRIVE);
  assert.equal(parked(), null);
});

test('turned off: fast is never the driving view, a red light isn\'t parking, and where you stop is', () => {
  at(3000, { speed: 20 }); at(5000, { speed: 20 });
  assert.notEqual(S.decision.ctx, DRIVE);
  at(5200, {});
  assert.equal(parked(), null, 'a red light');
  at(7000, { speed: 18 });
  at(9000, {});
  at(9100, { cadence: 100 });   // walking away from it
  assert.ok(Math.abs(parked().pos.lat - (47.65 + 9000 / 111195)) < 1e-6, 'where you stopped, not where you walked to');
  assert.equal(S.riding, null);
});

test('one odd fix at home is no drive', () => {
  localStorage.removeItem('ai.parked');
  at(9000, { speed: 9 }); at(9000, { cadence: 100 }); at(9000, { cadence: 100 });
  assert.equal(parked(), null);
});

test('the shake menu off: the watch is told, and a cleared screen comes back', async () => {
  await settle();
  sent.length = 0;
  S.dismissed = { ctx: 1, ids: {} };
  idx._act({ set: 'shakeMenu', value: false });
  await settle();
  assert.equal(S.dismissed, null);
  assert.equal(sent.filter((m) => 'menuOn' in m).pop().menuOn, 0);
  idx._act({ set: 'shakeMenu', value: true });
  await settle();
  assert.equal(sent.filter((m) => 'menuOn' in m).pop().menuOn, 1);
});

test('driving off among the situations, as it was saved before, still means off', () => {
  localStorage._d['ai.settings.v1'] = JSON.stringify({ contexts: { drive: false, run: true } });
  delete require.cache[require.resolve('../src/pkjs/store')];
  const s = require('../src/pkjs/store').get();
  assert.equal(s.driveMode, false);
  assert.ok(!('drive' in s.contexts));
  assert.equal(store.DEFAULTS.driveMode, true);
  setTimeout(() => process.exit(process.exitCode || 0), 50).unref();
});
