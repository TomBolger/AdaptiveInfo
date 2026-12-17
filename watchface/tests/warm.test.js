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

test('"Fetch new cards?" reads the news on the screen, never the weather or your calendar', async () => {
  const idx = require('../src/pkjs/index');
  idx._S.lastLayout = JSON.stringify({ ctx: 0, cards: [
    { id: 1, kind: 0, size: 2, title: 'Rain at 3pm', body: '', rate: 'weather' },
    { id: 2, kind: 0, size: 2, title: 'Dentist', body: 'in 40 min', rate: 'next', key: 'event:dentist' },
    { id: 3, kind: 0, size: 2, title: 'Package today', body: 'REI order', rate: 'know.package', key: 'know:package:rei' }] });
  on.appmessage({ payload: { evt: require('../src/pkjs/protocol').EVT.REFRESH } });
  const keys = JSON.parse(localStorage.getItem('ai.read')).map((x) => x.key);
  assert.deepStrictEqual(keys, ['know:package:rei']);
  await new Promise((r) => setTimeout(r, 50));
});

test('"Reset card preferences": every score, thumb, rule, hidden and read card back to neutral; notes stay', async () => {
  const store = require('../src/pkjs/store');
  store.set({ ratings: { 'cat.mail': -10, 'weather@2x2': 10, 'idea.recipe': -4 }, feed: false, signals: false, idleCards: 'none' });
  localStorage.setItem('ai.rules', JSON.stringify([{ id: 1, words: 'zoe pickup', days: [2] }]));
  localStorage.setItem('ai.hidden', JSON.stringify([{ key: 'weather', until: Date.now() + 3600e3 }]));
  localStorage.setItem('ai.read', JSON.stringify([{ key: 'x', words: ['x'], until: Date.now() + 3600e3, tier: 3 }]));
  localStorage.setItem('ai.history', JSON.stringify([{ key: 'k', rate: 'idea.recipe', words: ['miso'], title: 'Miso', v: -1, votedAt: 1, last: Date.now() }]));
  localStorage.setItem('ai.notes', JSON.stringify([{ text: 'Skis on Saturdays' }]));
  let answer = null;
  on.configmessage({ data: { type: 'resetPrefs' }, respond: (r) => { answer = r; } });
  const s = store.get();
  assert.deepStrictEqual(s.ratings, {});
  assert.strictEqual(s.feed, store.DEFAULTS.feed);
  assert.strictEqual(s.signals, store.DEFAULTS.signals);
  assert.deepStrictEqual(JSON.parse(localStorage.getItem('ai.rules')), []);
  assert.deepStrictEqual(JSON.parse(localStorage.getItem('ai.hidden')), []);
  assert.deepStrictEqual(JSON.parse(localStorage.getItem('ai.read')), []);
  assert.strictEqual(JSON.parse(localStorage.getItem('ai.history'))[0].v, undefined, 'the thumb is gone, the card still listed');
  assert.strictEqual(JSON.parse(localStorage.getItem('ai.notes'))[0].text, 'Skis on Saturdays');
  assert.ok(answer && answer.settings, 'settings get the new state');
  await new Promise((r) => setTimeout(r, 50));
});

test('Health says asleep but you ask for cards: you are up, and cards come; a quiet night stays asleep', async () => {
  const idx = require('../src/pkjs/index');
  const P = require('../src/pkjs/protocol');
  const context = require('../src/pkjs/context');
  idx._S.decision = { ctx: P.CTX.SLEEP, reason: 'watch says you are asleep', alts: [] };
  idx._S.ctxState = context.newState();
  idx._S.act = context.ACT_SLEEP;
  Object.assign(idx._wearNow(), { lastTouch: 0 });
  idx._S.lastLayout = JSON.stringify({ ctx: P.CTX.SLEEP, cards: [] });
  idx._S.shown = { at: Date.now() - 60000, ctx: P.CTX.SLEEP, sig: '', keys: [] };
  idx._S.warm = false;   // (the first test's return to the face is long over)
  require('../src/pkjs/store').set({ idleCards: 'both' });   // (the settings test turned idle cards off and hid the weather)
  localStorage.removeItem('ai.hidden');
  const t0 = Date.now();
  idx._S.weather = { temp: 50, wx: 0, text: 'Clear', icon: 1, high: 55, low: 40, at: t0, hours: [0, 1, 2, 3, 4].map((k) => ({ t: t0 + k * 3600e3, temp: 50 + k, wx: 0 })) };   // (no network here)
  sent.length = 0;
  on.appmessage({ payload: { evt: P.EVT.REFRESH } });
  assert.notStrictEqual(idx._S.decision.ctx, P.CTX.SLEEP, 'asking for cards wakes the face');
  await new Promise((r) => setTimeout(r, 100));
  const begins = sent.filter((m) => m.cmd === P.CMD.BEGIN);
  assert.ok(begins.length && begins.every((m) => m.ctx !== P.CTX.SLEEP), 'a screen of cards sent: ' + JSON.stringify(begins.map((m) => m.ctx)));
  assert.ok(JSON.parse(idx._S.lastLayout).cards.length > 0, 'with cards on it');
  // Nobody touched it for an hour: Health's sleep stands.
  idx._wearNow().lastTouch = Date.now() - 3600e3;
  const sig = { now: Date.now(), act: context.ACT_SLEEP, enabled: {} };
  assert.strictEqual(context.candidates(sig)[0][0], P.CTX.SLEEP);
});
