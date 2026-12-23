// The face's settings in Billy Companion's tab (remotesettings.js, docs/SETTINGS-SYNC.md): what Billy
// may see and change, and how the face checks each change.
global.localStorage = { _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
const test = require('node:test');
const assert = require('node:assert');
const store = require('../src/pkjs/store');
const rs = require('../src/pkjs/remotesettings');
const companion = require('../src/pkjs/companion');

const { KIND, CMD } = companion;
const items = () => [].concat(...rs.SCHEMA.sections.map((s) => s.items));
// Back to the defaults: the store keeps what it read in memory, so clearing localStorage isn't enough.
function fresh() { localStorage._d = {}; store.set(JSON.parse(JSON.stringify(store.DEFAULTS))); localStorage._d = {}; }
const keys = () => items().filter((i) => i.type !== 'note').map((i) => i.key);

test('the schema is well formed, its keys are settings the store has, and none of them is a secret', () => {
  const ks = keys();
  assert.ok(ks.length >= 20);
  assert.strictEqual(new Set(ks).size, ks.length, 'each key once');
  ks.forEach((k) => assert.ok(k in store.DEFAULTS, k + ' is a stored setting'));
  // (hourlyVibe, the chime, has "url" in it by chance: "ho-url-y")
  ks.forEach((k) => assert.ok(!/key|token|secret|cookie|url/i.test(k.replace(/^hourly/, '')), k + ' looks like a secret'));
  ['geminiKey', 'claudeKey', 'openaiKey', 'mapsKey', 'graphhopperKey', 'myGeminiCookies', 'relayUrl', 'places', 'profile', 'ratings', 'widgets', 'contexts', 'power', 'home', 'work']
    .forEach((k) => assert.ok(ks.indexOf(k) < 0, k + ' stays on the face'));
  items().forEach((it) => {
    assert.ok(['toggle', 'choice', 'number', 'text', 'note'].indexOf(it.type) >= 0, it.type);
    if (it.type === 'note') return;
    const def = store.DEFAULTS[it.key];
    if (it.type === 'toggle') assert.strictEqual(typeof def, 'boolean', it.key);
    if (it.type === 'number') { assert.strictEqual(typeof def, 'number', it.key); assert.ok(def >= it.min && def <= it.max, it.key); }
    if (it.type === 'text') { assert.strictEqual(typeof def, 'string', it.key); assert.ok(it.max > 0); }
    if (it.type === 'choice') assert.ok(it.options.some((o) => o[0] === def), it.key + ': its default is an option');
    if (it.if) assert.ok(keys().indexOf(it.if.key) >= 0, 'if names a key in the schema');
  });
  assert.ok(!/AIza|sk-|PSID/.test(JSON.stringify(rs.SCHEMA)));
  assert.deepStrictEqual(items().find((i) => i.key === 'apiSource').options.map((o) => o[1]), ['Auto', 'Watch Hub', 'My own keys']);
});

test('values are exactly the schema keys, and never a secret', () => {
  fresh();
  store.set({ geminiKey: 'AIzaSECRET', myGeminiCookies: '__Secure-1PSID=x', relayUrl: 'https://example.invalid/secret' });
  const v = rs.values();
  assert.deepStrictEqual(Object.keys(v).sort(), keys().sort());
  assert.ok(!/SECRET|PSID|example/.test(JSON.stringify(rs.handle({ t: 'get', have: '' }))));
  assert.match(rs.vh(), /^[0-9a-f]{8}$/);
});

test('vh changes when a value changes, and only then', () => {
  fresh();
  const a = rs.vh();
  store.set({ ratings: { weather: 3 } });
  assert.strictEqual(rs.vh(), a, 'not in the schema: same hash');
  store.set({ stepGoal: 9000 });
  const b = rs.vh();
  assert.notStrictEqual(b, a);
  store.set({ stepGoal: store.DEFAULTS.stepGoal });
  assert.strictEqual(rs.vh(), a);
});

test('get: the schema only when Billy has another version of it', () => {
  const full = rs.handle({ t: 'get', have: '' });
  assert.strictEqual(full.t, 'settings');
  assert.strictEqual(full.sv, rs.sv);
  assert.deepStrictEqual(full.schema, rs.SCHEMA);
  assert.deepStrictEqual(full.values, rs.values());
  assert.strictEqual(full.vh, rs.vh());
  const same = rs.handle({ t: 'get', have: rs.sv });
  assert.ok(!('schema' in same));
  assert.ok(!('ok' in same) && !('bad' in same));
  assert.ok(rs.handle({ t: 'get', have: 'old' }).schema);
  assert.strictEqual(rs.handle({ t: 'nope' }), null);
  assert.strictEqual(rs.handle(null), null);
});

test('set: each key checked against the schema; good ones applied, bad ones named', () => {
  fresh();
  const applied = [];
  rs.init((patch) => { applied.push(patch); store.set(patch); });
  const r = rs.handle({ t: 'set', values: {
    anim: false,                 // toggle: ok
    vibe: 'false',               // toggle as text: bad
    clockFont: 'serif',          // choice: ok
    units: 'furlongs',           // not an option: bad
    hourFormat: 24,              // the store keeps '24' (a string): same option
    stepGoal: 12345,             // snapped to the 500 step
    worldOffset: 5.3,            // snapped to the half hour
    workStart: 30,               // over the max: bad
    agentDailyLimit: -1,         // under the min: bad
    runLoopKm: NaN,              // bad
    worldName: '  Londonderry  ', // trimmed, then cut to 7
    worldZone: 42,               // not text: bad
    nonsense: true,              // no such setting: bad
    geminiKey: 'AIza-stolen',    // a secret: never
    myGeminiCookies: 'x',
    relayUrl: 'https://evil.invalid',
    ratings: {},
    contexts: { ski: false },
  } });
  assert.strictEqual(r.t, 'settings');
  assert.deepStrictEqual(r.ok.sort(), ['anim', 'clockFont', 'hourFormat', 'stepGoal', 'worldName', 'worldOffset'].sort());
  assert.deepStrictEqual(r.bad.sort(), ['vibe', 'units', 'workStart', 'agentDailyLimit', 'runLoopKm', 'worldZone', 'nonsense', 'geminiKey', 'myGeminiCookies', 'relayUrl', 'ratings', 'contexts'].sort());
  assert.ok(!('schema' in r));
  assert.strictEqual(applied.length, 1, 'one save for the lot');
  assert.deepStrictEqual(Object.keys(applied[0]).sort(), r.ok.slice().sort());
  const s = store.get();
  assert.strictEqual(s.anim, false);
  assert.strictEqual(s.vibe, true);
  assert.strictEqual(s.clockFont, 'serif');
  assert.strictEqual(s.units, 'auto');
  assert.strictEqual(s.hourFormat, '24');
  assert.strictEqual(s.stepGoal, 12500);
  assert.strictEqual(s.worldOffset, 5.5);
  assert.strictEqual(s.worldName, 'Londond');
  assert.strictEqual(s.workStart, 8);
  assert.strictEqual(s.geminiKey, '');
  assert.strictEqual(s.relayUrl, store.DEFAULTS.relayUrl);
  assert.strictEqual(s.contexts.ski, true);
  assert.deepStrictEqual(r.values, rs.values());
  assert.strictEqual(r.vh, rs.vh());
});

test('set with nothing valid saves nothing', () => {
  const applied = [];
  rs.init((patch) => applied.push(patch));
  const r = rs.handle({ t: 'set', values: { claudeKey: 'sk-ant-x', __proto__: { anim: true } } });
  assert.deepStrictEqual(r.ok, []);
  assert.deepStrictEqual(r.bad, ['claudeKey']);
  assert.strictEqual(applied.length, 0);
  assert.deepStrictEqual(rs.handle({ t: 'set' }).ok, []);
  assert.deepStrictEqual(rs.handle({ t: 'set', values: ['anim'] }).ok, []);
  rs.init((patch) => store.set(patch));
});

// ---- through companion.js, as Billy sees it ----------------------------------------------------
let out = [];
function reset() { fresh(); out = []; companion.init((m) => out.push(m)); companion._gap(0); companion._forgetHi(); }
function gather(kind) {
  const byId = {};
  out.filter((m) => m.cxKind === kind).forEach((m) => { (byId[m.cxId] = byId[m.cxId] || [])[m.cxPart] = m.cxText; });
  return Object.keys(byId).map((id) => JSON.parse(byId[id].join('')));
}
let billyId = 5000;
function fromBilly(kind, obj, id) {
  const parts = companion._cut(JSON.stringify(obj), 400);
  const n = id || ++billyId;
  parts.map((t, i) => ({ cmd: CMD.IN, cxKind: kind, cxId: n, cxPart: i, cxOf: parts.length, cxText: t })).reverse().forEach((m) => companion.onMessage(m));
}
function helloBack() {
  const h = out.filter((m) => m.cxKind === KIND.HELLO).pop();
  fromBilly(KIND.HELLO_BACK, { version: '1.0', gemini: 'off', allowed: false }, h ? h.cxId : 1);
}

test('no Billy: nothing about settings goes out', async () => {
  reset();
  assert.strictEqual(companion.settingsSaved(), false, 'Billy never seen: nothing sent after a save');
  assert.strictEqual(gather(KIND.SETTINGS).length, 0);
  companion.onMessage({ cmd: CMD.IN, cxKind: KIND.HELLO_BACK, cxId: 0, cxPart: 0, cxOf: 2, cxText: '{' });   // half a hello: nothing
  assert.strictEqual(out.length, 0);
});

test('Billy answers the hello: the face says hi once, answers get and set, and tells Billy about saves', async () => {
  reset();
  const p = companion.hello();
  helloBack();
  await p;
  let got = gather(KIND.SETTINGS);
  assert.deepStrictEqual(got, [{ t: 'hi', sv: rs.sv, vh: rs.vh() }]);
  companion.hello(); helloBack();
  assert.strictEqual(gather(KIND.SETTINGS).length, 1, 'one hi a run while Billy stays');

  out = [];
  fromBilly(KIND.SETTINGS, { t: 'get', have: '' });
  got = gather(KIND.SETTINGS);
  assert.strictEqual(got.length, 1);
  assert.deepStrictEqual(got[0].schema, rs.SCHEMA, 'the schema, in parts, back whole');
  assert.ok(out.filter((m) => m.cxKind === KIND.SETTINGS).length > 1);
  out.forEach((m) => { assert.strictEqual(m.cmd, CMD.OUT); assert.ok(Buffer.byteLength(m.cxText, 'utf8') <= 400); });

  out = [];
  fromBilly(KIND.SETTINGS, { t: 'set', values: { idleCards: 'both', mapsKey: 'AIza' } });
  got = gather(KIND.SETTINGS);
  assert.deepStrictEqual([got[0].ok, got[0].bad], [['idleCards'], ['mapsKey']]);
  assert.strictEqual(store.get().idleCards, 'both');
  assert.strictEqual(store.get().mapsKey, '');

  out = [];
  assert.strictEqual(companion.settingsSaved(), false, 'Billy already has these values');
  store.set({ hourlyVibe: 'half' });
  assert.strictEqual(companion.settingsSaved(), true);
  got = gather(KIND.SETTINGS);
  assert.strictEqual(got.length, 1);
  assert.strictEqual(got[0].t, 'settings');
  assert.strictEqual(got[0].values.hourlyVibe, 'half');
  assert.ok(!('schema' in got[0]) && !('ok' in got[0]));
});

test('parts of a long settings message are spaced out for the watch', async () => {
  reset();
  companion._gap(5);
  companion.init((m, g, o) => { out.push(m); if (o && o.done) o.done(); });
  const p = companion.hello(); helloBack(); await p;
  await new Promise((r) => setTimeout(r, 30));
  out = [];
  fromBilly(KIND.SETTINGS, { t: 'get', have: '' });
  assert.strictEqual(out.length, 1, 'the first part at once');
  await new Promise((r) => setTimeout(r, 400));
  assert.deepStrictEqual(gather(KIND.SETTINGS)[0].schema, rs.SCHEMA);
  companion._gap(0);
});
