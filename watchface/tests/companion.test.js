// Billy Companion asks your Gemini for the face, through the watch (companion.js, mygemini.js).
global.localStorage = { _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
const test = require('node:test');
const assert = require('node:assert');
const store = require('../src/pkjs/store');
const companion = require('../src/pkjs/companion');
const mygemini = require('../src/pkjs/mygemini');

const { KIND, CMD } = companion;

// A fake watch + Companion: collects what the face sends, and can answer.
let out = [];
function reset() { localStorage._d = {}; out = []; companion.init((m) => out.push(m)); companion._gap(0); }
function gather(kind) {
  const ms = out.filter((m) => m.cxKind === kind);
  const byId = {};
  ms.forEach((m) => { (byId[m.cxId] = byId[m.cxId] || [])[m.cxPart] = m.cxText; });
  return Object.keys(byId).map((id) => ({ id: +id, obj: JSON.parse(byId[id].join('')) }));
}
function reply(kind, id, obj, partSize) {
  const text = JSON.stringify(obj);
  const parts = companion._cut(text, partSize || 400);
  // arrive out of order, to be sure they're put back together by number
  parts.map((t, i) => ({ cmd: CMD.IN, cxKind: kind, cxId: id, cxPart: i, cxOf: parts.length, cxText: t }))
    .reverse().forEach((m) => companion.onMessage(m));
}
function helloBack(fields) {
  const h = gather(KIND.HELLO).pop();
  reply(KIND.HELLO_BACK, h ? h.id : 1, Object.assign({ version: '0.9', gemini: 'working', allowed: true }, fields || {}));
}

test('parts are at most 400 bytes and never split a character', () => {
  const s = 'é'.repeat(300) + '😀'.repeat(150) + 'abc';
  const parts = companion._cut(s, 400);
  parts.forEach((p) => assert.ok(Buffer.byteLength(p, 'utf8') <= 400));
  assert.equal(parts.join(''), s);
  parts.forEach((p) => assert.ok(!/[\uD800-\uDBFF]$/.test(p), 'no half emoji at the end of a part'));
});

test('nobody there: Gemini through Companion is off and nothing breaks', () => {
  reset();
  assert.equal(companion.gemini(), false);
  assert.equal(companion.status().state, 'absent');
  assert.equal(mygemini.enabled(), false);
  assert.equal(mygemini.status().state, 'off');
});

test('hello: Companion answers, and the face can use your Gemini through it', async () => {
  reset();
  const p = companion.hello();
  const h = gather(KIND.HELLO);
  assert.equal(h.length, 1);
  assert.equal(out[0].cmd, CMD.OUT);
  helloBack();
  const info = await p;
  assert.equal(info.gemini, 'working');
  assert.equal(companion.gemini(), true);
  assert.equal(mygemini.enabled(), true);
  assert.equal(mygemini.status().via, 'companion');
});

test('Companion signed in but not allowed to share with the face: not used', async () => {
  reset();
  const p = companion.hello();
  helloBack({ allowed: false });
  await p;
  assert.equal(companion.gemini(), false);
  assert.equal(companion.status().state, 'not_allowed');
  assert.equal(mygemini.enabled(), false);
});

test('a question goes out in parts and the answer comes back whole', async () => {
  reset();
  const p0 = companion.hello(); helloBack(); await p0;
  out = [];
  const q = 'What is in my email? ' + 'x'.repeat(1500);
  const asking = mygemini.ask(q, { full: true });
  const sent = gather(KIND.ASK);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].obj.q, q);
  assert.ok(out.filter((m) => m.cxKind === KIND.ASK).length >= 4, 'a long question goes in several parts');
  companion.onMessage({ cmd: CMD.IN, cxKind: KIND.ACK, cxId: sent[0].id, cxPart: 0, cxOf: 1 });
  reply(KIND.ANSWER, sent[0].id, { text: 'Your REI order ships today. ' + 'y'.repeat(2000) }, 100);
  const r = await asking;
  assert.match(r.text, /^Your REI order ships today/);
  assert.equal(r.via, 'companion');
});

test("Companion's error is passed on when there are no cookies to fall back on", async () => {
  reset();
  const p0 = companion.hello(); helloBack(); await p0;
  out = [];
  const asking = mygemini.ask('hi');
  const sent = gather(KIND.ASK);
  reply(KIND.ANSWER, sent[0].id, { error: 'Your Gemini account link needs you to sign in again in Billy Companion' });
  await assert.rejects(asking, /sign in again in Billy Companion/);
  assert.match(companion.status().lastError, /sign in again/);
});

test("messages for Companion that the watch sends out are not taken as answers", () => {
  reset();
  assert.equal(companion.onMessage({ cmd: 42, cxKind: KIND.ASK, cxId: 5, cxPart: 0, cxOf: 1, cxText: '{}' }), false);
});

test('an old hello is asked again on the beat; a fresh one is not', async () => {
  reset();
  const p0 = companion.hello(); helloBack(); await p0;
  out = [];
  companion.refresh(Date.now());
  assert.equal(gather(KIND.HELLO).length, 0);
  companion.refresh(Date.now() + 11 * 60000);
  assert.equal(gather(KIND.HELLO).length, 1);
  helloBack();
});

test('the pasted-cookie link still works on its own when Companion is absent', () => {
  reset();
  store.set({ myGemini: true, myGeminiCookies: '__Secure-1PSID=abc; __Secure-1PSIDTS=def' });
  assert.equal(mygemini.enabled(), true);
  assert.equal(mygemini.status().state, 'working');
  assert.notEqual(mygemini.status().via, 'companion');
});

test('parts go one at a time once the watch is heard passing them on; the check says how far they got', async () => {
  reset();
  companion._reset();
  companion._gap(5);
  const sent = [];
  companion.init((m, g, o) => { sent.push(m); if (o && o.done) o.done(); });
  assert.equal(companion.check().broken, 'sent');
  companion.hello();
  assert.equal(companion.check().broken, 'up', 'the watch took it, and nothing was heard going on');
  const up = (m) => companion.onMessage(Object.assign({}, m, { cmd: CMD.UP }));
  up(sent[0]);
  assert.equal(companion.check().broken, 'heard');
  assert.match(companion.check().why, /Billy Companion/);
  helloBack();   // Billy answers; the face says hi, then its settings when asked
  assert.equal(companion.check().broken, null);
  const before = sent.length;
  companion.onMessage({ cmd: CMD.IN, cxKind: KIND.SETTINGS, cxId: 99, cxPart: 0, cxOf: 1, cxText: JSON.stringify({ t: 'get', have: '' }) });
  // Nothing more goes until the watch has passed on what's on its way.
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(sent.length, before);
  let last = before - 1, n = 0;
  while (n++ < 200) { up(sent[last]); if (sent.length - 1 === last) break; last = sent.length - 1; }
  const mine = sent.filter((m) => m.cxKind === KIND.SETTINGS && m.cxOf > 1);
  assert.ok(mine.length > 4, 'the settings, more parts than the watch holds');
  assert.deepStrictEqual(mine.map((m) => m.cxPart), mine.map((m, i) => i));
  assert.equal(mine.length, mine[0].cxOf, 'each once');
  assert.ok(!JSON.stringify(companion.check()).includes('schema'), 'times and counts only');
  companion._gap(0); companion._reset(); reset();
});

test('a long question over a slow link: the wait for Billy starts when its last part has gone', async (t) => {
  reset();
  companion._reset();
  const p0 = companion.hello(); helloBack(); await p0;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  companion._gap(250);
  const parts = [];
  companion.init((m, g, o) => { parts.push(m); setTimeout(() => o.done(), 3000); });   // 3 seconds a part
  let r = null, err = null;
  const asking = companion.ask('x'.repeat(8000)).then((a) => { r = a; }, (e) => { err = e; });
  for (let i = 0; i < 80; i++) t.mock.timers.tick(1000);
  assert.equal(parts.length, parts[0].cxOf, 'all of it went');
  assert.ok(parts.length >= 20);
  await Promise.resolve();
  assert.equal(err, null, 'over a minute on the way, and still waiting');
  companion.onMessage({ cmd: CMD.IN, cxKind: KIND.ACK, cxId: parts[0].cxId, cxPart: 0, cxOf: 1 });
  reply(KIND.ANSWER, parts[0].cxId, { text: '{"cards":[]}' });
  await asking;
  assert.equal(r.text, '{"cards":[]}');
  companion._gap(0); companion._reset(); reset();
});
