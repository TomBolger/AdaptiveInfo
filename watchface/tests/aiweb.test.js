// Your Gemini account first: the face's background writing goes to your own Gemini account (free),
// with your API key or Watch Hub only as the fallback; Watch Hub never gets the private version.
global.localStorage = { _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
const test = require('node:test');
const assert = require('node:assert');
global.Pebble = { addEventListener: () => {}, sendAppMessage: (m, ok) => { setImmediate(ok); }, getActiveWatchInfo: () => ({ platform: 'gabbro' }) };

const net = require('../src/pkjs/net');
const store = require('../src/pkjs/store');
const agent = require('../src/pkjs/agent');
const mygemini = require('../src/pkjs/mygemini');

const HUB = 'https://hub.example';
const sent = [];
let reply = () => ({ json: {} });
net.request = (method, url, opts) => {
  opts = opts || {};
  sent.push({ method, url, body: String(opts.body || '') });
  if (method === 'GET' && /\/models\?/.test(url)) {
    return Promise.resolve({ status: 200, text: JSON.stringify({ models: [{ name: 'models/gemini-3-flash', supportedGenerationMethods: ['generateContent'] }] }) });
  }
  const r = reply(url, opts);
  return Promise.resolve({ status: r.status || 200, text: JSON.stringify(r.json), headers: '' });
};
const apiSays = (text) => ({ json: { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] } });

// Your Gemini account, as mygemini.js presents it.
let account = { working: true, answer: () => Promise.resolve({ text: '{"from":"account"}' }) };
const asked = [];
mygemini.enabled = () => account.working;
mygemini.status = () => ({ state: account.working ? 'working' : 'off' });
mygemini.ask = (q) => { asked.push(q); return account.answer(q); };

function fresh(over) {
  localStorage._d = {};
  sent.length = 0; asked.length = 0;
  account = Object.assign({ working: true, answer: () => Promise.resolve({ text: '{"from":"account"}' }) }, over || {});
  reply = () => apiSays('{"from":"api"}');
  store.set({ geminiKey: 'k-own', claudeKey: '', openaiKey: '', agentProvider: 'auto', aiAccountFirst: true, apiSource: 'own' });
  agent.setHub(null);
  agent.unpause();
}

test('background writing goes to your Gemini account first, and costs no API call', async () => {
  fresh();
  const j = await agent.ask('SYS', 'PROMPT', { purpose: 'screen' });
  assert.deepEqual(j, { from: 'account' });
  assert.equal(asked.length, 1);
  assert.ok(asked[0].indexOf('SYS') >= 0 && asked[0].indexOf('PROMPT') >= 0);
  assert.equal(sent.filter((r) => /generateContent/.test(r.url)).length, 0);
  assert.equal(agent.webUsage().ok, 1);
});

test('the chat and the shake menu stay on the API', async () => {
  fresh();
  assert.equal(agent.webFirst('chat'), false);
  assert.equal(agent.webFirst('menu'), false);
  const j = await agent.ask('SYS', 'PROMPT', { purpose: 'menu' });
  assert.deepEqual(j, { from: 'api' });
  assert.equal(asked.length, 0);
});

test('when the account fails, your key answers, and the account rests for a while', async () => {
  fresh({ answer: () => Promise.reject(new Error('signed_out')) });
  const j = await agent.ask('SYS', 'PROMPT', { purpose: 'fit' });
  assert.deepEqual(j, { from: 'api' });
  assert.equal(agent.webFirst('fit'), false, 'resting after a failure');
});

test('an answer without JSON falls back too', async () => {
  fresh({ answer: () => Promise.resolve({ text: 'Sure! Here are some cards.' }) });
  assert.deepEqual(await agent.ask('SYS', 'PROMPT', { purpose: 'list' }), { from: 'api' });
});

test('turned off, or signed out: straight to the API', async () => {
  fresh();
  store.set({ aiAccountFirst: false });
  assert.deepEqual(await agent.ask('SYS', 'PROMPT', { purpose: 'screen' }), { from: 'api' });
  fresh({ working: false });
  assert.deepEqual(await agent.ask('SYS', 'PROMPT', { purpose: 'screen' }), { from: 'api' });
  assert.equal(asked.length, 0);
});

test('a busy day: past the daily count, the API answers', async () => {
  fresh();
  localStorage.setItem('ai.agent.web', JSON.stringify({ day: (() => { const d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); })(), n: 200, ok: 200, fail: 0 }));
  assert.equal(agent.webFirst('screen'), false);
});

test('no key and no hub: your Gemini account alone can still write', async () => {
  fresh();
  store.set({ geminiKey: '' });
  assert.equal(agent.ready(), false);
  assert.equal(agent.canAsk('screen'), true);
  assert.deepEqual(await agent.ask('SYS', 'PROMPT', { purpose: 'screen' }), { from: 'account' });
  account.answer = () => Promise.reject(new Error('down'));
  store.setJson('ai.agent.webpause', 0);
  await assert.rejects(agent.ask('SYS', 'PROMPT', { purpose: 'screen' }));
});

test('on Watch Hub: the private prompt goes only to your account; the hub gets the labels version', async () => {
  fresh({ answer: () => Promise.reject(new Error('down')) });
  store.set({ geminiKey: '', apiSource: 'hub' });
  agent.setHub({ url: HUB, token: 'hd_test' });
  agent.unpause();
  assert.equal(agent.hosted(), true);
  reply = () => apiSays('{"from":"hub"}');
  const j = await agent.ask('SYS', 'PRIVATE: dentist with Dr. Quixotl', { purpose: 'screen', private: true, onHub: () => 'LABELS: [event 1]' });
  assert.deepEqual(j, { from: 'hub' });
  const hubBodies = sent.filter((r) => r.url.indexOf(HUB) === 0).map((r) => r.body).join(' ');
  assert.ok(hubBodies.indexOf('LABELS') >= 0);
  assert.equal(hubBodies.indexOf('Quixotl'), -1, 'nothing private reached Watch Hub');
  // Without a labels version, a private prompt never falls back to the hub.
  store.setJson('ai.agent.webpause', 0);
  sent.length = 0;
  await assert.rejects(agent.ask('SYS', 'PRIVATE: Quixotl', { purpose: 'screen', private: true }));
  assert.equal(sent.filter((r) => r.url.indexOf(HUB) === 0).length, 0);
});
