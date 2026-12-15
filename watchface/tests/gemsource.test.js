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
  assert.equal(K.source(), 'relay');
  assert.equal(K.kb().items[0].about, 'x:relay');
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

test('pulls on its interval, not every beat; asking for new cards pulls now', async () => {
  reset();
  store.set({ myGemini: true, checkinMin: 30 });
  answer = '{"items":[{"about":"package:rei","title":"REI package arrives","detail":"Signature needed","source":"gmail","until":"' +
    new Date(Date.now() + 6 * H).toISOString() + '","importance":4}],"notes":["Works from home on Fridays"]}';
  assert.equal(await K.sync(null, { place: 'Home', situation: 'Home' }, false), true);
  assert.equal(asked.length, 3, 'the first pull asks every pass');
  assert.match(asked[0], /^@Gmail /);
  assert.match(asked[1], /^@Google Calendar /);
  assert.match(asked[2], /@Google Maps/);
  asked = [];
  assert.equal(K.kb().items[0].title, 'REI package arrives');
  assert.equal(K.kb().notes[0].text, 'Works from home on Fridays');
  assert.equal(K.status().source, 'gemini');
  assert.equal(K.status().syncs[0].by, 'Gemini');
  assert.equal(await K.sync(null, { place: 'Home', situation: 'Home' }, false), false, 'too soon');
  assert.equal(asked.length, 0);
  assert.equal(await K.sync(null, { place: 'Home', situation: 'Home' }, true), true, 'forced');
  assert.equal(asked.length, 1, 'after the first pull, one pass at a time');
  assert.match(asked[0], /^@Gmail /, 'the passes take turns');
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
  assert.equal(await K.sync(null, null, false), false);
  assert.equal(asked.length, 3, 'each pass asked once, no retry straight away');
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
