// The phone writes words for the room ahead of time (index.js maybeFit): for the screen about to
// go up and for each screen a dismiss would bring, in one call to your AI.
global.localStorage = { _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const keys = {}; require('../package.json').pebble.messageKeys.forEach((k, i) => { keys[k.replace(/\[.*$/, '')] = 10000 + i; });
const resolve0 = Module._resolveFilename;
Module._resolveFilename = function (r, ...a) { return r === 'message_keys' ? 'message_keys' : resolve0.call(this, r, ...a); };
require.cache.message_keys = { id: 'message_keys', filename: 'message_keys', loaded: true, exports: keys };
global.Pebble = { addEventListener: () => {}, sendAppMessage: (m, ok) => { setImmediate(ok); }, getActiveWatchInfo: () => ({ platform: 'gabbro' }) };
global.navigator = { geolocation: { getCurrentPosition: (ok, bad) => bad({ code: 2 }), watchPosition: () => 0, clearWatch: () => {} } };
global.XMLHttpRequest = function () { this.open = () => {}; this.setRequestHeader = () => {}; this.send = () => { setImmediate(() => this.onerror && this.onerror()); }; };

const agent = require('../src/pkjs/agent');
const fit = require('../src/pkjs/fit');
const asked = [];
agent.ready = () => true;
agent.budgetLeft = () => 50;
agent.ask = (system, prompt) => {
  if (system !== fit.system()) return Promise.reject(new Error('not in this test'));
  asked.push(prompt);
  // Short words for every room asked about.
  const cards = [...prompt.matchAll(/Card (\d+): (?:title: keep|title up to (\d+) characters), words up to (\d+)/g)]
    .map(m => ({ id: +m[1], title: 'Short title', words: 'Due Friday' }));
  return Promise.resolve({ cards });
};
const idx = require('../src/pkjs/index');
const C = require('../src/pkjs/compose');
const P = require('../src/pkjs/protocol');

const NOW = Date.now(), H = 3600000;
const item = (about, title, detail, importance) => ({ about, title, detail, importance, until: NOW + 10 * H });
const data = () => ({ ctx: P.CTX.IDLE, now: NOW, platform: 'gabbro', ratings: {}, events: [], weather: null, read: [],
  fitOn: true, fitCache: idx._S.fits || {},
  knowledge: [item('event:game', 'Rubber Chicken Game Tonight', 'Doors 4:30 PM, arrive 5 PM. LC seating sec 102-123. Halftime dance signup at the booth. Due Friday', 4),
              item('trip:garbage', 'Garbage night', 'Weekly Wednesday reminder · Take out the garbage and the recycling before 9pm tonight. Due Friday', 3),
              item('alert:github', 'GitHub build failures', 'Build workflows failed on two repositories (APK job) this morning: Due Friday to fix', 3),
              item('package:rei', 'REI package', 'Arrives by 8pm today: someone needs to be home to sign for it. Due Friday otherwise', 2)] });

test('one call writes words for the screen and for the screens a dismiss would bring', async () => {
  const d = data();
  const layout = C.arrange(d, C.build(d));
  const screens = idx._fitScreens(d, layout);
  assert.strictEqual(screens.length, 1 + layout.cards.length, 'now, and after each dismiss');
  idx._maybeFit(d, layout);
  assert.ok(idx._S.fitBusy, 'asking');
  await new Promise((r) => setTimeout(r, 30));
  assert.strictEqual(asked.length, 1, 'one call');
  const n = (asked[0].match(/^Card \d+/gm) || []).length;
  assert.ok(n >= 2, n + ' rooms');
  const kept = Object.keys(idx._S.fits).filter(k => !idx._S.fits[k].failed);
  assert.ok(kept.length >= 1, 'words kept');
  // The screen, again: the cards that got words show them.
  const d2 = Object.assign(data(), { fitCache: idx._S.fits });
  const again = C.arrange(d2, C.build(d2));
  assert.ok(again.cards.some(c => c.body === 'Due Friday'), again.cards.map(c => c.title + ': ' + c.body).join(' | '));
  idx._maybeFit(d2, again);
  assert.strictEqual(asked.length, 1, 'nothing more to write');
});
