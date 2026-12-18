// Billy's settings tab, end to end in the face's phone code (index.js + companion.js + remotesettings.js):
// a change from Billy takes effect exactly as one saved on the face's own settings page, and a face
// without Billy sends nothing new.
global.localStorage = { _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
const test = require('node:test');
const assert = require('node:assert');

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

const idx = require('../src/pkjs/index');
const store = require('../src/pkjs/store');
const companion = require('../src/pkjs/companion');
const rs = require('../src/pkjs/remotesettings');
const P = require('../src/pkjs/protocol');
const { KIND, CMD } = companion;
companion._gap(0);

const tick = (ms) => new Promise((r) => setTimeout(r, ms || 30));
const cx = (kind) => sent.filter((m) => m.cmd === CMD.OUT && (kind == null || m.cxKind === kind));
function whole(kind) {
  const byId = {};
  cx(kind).forEach((m) => { (byId[m.cxId] = byId[m.cxId] || [])[m.cxPart] = m.cxText; });
  return Object.keys(byId).map((id) => JSON.parse(byId[id].join('')));
}
function fromBilly(kind, obj, id) {
  const parts = companion._cut(JSON.stringify(obj), 400);
  parts.forEach((t, i) => on.appmessage({ payload: { cmd: CMD.IN, cxKind: kind, cxId: id, cxPart: i, cxOf: parts.length, cxText: t } }));
}
const save = (patch) => new Promise((resolve) => on.configmessage({ data: { type: 'set', patch }, respond: resolve }));

test('without Billy: the face starts and saves its settings exactly as before', async () => {
  on.ready();
  await tick(50);
  assert.deepStrictEqual(cx().map((m) => m.cxKind), [KIND.HELLO], 'only the hello, as before');
  sent.length = 0;
  const r = await save({ clockFont: 'sans' });
  assert.ok(r.settings);
  await tick();
  assert.strictEqual(cx().length, 0, 'nothing to Billy');
  assert.strictEqual(sent.find((m) => m.cmd === P.CMD.CFG).font, 1, 'the watch got the new typeface');
});

test('Billy answers: hi, then a change from Billy goes to the watch like one from the settings page', async () => {
  const hello = cx(KIND.HELLO).pop() || { cxId: 1 };
  sent.length = 0;
  fromBilly(KIND.HELLO_BACK, { version: '1.0', gemini: 'off', allowed: false }, hello.cxId);
  await tick();
  assert.deepStrictEqual(whole(KIND.SETTINGS), [{ t: 'hi', sv: rs.sv, vh: rs.vh() }]);

  sent.length = 0;
  fromBilly(KIND.SETTINGS, { t: 'set', values: { clockFont: 'serif', hourFormat: '24', claudeKey: 'sk-ant-nope' } }, 777);
  await tick(80);
  const r = whole(KIND.SETTINGS)[0];
  assert.deepStrictEqual([r.ok.sort(), r.bad], [['clockFont', 'hourFormat'], ['claudeKey']]);
  assert.strictEqual(store.get().claudeKey, '');
  const cfg = sent.filter((m) => m.cmd === P.CMD.CFG).pop();
  assert.ok(cfg, 'the clock settings went to the watch');
  assert.strictEqual(cfg.font, 2);
  assert.strictEqual(cfg.h24, 2);
});

test('after saving the face\'s own page, Billy hears the new values (once)', async () => {
  sent.length = 0;
  await save({ units: 'metric' });
  await tick(80);
  let got = whole(KIND.SETTINGS);
  assert.strictEqual(got.length, 1);
  assert.strictEqual(got[0].t, 'settings');
  assert.strictEqual(got[0].values.units, 'metric');
  assert.strictEqual(got[0].vh, rs.vh());
  assert.ok(!('schema' in got[0]));
  sent.length = 0;
  await save({ ratings: { weather: 2 } });   // not in Billy's tab: nothing new to tell
  await tick(80);
  assert.strictEqual(whole(KIND.SETTINGS).length, 0);
});
