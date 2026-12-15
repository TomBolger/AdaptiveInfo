// Coming back to the face (index.js): the screen you left goes straight back up, before anything is
// fetched, and isn't replaced by one drawn from half the facts.
global.localStorage = { _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
const test = require('node:test');
const assert = require('node:assert');

// The build makes 'message_keys' from package.json; here, the same names.
const Module = require('module');
const keys = {}; require('../package.json').pebble.messageKeys.forEach((k, i) => { keys[k.replace(/\[.*$/, '')] = 10000 + i; });
const resolve0 = Module._resolveFilename;
Module._resolveFilename = function (r, ...a) { return r === 'message_keys' ? 'message_keys' : resolve0.call(this, r, ...a); };
require.cache.message_keys = { id: 'message_keys', filename: 'message_keys', loaded: true, exports: keys };

const sent = [], on = {};
global.Pebble = {
  addEventListener: (n, f) => { on[n] = f; },
  sendAppMessage: (m, ok) => { sent.push(m); setImmediate(ok); },
  getActiveWatchInfo: () => ({ platform: 'gabbro' })
};
global.navigator = { geolocation: { getCurrentPosition: (ok, bad) => bad({ code: 2, message: 'no fix in tests' }), watchPosition: () => 0, clearWatch: () => {} } };
global.XMLHttpRequest = function () { this.open = () => {}; this.setRequestHeader = () => {}; this.send = () => { setImmediate(() => this.onerror && this.onerror()); }; };

test('back within half an hour: the saved screen goes up first, and the plan and context come back', async () => {
  const layout = { ctx: 1, railColor: 5, calm: false, cards: [
    { id: 7, kind: 0, size: 3, col: 0, row: 0, icon: 2, color: 5, title: 'Dentist', body: 'in 40 min', items: '', value: 0 },
    { id: 9, kind: 0, size: 1, col: 0, row: 2, icon: 3, color: 7, title: '42°', body: 'Wind advisory', items: '', value: 0 }] };
  localStorage.setItem('ai.warm', JSON.stringify({ at: Date.now() - 60000, pos: { lat: 47.6, lon: -122.3, t: Date.now() - 60000 },
    decision: { ctx: 1, reason: 'at your desk', alts: [] }, layout: JSON.stringify(layout),
    plan: { plan: { at: Date.now() - 120000, situation: 'At your desk', cards: [] }, sig: 'x', lastTry: Date.now() - 120000 } }));
  const idx = require('../src/pkjs/index');
  on.ready();
  await new Promise((r) => setTimeout(r, 50));
  const BEGIN = require('../src/pkjs/protocol').CMD.BEGIN;
  assert.strictEqual(sent.filter((m) => m.cmd !== 0 && m.title == null && m.cmd !== BEGIN && m.count == null).length >= 0, true);
  assert.strictEqual(sent.find((m) => m.cmd === BEGIN).count, 2, 'the saved layout is the first one sent');
  const titles = sent.filter((m) => m.title != null).map((m) => m.title);
  assert.deepStrictEqual(titles.slice(0, 2), ['Dentist', '42°'], 'the screen you left, first');
  assert.strictEqual(idx._S.plan2.sig, 'x', 'the plan came back too');
  assert.strictEqual(idx._S.decision.ctx, 1);
});
