// Hosted AI: Watch Hub's Gemini, for people without a key of their own (agent.js provider 'hub').
// Private things never go to it, only labels (privacy.js); its link comes from Billy Companion.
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

// Requests that go out through XMLHttpRequest directly (weather and the like): recorded, then dropped.
const wire = [];
global.XMLHttpRequest = function () {
  let url = '';
  this.open = (m, u) => { url = u; };
  this.setRequestHeader = () => {};
  this.send = (body) => { wire.push({ url, body: String(body || '') }); setImmediate(() => this.onerror && this.onerror()); };
};

const net = require('../src/pkjs/net');
const store = require('../src/pkjs/store');
const agent = require('../src/pkjs/agent');
const mygemini = require('../src/pkjs/mygemini');
const google = require('../src/pkjs/google');
const companion = require('../src/pkjs/companion');
const privacy = require('../src/pkjs/privacy');
const fit = require('../src/pkjs/fit');
const measure = require('../src/pkjs/measure');
const packer = require('../src/pkjs/pack');
const composer = require('../src/pkjs/composer');
const notes = require('../src/pkjs/notes');
const talk = require('../src/pkjs/talk');
const K = require('../src/pkjs/knowledge');

const HUB = 'https://hub.example';
const TOKEN = 'hd_device7f3a';
// Private words that must never reach the hub: an email item, a calendar event, a note, a place.
const SECRETS = ['Zorblax', 'zorblax', 'Quixotl', 'quixotl', 'Vexmorrow', 'vexmorrow', 'Plimsoll', 'Krandleberry', 'Gloopford'];
function leaks(text) { return SECRETS.filter((s) => String(text).indexOf(s) >= 0); }

// Your Gemini account (through Billy Companion), stubbed: questions are recorded and answered.
const asked = [];
let gemAnswer = () => 'nothing';
mygemini.enabled = () => !!store.get().myGemini;
mygemini.status = () => ({ state: store.get().myGemini ? 'working' : 'off' });
mygemini.ask = (q) => { asked.push(q); return Promise.resolve({ text: gemAnswer(q) }); };

// The hub (and anything else through net.request): recorded, answered by `reply`.
const sent = [];
let reply = () => ({ status: 200, json: {} });
net.request = (method, url, opts) => {
  opts = opts || {};
  sent.push({ method, url, headers: opts.headers || {}, body: String(opts.body || '') });
  if (method === 'GET' && /\/models\?/.test(url)) {
    return Promise.resolve({ status: 200, text: JSON.stringify({ models: [{ name: 'models/gemini-3-flash', supportedGenerationMethods: ['generateContent'] }] }) });
  }
  const r = reply(url, opts);
  return Promise.resolve({ status: r.status || 200, text: typeof r.text === 'string' ? r.text : JSON.stringify(r.json), headers: '' });
};
function geminiSays(text) { return { json: { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] } }; }
function hubCalls() { return sent.filter((r) => r.url.indexOf(HUB) === 0); }
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0));

function noKeys() { store.set({ geminiKey: '', claudeKey: '', openaiKey: '', agentProvider: 'auto' }); }
function link() { agent.setHub({ url: HUB, token: TOKEN }); agent.unpause(); }

test('(a) Watch Hub answers only without a key of your own; your key always wins', () => {
  noKeys();
  agent.setHub(null);
  assert.equal(agent.provider(), null);
  assert.equal(agent.hosted(), false);
  link();
  assert.equal(agent.provider(), 'hub');
  assert.equal(agent.hosted(), true);
  assert.equal(agent.name(), 'Watch Hub');
  store.set({ claudeKey: 'sk-a' });
  assert.equal(agent.provider(), 'claude', 'BYOK wins');
  assert.equal(agent.hosted(), false);
  store.set({ agentProvider: 'gemini' });          // chosen without its key: still your other key, not the hub
  assert.equal(agent.provider(), 'claude');
  store.set({ agentProvider: 'hub' });             // chosen outright
  assert.equal(agent.provider(), 'hub');
  noKeys();
  // The link is kept apart from the settings, and settings show only its host.
  assert.ok(!JSON.stringify(store.get()).includes(TOKEN));
  assert.deepEqual(agent.hubStatus(), { linked: true, host: 'hub.example', active: true });
  assert.ok(!JSON.stringify(agent.hubStatus()).includes(TOKEN));
});

test('Billy Companion\'s hello links Watch Hub; a hello without it unlinks; no hello keeps it', () => {
  noKeys();
  agent.setHub(null);
  companion.init(() => {});
  function helloBack(fields) {
    const text = JSON.stringify(Object.assign({ v: 1, version: '1.0', gemini: 'working', allowed: true }, fields));
    const parts = companion._cut(text, 400);
    parts.forEach((t, i) => companion.onMessage({ cmd: companion.CMD.IN, cxKind: companion.KIND.HELLO_BACK, cxId: 5, cxPart: i, cxOf: parts.length, cxText: t }));
  }
  helloBack({ hub: { url: HUB + '/', token: TOKEN } });
  assert.deepEqual(agent.hubLink() && [agent.hubLink().url, agent.hubLink().token], [HUB, TOKEN]);
  assert.ok(!JSON.stringify(companion.status()).includes(TOKEN), 'never in Companion\'s status');
  assert.equal(agent.provider(), 'hub');
  // Companion not there (no hello at all): the link stays.
  assert.ok(agent.hubLink());
  helloBack({ hub: { url: 'http://insecure.example', token: 'x' } });
  assert.equal(agent.hubLink(), null, 'not https: no link');
  helloBack({ hub: { url: HUB, token: TOKEN } });
  helloBack({});
  assert.equal(agent.hubLink(), null, 'signed out of Watch Hub (no hub in the hello): unlinked');
  assert.equal(agent.provider(), null);
});

test('(b) requests go to the hub proxy with the device token, never a Google key; models are listed through it', async () => {
  noKeys();
  link();
  localStorage.removeItem('ai.hubAuto');
  sent.length = 0;
  reply = () => geminiSays('{"ok":true}');
  const j = await agent.ask('sys', 'hello', { purpose: 'other' });
  assert.deepEqual(j, { ok: true });
  await tick(5);
  const list = sent.filter((r) => r.method === 'GET');
  assert.equal(list.length, 1);
  assert.equal(list[0].url, HUB + '/p/gemini/v1beta/models?pageSize=200');
  assert.equal(list[0].headers.Authorization, 'Bearer ' + TOKEN);
  const post = sent.filter((r) => r.method === 'POST')[0];
  assert.match(post.url, /^https:\/\/hub\.example\/p\/gemini\/v1beta\/models\/[^/:]+:streamGenerateContent\?alt=sse$/);
  assert.equal(post.headers.Authorization, 'Bearer ' + TOKEN);
  assert.equal(post.headers['x-goog-api-key'], undefined);
  assert.equal(JSON.parse(post.body).systemInstruction.parts[0].text, 'sys');
  // The model the hub lists is picked the same way as with your key.
  assert.equal(agent.geminiModel(true), 'gemini-3-flash');
  assert.equal(agent.using().main, 'gemini-3-flash');
  assert.ok(!sent.some((r) => r.url.indexOf('generativelanguage.googleapis.com') >= 0), 'nothing straight to Google');
});

test('(g) out of Watch Hub credits: AI pauses, and says so', async () => {
  noKeys();
  link();
  reply = () => ({ status: 402, json: { error: { code: 402, status: 'CREDITS', message: 'Out of credit' } } });
  await assert.rejects(agent.ask('sys', 'x', {}), /Watch Hub credits ran out/);
  const z = agent.paused();
  assert.ok(z && z.billing && z.credits, 'paused like a key out of credit');
  assert.equal(z.why, 'Your Watch Hub credits ran out');
  const before = hubCalls().length;
  await assert.rejects(agent.ask('sys', 'x', {}), /Watch Hub credits ran out/);
  assert.equal(hubCalls().length, before, 'no more calls while paused');
  // A new link (a new device token from Companion) is asked at once.
  agent.setHub({ url: HUB, token: TOKEN + '2' });
  assert.equal(agent.paused(), null);
  link();
});

// ---- the face itself, on Watch Hub ----
const idx = require('../src/pkjs/index');
const C = require('../src/pkjs/compose');
const P = require('../src/pkjs/protocol');
const NOW = Date.now(), H = 3600000;
const MAIL = { about: 'package:zorblax-order', title: 'Zorblax parcel arrives', detail: 'Signed for by Quixotl at the door before 8pm today, or it goes back to the depot', importance: 4,
               until: NOW + 10 * H, src: 'gmail', source: 'gemini', pass: 'mail',
               lines: ['Zorblax parcel', 'Zorblax parcel by 8pm', 'Zorblax parcel: Quixotl signs by 8pm', 'Zorblax parcel arrives today: Quixotl signs for it at the door by 8pm, or back it goes'] };
const EVENT = { id: 'e1', title: 'Dentist with Vexmorrow', start: NOW + 2 * H, end: NOW + 3 * H, location: '88 Plimsoll Rd' };
function data(extra) {
  return Object.assign({ ctx: P.CTX.IDLE, now: NOW, platform: 'gabbro', ratings: {}, events: [EVENT], weather: null, read: [], idleCards: 'both',
                         fitOn: true, fitCache: idx._S.fits || {}, knowledge: [MAIL] }, extra || {});
}

function hostedFace() {
  noKeys();
  link();
  store.set({ myGemini: true, profile: 'Krandleberry pie fan', composer: true });
  notes.add('Krandleberry pie every Sunday');
  store.setJson('ai.gem.kb', { rev: 'g1', items: [MAIL, Object.assign({}, MAIL, { about: 'trip:quixotl-visit', title: 'Quixotl visit in February', until: NOW + 30 * 86400000, time: NOW + 20 * 86400000 })],
                               notes: [{ id: 'n1', text: 'Krandleberry pie lover' }], at: NOW });
}

test('private cards are marked where they are built; public ones are not', () => {
  const cands = C.build(data({ weather: { temp: 4, text: 'Cloudy', icon: 1, wx: 1, hours: [] } }));
  const know = cands.find((c) => c.about === MAIL.about), next = cands.find((c) => c.rate === 'next'), wx = cands.find((c) => c.rate === 'weather');
  assert.ok(know && know.priv, 'an email item');
  assert.deepEqual(know.lines, MAIL.lines, 'with its lines');
  assert.ok(next && next.priv, 'a calendar event');
  assert.ok(wx && !wx.priv, 'the weather is public');
  assert.ok(privacy.isPublic({ rate: 'sig.tide' }) && !privacy.isPublic({ rate: 'sig.parked' }) && !privacy.isPublic({ rate: 'sig.somethingNew' }));
  assert.ok(!privacy.isPublic({ rate: 'brandNewKind' }), 'a new kind of card starts private');
  // The weather card that takes in a private card's words is private from then on.
  const merged = C.mergeRelated([Object.assign({}, wx, { title: '4° Fog' }), { rate: 'know.event', title: 'Fog walk with Vexmorrow', body: '', prio: 5, priv: true }]);
  assert.equal(merged.length, 1);
  assert.ok(merged[0].priv);
});

test('(c) the composer on Watch Hub sees private cards as labels only, and its answer keeps their own words', async () => {
  hostedFace();
  sent.length = 0;
  const d = data();
  const cands = C.build(d);
  reply = (url, opts) => {
    const text = JSON.parse(opts.body).contents[0].parts[0].text;
    const refs = [...text.matchAll(/- ref "([^"]+)"/g)].map((m) => m[1]);
    const priv = refs.filter((r) => /^p\d+$/.test(r));
    return geminiSays(JSON.stringify({ situation: 'Quiet evening', color: 'purple', cards: refs.map((r, i) => ({ ref: r, score: 9 - i, title: 'Made up words', line: 'Made up line' }))
      .concat([{ score: 5, own: { title: 'About ' + priv[0], body: 'mentions a private card' } }, { score: 4, own: { title: 'Clear evening', body: 'A calm night ahead, nothing to rush for' } }]) }));
  };
  idx._planState().plan = null; idx._planState().busy = false; idx._planState().lastTry = 0;
  idx._maybePlan(d, cands);
  await tick(30);
  hubCalls().forEach((r) => assert.deepEqual(leaks(r.body), [], 'nothing private in any call: ' + r.url));
  const calls = hubCalls().filter((r) => r.method === 'POST' && /^You score and write/.test(JSON.parse(r.body).systemInstruction.parts[0].text));
  assert.equal(calls.length, 1, 'one plan asked of the hub');
  assert.deepEqual(leaks(calls[0].body), [], 'no private words in the plan request');
  const text = JSON.parse(calls[0].body).contents[0].parts[0].text;
  assert.ok(!/know:|event:/.test(text), 'not even in refs');
  assert.match(text, /- ref "p1": private \w+ card \(usefulness/);
  assert.match(text, /its words come in 16, 30, 60, 120 characters/);
  assert.ok(!/About the wearer/.test(text));
  wire.forEach((r) => assert.deepEqual(leaks(r.body), [], r.url));
  const plan = idx._planState().plan;
  assert.ok(plan && plan.hub, 'a plan, marked as made on the hub');
  const know = plan.cards.find((p) => p.ref === composer.ref(cands.find((c) => c.about === MAIL.about)));
  assert.ok(know, 'labels map back to the cards\' own refs');
  assert.equal(know.title, undefined, 'a private card keeps its own words');
  assert.ok(!plan.cards.some((p) => p.own && /p\d/.test(p.own.title)), 'a card of its own naming a private one is dropped');
  assert.ok(plan.cards.some((p) => p.own && p.own.title === 'Clear evening'));
  const out = composer.apply(plan, cands, C.card);
  assert.equal(out.find((c) => c.about === MAIL.about).title, cands.find((c) => c.about === MAIL.about).title);
  assert.ok(!out.find((c) => c.rate === 'composer').priv, 'its own cards were written from labels: public');
});

test('(c, f) fit on Watch Hub: private cards are worded on the phone from their lines; only public ones go', async () => {
  hostedFace();
  sent.length = 0;
  reply = (url, opts) => {
    const text = JSON.parse(opts.body).contents[0].parts[0].text;
    const ids = [...text.matchAll(/Card (\d+):/g)].map((m) => +m[1]);
    return geminiSays(JSON.stringify({ cards: ids.map((id) => ({ id, title: 'Calm', words: 'Nothing to rush' })) }));
  };
  idx._S.fits = {}; idx._S.fitTry = 0; idx._S.fitBusy = false; idx._S.fitDue = true;
  const plan = { at: NOW, hub: true, situation: '', color: null, cards: [{ own: { title: 'Clear evening', body: 'A calm night ahead with nothing to rush for, the next thing on is tomorrow morning and the sky stays clear until late', icon: 'moon', about: 'calm' }, score: 9 }] };
  const d = data({ plan, fitCache: {} });
  const layout = C.arrange(d, C.build(d));
  const know = d.pool.find((c) => c.about === MAIL.about);
  assert.ok(know && know.fittable && know.priv);
  idx._maybeFit(d, layout);
  await tick(40);
  hubCalls().forEach((r) => assert.deepEqual(leaks(r.body), [], 'nothing private in ' + r.url));
  // The private card's words: one of its own lines, the longest that reads whole where it is.
  const ref = composer.ref(know);
  const mine = Object.keys(idx._S.fits).filter((k) => k.indexOf('|' + ref + '|') >= 0);
  assert.ok(mine.length, 'worded on the phone');
  const ok = mine.map((k) => idx._S.fits[k]).filter((e) => !e.failed);
  assert.ok(ok.length, 'with a line that fits');
  ok.forEach((e) => assert.ok(MAIL.lines.indexOf(e.body || e.title) >= 0, 'one of its own lines: ' + JSON.stringify(e)));
});

test('(f) fromLines picks the longest line that fits whole, under the card\'s own title', () => {
  const q = { id: 1, ref: 'know:x', z: P.SIZE.S, spots: [{ key: 'k1', col: 0, row: 0 }],
              card: { kind: P.KIND.TEXT, title: 'Parcel', priv: true, lines: ['Today', 'By 8pm at the door', 'Sign for it at the door by 8pm tonight please', 42,
                                                                               'Arrives today and needs a signature at the front door by eight tonight or it goes back to the depot'] } };
  const e = fit.fromLines([q], 'gabbro', NOW).k1;
  assert.ok(!e.failed);
  const fits = (body) => { const m = measure.card({ kind: P.KIND.TEXT, title: 'Parcel', body, items: '' }, P.SIZE.S, 0, 0, 'gabbro'); return m.shown >= packer.FIT_OK && !m.lost.length; };
  assert.ok(fits(e.body), 'it fits');
  q.card.lines.filter((l) => typeof l === 'string' && l.length > e.body.length).forEach((l) => assert.ok(!fits(l), 'a longer one would not: ' + l));
  assert.equal(e.title, '', 'the card keeps its own title');
  const none = fit.fromLines([Object.assign({}, q, { card: Object.assign({}, q.card, { lines: [] }) })], 'gabbro', NOW).k1;
  assert.ok(none.failed, 'no lines: failed, tried again later');
});

test('(c) the shake menu and the chat on Watch Hub: labels and tokens out, real names back on the phone', async () => {
  hostedFace();
  sent.length = 0;
  const sc = { time: 'Thu Dec 17 2026 18:05', ctx: 'drive', why: 'driving to Gloopford Gym', hour: 18, weekday: true, driving: true,
               dest: { name: 'Gloopford Gym', guess: true, why: 'Vexmorrow is there' },
               cards: [{ n: 1, id: 60, rate: 'know.package', title: 'Zorblax parcel', body: 'Quixotl signs', priv: true, cat: 'email' },
                       { n: 2, id: 1, rate: 'weather', title: '4° Cloudy', body: 'Rain from 8pm' }],
               places: [{ name: 'Gloopford Gym', km: 2, ahead: true }, { name: 'Home', km: 9, ahead: true }],
               next: '8pm Dentist with Vexmorrow at 88 Plimsoll Rd', nextAt: NOW + 2 * H, todayAt: [{ start: EVENT.start, end: EVENT.end }],
               event: null, hidden: ['Zorblax parcel'] };
  const out = [], acts = [];
  talk.init({ screen: () => sc, act: (a) => { acts.push(a); return a.go ? 'Route to ' + a.go + '.' : a.remember ? 'Noted: ' + a.remember : ''; }, send: (m) => out.push(m) });
  reply = () => geminiSays(JSON.stringify({ q: 'Going to P1?', icon: 'car', yes: { do: [{ go: 'P1' }, { remember: 'Evenings are often P1' }], say: 'Route to P1' }, no: { say: 'OK' } }));
  talk.prepare();
  await talk.begin();
  assert.equal(out[0].qText, 'Going to Gloopford Gym?', 'the token is the place again, on the watch');
  talk.answer(out[0].qId, true);
  assert.deepEqual(acts, [{ go: 'Gloopford Gym' }, { remember: 'Evenings are often Gloopford Gym' }]);
  const menu = hubCalls().filter((r) => r.method === 'POST');
  assert.equal(menu.length, 1);
  assert.deepEqual(leaks(menu[0].body), []);
  assert.match(menu[0].body, /Rain from 8pm/, 'public cards as they are');
  // The settings chat: a tool call in tokens, the result back without names, the reply with them.
  sent.length = 0;
  acts.length = 0;
  const replies = [
    { candidates: [{ content: { parts: [{ functionCall: { name: 'set_destination', args: { place: 'P1' } } }] } }] },
    geminiSays('Routing you to P1.').json,
    geminiSays('You are welcome.').json
  ];
  reply = () => ({ json: replies.shift() });
  const r = await talk.chat('take me to the gym please', { kind: 'chat' });
  assert.deepEqual(acts, [{ go: 'Gloopford Gym', address: true }]);
  assert.equal(r.reply, 'Routing you to Gloopford Gym.');
  await talk.chat('thanks', { chatId: r.chatId });
  const chatCalls = hubCalls().filter((x) => x.method === 'POST');
  assert.equal(chatCalls.length, 3);
  chatCalls.forEach((x) => assert.deepEqual(leaks(x.body), [], x.body.slice(0, 200)));
  assert.match(chatCalls[2].body, /take me to the gym please/, 'your own words go as you said them');
  assert.match(chatCalls[2].body, /Routing you to P1/, 'and its own earlier reply, as it wrote it');
});

test('(d, e) Gather on Watch Hub: your Gemini account makes the list (with lines); the hub and Google\'s APIs are never asked', async () => {
  hostedFace();
  store.setJson('ai.gem.kb', { rev: null, items: [], notes: [] });
  store.setJson('ai.gem.held', null);
  google.ready = () => true;      // signed in to Google too: still not read on Watch Hub
  let googleRead = 0;
  google.mail = () => { googleRead++; return Promise.resolve([]); };
  google.calendar = () => { googleRead++; return Promise.resolve([]); };
  google.tasks = () => { googleRead++; return Promise.resolve([]); };
  assert.ok(K.status().passes.every((p) => p.via !== 'google'), 'no pass reads Google\'s APIs');
  sent.length = 0;
  asked.length = 0;
  gemAnswer = (q) => /^You turn what someone/.test(q)
    ? JSON.stringify({ items: [{ pass: 'mail', about: 'package:zorblax-order', title: 'Zorblax parcel arrives', detail: 'Quixotl signs by 8pm', source: 'gmail',
                                 until: new Date(NOW + 10 * H).toISOString(), importance: 4, lines: ['Zorblax parcel', 'Zorblax parcel by 8pm', 7, 'x'.repeat(200)] }], notes: [] })
    : 'From Gmail: your Zorblax parcel arrives today, December 17 2026, by 8pm; Quixotl needs to sign for it at the door. Found in Gmail, order 4471.';
  const changed = await K.sync(null, { place: '', situation: 'home' }, 'all');
  assert.ok(changed, 'saved');
  assert.equal(hubCalls().length, 0, 'the hub was not asked');
  assert.equal(googleRead, 0, 'Google\'s APIs were not read');
  const structure = asked.filter((q) => /^You turn what someone/.test(q));
  assert.equal(structure.length, 1, 'your Gemini account made the list');
  assert.match(structure[0], /"lines":\[/);
  const it = K.kb().items.find((x) => x.about === 'package:zorblax-order');
  assert.ok(it, 'merged');
  assert.equal(it.lines[0], 'Zorblax parcel');
  assert.equal(it.lines[1], 'Zorblax parcel by 8pm');
  assert.equal(it.lines.length, 3, 'a line that is not a string is dropped');
  assert.ok(it.lines[2].length <= 120, 'and each is cut to its length');
  // Without your Gemini account there is nothing to ask: Watch Hub never gathers.
  store.set({ myGemini: false });
  assert.equal(K.source(), null);
  assert.equal(K.asker(), null);
  google.ready = () => false;
});

test('(h) with no hub link everything is as before: your key sees what it always saw', async () => {
  agent.setHub(null);
  store.set({ claudeKey: '', openaiKey: '', geminiKey: 'AIza-own', agentProvider: 'auto', myGemini: true, profile: 'Krandleberry pie fan', composer: true });
  store.setJson('ai.gem.kb', { rev: 'g1', items: [MAIL], notes: [{ id: 'n1', text: 'Krandleberry pie lover' }], at: NOW });
  assert.equal(agent.hosted(), false);
  assert.equal(agent.provider(), 'gemini');
  sent.length = 0;
  reply = () => geminiSays('{"cards":[]}');
  const d = data();
  idx._planState().plan = null; idx._planState().busy = false; idx._planState().lastTry = 0;
  idx._maybePlan(d, C.build(d));
  await tick(20);
  const post = sent.filter((r) => r.method === 'POST')[0];
  assert.match(post.url, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\//);
  assert.equal(post.headers['x-goog-api-key'], 'AIza-own');
  assert.equal(post.headers.Authorization, undefined);
  assert.match(post.body, /Zorblax/, 'your own AI sees your items, as before');
  assert.match(post.body, /Krandleberry/, 'and your notes');
  // Gather with your key: Google's APIs read your mail when you're signed in, and no lines are asked for.
  google.ready = () => true;
  assert.ok(K.status().passes.some((p) => p.via === 'google'));
  google.ready = () => false;
  assert.equal(K._structureText(false).indexOf('"lines"'), -1);
});
