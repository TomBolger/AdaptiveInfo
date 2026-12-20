// Your Gemini account as the Collector, when the connector is off or not set up (knowledge.js).
global.localStorage = { _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
const test = require('node:test');
const assert = require('node:assert');
const store = require('../src/pkjs/store');
const mygemini = require('../src/pkjs/mygemini');
const K = require('../src/pkjs/knowledge');

const H = 3600000;
let asked = [];
let answer = '';
mygemini.enabled = () => store.get().myGemini;
mygemini.status = () => ({ state: store.get().myGemini ? 'working' : 'off' });
mygemini.ask = (q) => { asked.push(q); return Promise.resolve({ text: answer }); };

function reset() { localStorage._d = {}; asked = []; }

test('no connector and no Gemini sign-in: nothing to ask', () => {
  reset();
  assert.equal(K.source(), null);
  assert.deepEqual(K.kb().items, []);
});

test('signed in to Gemini with no connector: Gemini is the source', () => {
  reset();
  store.set({ myGemini: true });
  assert.equal(K.source(), 'gemini');
});

test('a connector that is turned off keeps its link, and Gemini answers instead', () => {
  reset();
  store.set({ myGemini: true, relayUrl: 'https://relay.example', relayOn: false });
  store.setJson('ai.relay.connector', 'https://relay.example/mcp/abc');
  store.setJson('ai.relay.kb', { rev: 'r1', items: [{ about: 'x:relay', title: 'From the relay', importance: 3, until: Date.now() + H }], notes: [] });
  assert.equal(K.source(), 'gemini');
  assert.deepEqual(K.kb().items, [], 'the relay\'s items wait while it is off');
  assert.equal(store.getJson('ai.relay.connector', ''), 'https://relay.example/mcp/abc');
  store.set({ relayOn: true });
  assert.equal(K.source(), 'gemini', 'your Gemini account keeps gathering');
  assert.ok(K.inbox(), 'and the relay is an inbox');
  assert.equal(K.kb().items[0].about, 'x:relay', 'whose items join Gemini\'s');
  store.set({ myGemini: false });
  assert.equal(K.source(), 'relay', 'with no Gemini account, the connector alone');
});

test('Gemini\'s answer is read even with words and code fences around it', () => {
  const o = K._extract('Here you go:\n```json\n{"items":[{"about":"package:rei","title":"REI package"}],"notes":[]}\n```\nAnything else?');
  assert.equal(o.items[0].about, 'package:rei');
  assert.equal(K._extract('Sorry, I can\'t help with that.'), null);
});

test('merge: keeps what is still open, ends what is done, clamps windows and adds notes once', () => {
  const now = Date.now();
  const prev = { items: [
    { about: 'bill:power', title: 'Power bill due', importance: 3, until: now + 5 * H },
    { about: 'event:old', title: 'Old', importance: 3, until: now - 1 },
    { about: 'package:rei', title: 'REI', importance: 3, until: now + 9 * H }
  ], notes: [{ id: 'n1', text: 'Skis Crystal most Saturdays' }] };
  const m = K._merge(prev, { items: [
    { about: 'package:rei', done: true, title: 'REI' },
    { about: 'Event: Dentist Visit', title: 'Dentist', detail: 'Bring the new card', until: new Date(now + 30 * 24 * H).toISOString(), importance: 9 },
    { about: '', title: 'Mom\'s birthday', until: 'not a date' },
    { title: '' }
  ], notes: ['skis crystal most saturdays', 'Picks up the kids at 3 on weekdays'] }, now);
  const abouts = m.kb.items.map((i) => i.about).sort();
  assert.deepEqual(abouts, ['bill:power', 'event:dentist-visit', 'note:mom-s-birthday'].sort());
  const dentist = m.kb.items.find((i) => i.about === 'event:dentist-visit');
  assert.equal(dentist.importance, 5);
  assert.ok(dentist.until <= now + 7 * 24 * H, 'a week at most');
  assert.equal(m.kb.items.find((i) => i.about === 'note:mom-s-birthday').until, now + 24 * H, 'no window: a day');
  assert.equal(m.kb.notes.length, 2, 'the same note twice is kept once');
  assert.equal(m.saved, 2);
});

test('the due passes go together in a round, most overdue first; asking for new cards asks for ideas now', async () => {
  reset();
  store.set({ myGemini: true, gatherPace: 'normal' });
  answer = '{"items":[{"about":"package:rei","title":"REI package arrives","detail":"Signature needed","source":"gmail","until":"' +
    new Date(Date.now() + 6 * H).toISOString() + '","importance":4}],"notes":["Works from home on Fridays"]}';
  assert.equal(await K.sync(null, { place: 'Home', situation: 'Home' }, false), true);
  assert.equal(asked.length, 4, 'one round: every pass due');
  assert.match(asked[0], /^@Gmail /, 'email first');
  assert.match(asked[1], /^@Google Calendar /);
  assert.match(asked[2], /^@Google Maps @Google Calendar Where do I need to go/);
  assert.match(asked[3], /idea:<topic>/);
  asked = [];
  assert.equal(K.kb().items[0].title, 'REI package arrives');
  assert.equal(K.kb().notes[0].text, 'Works from home on Fridays');
  assert.equal(K.status().source, 'gemini');
  assert.equal(K.status().syncs[0].by, 'Gemini');
  assert.equal(K.status().passes.length, 4);
  assert.equal(await K.sync(null, { place: 'Home', situation: 'Home' }, false), false, 'nothing due');
  assert.equal(asked.length, 0);
  assert.equal(await K.sync(null, { place: 'Home', situation: 'Home' }, true), true, 'forced');
  assert.equal(asked.length, 1, 'new cards: the ideas pass');
  assert.match(asked[0], /idea:<topic>/);
  asked = [];
  await K.sync(null, { place: 'Home', situation: 'Home' }, 'all');
  assert.equal(asked.length, 4, 'Check in now: every pass');
  assert.match(asked[0], /package:rei/, 'it lists what that pass said before');
});

test('a removed item stays removed when Gemini says it again', async () => {
  reset();
  store.set({ myGemini: true });
  answer = '{"items":[{"about":"promo:sale","title":"Sale ends","importance":2,"source":"gmail"}]}';
  await K.sync(null, null, true);
  await K.retire('promo:sale');
  assert.equal(K.kb().items.length, 0);
  await K.sync(null, null, true);
  assert.equal(K.kb().items.length, 0);
});

test('an answer it can\'t read is logged, and it waits before asking again', async () => {
  reset();
  store.set({ myGemini: true });
  answer = 'I can\'t access your email right now.';
  assert.equal(await K.sync(null, null, false), false);
  assert.match(K.status().error, /no list/);
  for (let i = 0; i < 4; i++) assert.equal(await K.sync(null, null, false), false);
  assert.equal(asked.length, 4, 'each pass asked once, no retry straight away');
});

test('an item that cannot say where it was found is dropped; vague notes are never kept', () => {
  const now = Date.now();
  const m = K._merge({ items: [], notes: [] }, { items: [
    { about: 'place:maple', title: 'Stop at 123 Maple St', importance: 3 },
    { about: 'package:rei', title: 'REI package', source: 'Gmail', importance: 3 },
    { about: 'event:x', title: 'X', source: 'my imagination', importance: 3 }
  ], notes: ['Frequent evening stop at unnamed location', 'Skis Crystal most Saturdays'] }, now, 'mail');
  assert.deepEqual(m.kb.items.map((i) => i.about), ['package:rei']);
  assert.equal(m.kb.items[0].src, 'Gmail');
  assert.equal(m.dropped, 2);
  assert.deepEqual(m.kb.notes.map((n) => n.text), ['Skis Crystal most Saturdays']);
});

test('every pass asks for sources and forbids guesses', () => {
  K.PASSES.forEach((p) => {
    const q = K._question(Date.now(), null, { items: [] }, p);
    assert.match(q, /"source"/);
    assert.match(q, /never guess/);
    assert.match(q, /never make up a name, address/);
  });
});

test('a card only for what is within about a day; further off is background; over is gone', () => {
  const now = Date.now();
  const kb = { items: [
    { about: 'trip:tokyo', title: 'Tokyo ski trip', detail: 'Departing Feb 13', importance: 4, from: now - 14 * 24 * H, until: now + 7 * 24 * H },
    { about: 'gear:laptop', title: '16-inch OLED laptop', importance: 2, from: now - 30 * 24 * H, until: now + 7 * 24 * H },
    { about: 'package:rei', title: 'REI package', importance: 3, from: now - H, until: now + 10 * H },
    { about: 'reservation:pho', title: 'Pho dinner', importance: 3, time: now + 3 * H, until: now + 5 * H },
    { about: 'reservation:sushi', title: 'Sushi Saturday', importance: 3, time: now + 4 * 24 * H, until: now + 4 * 24 * H + 2 * H },
    { about: 'routine:zoe-pickup', title: 'Zoe pickup', importance: 4, from: now - 2 * H, until: now + 2 * H },
    { about: 'delivery:early', title: 'Delivery window', importance: 3, time: now - 2 * H, until: now + 3 * H }
  ] };
  const events = [{ title: 'Zoe Pickup', start: now - 90 * 60000, end: now - 60 * 60000 }];
  const sp = K.split(kb, now, events);
  assert.deepEqual(sp.cards.map((i) => i.about).sort(), ['package:rei', 'reservation:pho']);
  assert.deepEqual(sp.background.map((i) => i.about).sort(), ['gear:laptop', 'reservation:sushi', 'trip:tokyo']);
  assert.match(K.backgroundLines(kb, now, events)[0], /^Tokyo ski trip: Departing Feb 13/);
});

test('with an API key, Gemini is asked in plain words and the API model only makes the list', async () => {
  reset();
  store.set({ myGemini: true, geminiKey: 'k' });
  const agent = require('../src/pkjs/agent');
  const keep = agent.ask;
  let structured = null;
  agent.ask = (system, prompt) => { structured = { system, prompt }; return Promise.resolve({ items: [{ about: 'package:rei', title: 'REI package', source: 'gmail', importance: 3 }] }); };
  answer = '- REI package arrives today 2-6pm, found in Gmail';
  try {
    assert.equal(await K.sync(null, null, true), true);
    assert.match(asked[0], /Reply as a plain list/);
    assert.doesNotMatch(asked[0], /Reply with only this JSON/);
    assert.match(structured.system, /never add, guess or complete/);
    assert.match(structured.prompt, /REI package arrives today/);
    assert.equal(K.kb().items[0].about, 'package:rei');
    assert.equal(K.status().syncs[0].prose, true);
  } finally { agent.ask = keep; store.set({ geminiKey: '' }); }
});

test('a round: each due pass asks your Gemini account, and your key makes one list of all the answers', async () => {
  reset();
  store.set({ myGemini: true, geminiKey: 'k' });
  const agent = require('../src/pkjs/agent');
  const keep = agent.ask;
  const lists = [];
  let fail = true;
  agent.ask = (system, prompt) => {
    lists.push({ system, prompt });
    if (fail) return Promise.reject(new Error('network error https://generativelanguage.googleapis.com/x (after 10.3 s, nothing in)'));
    return Promise.resolve({ items: [
      { about: 'package:rei', title: 'REI package', source: 'gmail', importance: 3, pass: 'mail' },
      { about: 'event:dentist', title: 'Dentist', source: 'calendar', importance: 3 },
      { about: 'trip:school', title: 'School pickup', source: 'calendar', importance: 4, pass: 'trips' }], notes: ['Works from home on Fridays'] });
  };
  let n = 0;
  const keepAsk = mygemini.ask;
  mygemini.ask = (q) => { asked.push(q); n++; return Promise.resolve({ text: '- Answer number ' + n + ' with something new in it, from Gmail and the calendar' }); };
  try {
    const t = Date.now();
    // Email and trips due, the calendar half way there, ideas just asked.
    store.setJson('ai.gem.kb', { rev: 'g1', items: [], notes: [], at: t - H, last: { mail: t - 31 * 60000, trips: t - 31 * 60000, calendar: t - 16 * 60000, life: t - 60000 } });
    assert.equal(await K.sync(null, null, false), false, 'the list failed');
    assert.equal(asked.length, 3, 'email, trips and the calendar in one round; not ideas');
    assert.equal(lists.length, 1, 'one list-making call for the round');
    assert.match(lists[0].prompt, /\[mail\][\s\S]*\[trips\][\s\S]*\[calendar\]/);
    assert.match(lists[0].system, /give each item "pass"/);
    assert.equal(store.getJson('ai.gem.held').round.length, 3, 'the answers are kept');
    // Ten minutes on: the kept answers make the list, without asking Gemini again.
    fail = false;
    const realNow = Date.now;
    Date.now = () => t + 11 * 60000;
    try { assert.equal(await K.sync(null, null, false), true); } finally { Date.now = realNow; }
    assert.equal(asked.length, 3, 'Gemini not asked again');
    assert.equal(lists.length, 2);
    const by = {};
    K.kb().items.forEach((it) => { by[it.about] = it.pass; });
    assert.deepEqual(by, { 'package:rei': 'mail', 'event:dentist': 'calendar', 'trip:school': 'trips' }, 'each item under its own pass');
    assert.equal(K.kb().notes.length, 1);
    assert.equal(store.getJson('ai.gem.held', 'x'), null, 'used up');
  } finally { agent.ask = keep; mygemini.ask = keepAsk; store.set({ geminiKey: '' }); }
});

test('a dropped connection gets one more try straight away', async () => {
  reset();
  store.set({ myGemini: true });
  let n = 0;
  const keep = mygemini.ask;
  mygemini.ask = (q) => { n++; asked.push(q); return n === 1 ? Promise.reject(new Error('The connection dropped while Gemini was answering (it will try again).')) : Promise.resolve({ text: '{"items":[{"about":"idea:board-games","title":"Bellwether board games","source":"chats","importance":3}]}' }); };
  try {
    const t = Date.now();
    store.setJson('ai.gem.kb', { rev: 'g1', items: [], notes: [], at: t - 2 * H, last: { mail: t, calendar: t, trips: t, life: t } });
    assert.equal(await K.sync(null, null, true), true);
    assert.equal(n, 2);
    assert.equal(K.kb().items[0].about, 'idea:board-games');
  } finally { mygemini.ask = keep; }
});

test('an answer is described by shape, curly apostrophes and all', () => {
  assert.equal(K._shape('I can\u2019t access Google Calendar right now.').refused, true);
  assert.equal(K._shape('You have no events today or tomorrow.').nothing, true);
  assert.equal(K._shape('You have no events today or tomorrow.').refused, false);
  const list = K._shape('- REI package arrives today, Gmail');
  assert.equal(list.refused || list.nothing || list.brace, false);
  assert.equal(list.len, '- REI package arrives today, Gmail'.length);
});

test('when making the list fails, Gemini\'s answer is kept and the next pull uses it without asking again', async () => {
  reset();
  store.set({ myGemini: true, geminiKey: 'k' });
  const agent = require('../src/pkjs/agent');
  const keep = agent.ask;
  let tries = 0;
  agent.ask = () => { tries++; return tries === 1 ? Promise.reject(new Error('network error https://generativelanguage.googleapis.com/x (after 10.3 s, nothing in)'))
                                                   : Promise.resolve({ items: [{ about: 'idea:recipe', title: 'Miso salmon', source: 'chats', importance: 3 }] }); };
  answer = '- Miso salmon tonight, from our chats';
  try {
    const t = Date.now();
    store.setJson('ai.gem.kb', { rev: 'g1', items: [], notes: [], at: t - 2 * H, last: { mail: t, calendar: t, trips: t, life: t } });
    assert.equal(await K.sync(null, null, true), false);
    assert.equal(asked.length, 1);
    assert.equal(store.getJson('ai.gem.held').pass, 'life', 'its answer is kept for the next try');
    assert.equal(await K.sync(null, null, true), true);
    assert.equal(asked.length, 1, 'Gemini not asked again');
    assert.equal(K.kb().items[0].about, 'idea:recipe');
    assert.equal(K.status().syncs[0].seen.held, true);
    assert.equal(store.getJson('ai.gem.held', 'x'), null, 'used up');
  } finally { agent.ask = keep; store.set({ geminiKey: '' }); }
});

test('inbox: another assistant\'s request goes to the face\'s assistant and the answer goes back; Gather\'s position never does', async () => {
  reset();
  store.set({ myGemini: true, relayUrl: 'https://relay.example', relayOn: true, relayShare: true });
  store.setJson('ai.relay.connector', 'https://relay.example/mcp/abc');
  const net = require('../src/pkjs/net');
  const posted = [];
  let reply = { rev: 'r1', items: [], notes: [], asks: [{ id: 'q1', text: 'show the weather bigger', by: 'Billy' }] };
  const keep = net.postJson;
  net.postJson = (url, body) => { posted.push({ url, body }); return Promise.resolve(reply); };
  const heard = [];
  K.onAsk((text, by) => { heard.push([text, by]); return Promise.resolve({ reply: 'Weather is pinned as a square.' }); });
  try {
    const snap = { place: 'Home', moving: 'still', situation: 'evening', pos: { lat: 47.6, lon: -117.4 }, events: ['9:00 Dentist'], asleep: true };
    await K.sync({ cards: [] }, snap, false);
    assert.equal(posted.length, 1);
    assert.deepEqual(posted[0].body.snapshot, { place: 'Home', moving: 'still', situation: 'evening' }, 'no position or calendar to the relay');
    await new Promise(r => setTimeout(r, 10));
    assert.deepEqual(heard, [['show the weather bigger', 'Billy']]);
    reply = { rev: 'r1', same: true, asks: [{ id: 'q1', text: 'show the weather bigger', by: 'Billy' }] };
    await K.sync({ cards: [] }, snap, false);
    assert.deepEqual(posted[1].body.answers, [{ id: 'q1', text: 'Weather is pinned as a square.', ok: true }]);
    assert.equal(heard.length, 1, 'asked once, not again while the answer is on its way');
    reply = { rev: 'r1', same: true, asks: [] };
    await K.sync({ cards: [] }, snap, true);
    assert.equal(posted[2].body.answers, undefined, 'sent once');
  } finally { net.postJson = keep; K.onAsk(null); }
});

test('no list-making call when Gemini says what it said last time, a bare "nothing new" or a bare "can\'t"; out of credit, Gemini makes the list', async () => {
  reset();
  store.set({ myGemini: true, geminiKey: 'k' });
  const agent = require('../src/pkjs/agent');
  const keep = { ask: agent.ask, paused: agent.paused };
  let lists = 0;
  agent.ask = () => { lists++; return Promise.resolve({ items: [{ about: 'idea:recipe', title: 'Miso salmon', source: 'chats', importance: 3 }] }); };
  const t = Date.now();
  const allDone = () => { const k = store.getJson('ai.gem.kb'); k.last = { mail: Date.now(), calendar: Date.now(), trips: Date.now(), life: Date.now() }; store.setJson('ai.gem.kb', k); };
  try {
    store.setJson('ai.gem.kb', { rev: 'g1', items: [], notes: [], at: t - 2 * H, last: { mail: t, calendar: t, trips: t, life: t } });
    answer = '- Miso salmon tonight, from our chats';
    assert.equal(await K.sync(null, null, true), true);
    assert.equal(lists, 1);
    allDone();
    answer = '-  Miso salmon tonight,\nfrom our chats ';   // the same words, spaced differently
    assert.equal(await K.sync(null, null, true), false, 'nothing new');
    assert.equal(lists, 1, 'no second list-making call');
    assert.equal(K.kb().items[0].about, 'idea:recipe', 'what it knew stays');
    assert.equal(K.status().syncs[0].same, true);
    allDone();
    answer = 'Nothing new to suggest right now.';
    assert.equal(await K.sync(null, null, true), false);
    assert.equal(lists, 1);
    assert.equal(K.kb().items.length, 1);
    allDone();
    answer = 'I can\u2019t open your saved info right now.';
    await K.sync(null, null, true);
    assert.equal(lists, 1);
    assert.match(K.status().syncs[0].error, /no list I could read/);
    // A short answer with a time in it is a thing, not a "nothing": its list is made.
    store.setJson('ai.gem.kb', Object.assign(store.getJson('ai.gem.kb'), { failed: {} }));
    allDone();
    answer = 'No events, but dinner with Sam at 7pm (calendar).';
    await K.sync(null, null, true);
    assert.equal(lists, 2);
    // Your key out of credit: Gemini is asked for the list itself, and nothing goes to the key.
    agent.paused = () => ({ until: Date.now() + H, billing: true, why: 'credits depleted' });
    allDone();
    answer = '{"items":[{"about":"idea:watch-severance","title":"Severance S3","source":"chats","importance":3}]}';
    asked = [];
    assert.equal(await K.sync(null, null, true), true);
    assert.match(asked[0], /Reply with only this JSON/);
    assert.equal(lists, 2);
  } finally { agent.ask = keep.ask; agent.paused = keep.paused; store.set({ geminiKey: '' }); }
});

test('on a ski day, a mountain pass asks the web about lifts and news there; nowhere else', async () => {
  reset();
  store.set({ myGemini: true, gatherPace: 'normal' });
  answer = '{"items":[{"about":"mountain:chair-6-wind-hold","title":"Chair 6 on wind hold","source":"crystalmountainresort.com","importance":5},' +
    '{"about":"package:rei","title":"REI","source":"crystalmountainresort.com"}],"notes":[]}';
  await K.sync(null, { place: 'Home', situation: 'Home' }, 'all');
  assert.ok(!asked.some((q) => /lifts closed/.test(q)), 'not at home');
  assert.ok(!K.status().passes.some((p) => p.key === 'mountain'));
  asked = [];
  await K.sync(null, { place: 'Crystal Mountain', situation: 'ski', ski: 'Crystal Mountain' }, 'all');
  const q = asked.find((x) => /lifts closed/.test(x));
  assert.ok(q && /Crystal Mountain/.test(q), 'asks about this ski area');
  assert.ok(K.kb().items.some((i) => i.about === 'mountain:chair-6-wind-hold'), 'a closure from the resort\'s site is kept');
  assert.ok(K.status().passes.some((p) => p.key === 'mountain'));
});
