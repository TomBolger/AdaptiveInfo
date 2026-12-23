// Gather (knowledge.js): when each pass asks, how ideas and trips are saved, and that "Check in now"
// never stays stuck; and the idea cards it makes (ideas.js, compose.js, photo.js).
const test = require('node:test');
const assert = require('node:assert');
global.localStorage = { _d: {}, getItem(k) { return this._d[k] || null; }, setItem(k, v) { this._d[k] = String(v); } };
const C = require('../src/pkjs/compose');
const P = require('../src/pkjs/protocol');
const R = require('../src/pkjs/ratings');
const K = require('../src/pkjs/knowledge');
const ideas = require('../src/pkjs/ideas');
const photo = require('../src/pkjs/photo');
const gplaces = require('../src/pkjs/gplaces');
const store = require('../src/pkjs/store');

const at = (h, m) => new Date(2026, 11, 10, h, m || 0).getTime();
const keys = list => list.map(p => p.key);

test('each pass asks at its own pace: email, calendar and trips every half hour, ideas rarely, trips often before you leave', () => {
  const t = at(12);
  const k = { items: [], last: { mail: t, calendar: t, trips: t, life: t }, failed: {} };
  assert.deepEqual(keys(K.duePasses(k, at(12, 10), 'gemini')), []);
  assert.deepEqual(keys(K.duePasses(k, at(12, 15), 'gemini')), []);
  assert.deepEqual(keys(K.duePasses(k, at(12, 31), 'gemini')), ['mail', 'calendar', 'trips'], 'most overdue first');
  // A round takes what is half way to due along.
  assert.deepEqual(keys(K.duePasses(Object.assign({}, k, { last: { mail: at(11, 25), calendar: at(11, 45), trips: t, life: t } }), at(12, 1), 'gemini', false, true)), ['mail', 'calendar']);
  assert.deepEqual(keys(K.duePasses(k, at(13, 31), 'gemini')).slice(-1), ['life']);
  // A departure within the hour: trips every 10 minutes.
  const soon = Object.assign({}, k, { items: [{ about: 'trip:school', leave: at(12, 50), until: at(15) }] });
  assert.deepEqual(keys(K.duePasses(soon, at(12, 11), 'gemini')), ['trips']);
  // Without your Gemini account, your AI key asks only about trips and ideas.
  assert.deepEqual(keys(K.duePasses({ last: {} }, at(12), 'api')), ['trips', 'life']);
  // A failure waits 10 minutes; going somewhere else brings trips and ideas forward.
  assert.deepEqual(keys(K.duePasses(Object.assign({}, k, { failed: { mail: at(12, 25) } }), at(12, 31), 'gemini')), ['calendar', 'trips']);
  assert.deepEqual(keys(K.duePasses(k, at(12, 12), 'gemini', true)).sort(), ['life', 'trips']);
  store.set({ gatherPace: 'light' });
  assert.deepEqual(keys(K.duePasses(k, at(12, 40), 'gemini')), [], 'a lighter pace: email every hour');
  store.set({ gatherPace: 'normal' });
});

test('an answer is merged: trips keep when to leave, ideas replace last time\'s ideas', () => {
  const now = at(12);
  const trips = K._merge({}, { items: [
    { about: 'trip:school-pickup', title: 'Zoe pickup', place: 'Wilson Elementary', time: '2026-12-10T15:15', leave: '2026-12-10T14:55', source: 'maps' }
  ] }, now, 'trips');
  const first = K._merge(trips.kb, { items: [
    { about: 'idea:recipe', title: 'Miso salmon', detail: 'You have salmon.', source: 'chats', importance: 3, icon: 'fork' }
  ] }, now, 'life');
  const trip = first.kb.items.find(i => i.about === 'trip:school-pickup');
  assert.equal(new Date(trip.leave).getHours(), 14);
  assert.equal(first.kb.items.find(i => i.about === 'idea:recipe').icon, 'fork');
  const next = K._merge(first.kb, { items: [{ about: 'idea:board-games', title: 'Bellwether games', detail: 'Friday 5:30.', source: 'chats' }] }, now + 1, 'life');
  assert.deepEqual(next.kb.items.map(i => i.about).sort(), ['idea:board-games', 'trip:school-pickup']);
  const split = K.split(next.kb, now + 2, []);
  assert.deepEqual(split.ideas.map(i => i.about), ['idea:board-games'], 'ideas go to ideas.js, not knowledge cards');
  assert.ok(!split.cards.some(i => /^idea:/.test(i.about)));
});

test('the same thing found by two questions is kept once, the newest telling; two days of a pickup stay two', () => {
  const now = at(12);
  const a = K._merge({}, { items: [
    { about: 'project:pebbleos-ns', title: 'PebbleOS-NS Build Failed', source: 'gmail' },
    { about: 'event:zoe-pickup-mon', title: 'Zoe Pickup', time: '2026-12-10T15:15', source: 'calendar' }
  ], notes: ['Weekly board game session at Bellwether Brewing on Fridays at 5:30 PM'] }, now, 'trips');
  const b = K._merge(a.kb, { items: [
    { about: 'alert:pebbleos-build', title: 'PebbleOS-NS build failed', source: 'gmail' },
    { about: 'event:zoe-pickup-tue', title: 'Zoe Pickup', time: '2026-12-11T15:15', source: 'calendar' }
  ], notes: ['Recurring weekly board game sessions start at 5:30 PM on Fridays at Bellwether Brewing (2019 N Monroe St).'] }, now + 1000, 'trips');
  assert.deepEqual(b.kb.items.map(i => i.about).sort(), ['alert:pebbleos-build', 'event:zoe-pickup-mon', 'event:zoe-pickup-tue']);
  assert.equal(b.kb.notes.length, 1);
  assert.match(b.kb.notes[0].text, /Monroe/);
});

test('ideas say when and where they belong; never two of a topic', () => {
  const items = [
    { about: 'idea:maps-review', title: 'Trattoria Lucia', detail: 'Cacio e pepe night.', importance: 4, place: 'Trattoria Lucia', until: at(21) },
    { about: 'idea:maps-review-2', title: 'Another place', detail: 'Wood-fired pizza, open till 11.', importance: 4, until: at(23) },
    { about: 'idea:run-tip', title: 'Easy pace', detail: 'Keep it conversational today: legs are tired.', importance: 3, until: at(23), where: ['run'] }];
  const list = ideas.fromItems(items, at(17));
  assert.equal(list[0].type, 'maps');
  assert.equal(list[0].place, 'Trattoria Lucia');
  assert.deepEqual(list[0].show, ['photo', 'stars', 'distance']);
  assert.deepEqual(ideas.pick(list, at(17, 5), 3, {}, 'home').map(c => c.title), ['Trattoria Lucia']);
  assert.deepEqual(ideas.pick(list, at(17, 5), 3, {}, 'run').map(c => c.title), ['Trattoria Lucia', 'Easy pace']);
  assert.deepEqual(ideas.pick(list, at(21, 5), 3, {}, 'home').map(c => c.title), ['Another place'], 'past its time');
  assert.deepEqual(ideas.pick(list, at(17, 5), 3, { 'idea.maps': -10 }, 'home').map(c => c.title), [], 'you said never');
});

test('a place card is built from parts: photo, stars, distance, then what the agent wrote', () => {
  const f = { title: 'Trattoria Lucia', body: 'Friday pasta night: book before 6, it fills by 7 and the wait is long.', icon: 'fork',
              type: 'maps-review', useful: 7, show: ['photo', 'stars', 'distance'], found: { rating: 4.6, count: 1843, km: 0.9, photo: 'places/x/photos/y' } };
  const [c] = C.feedCards([f], null, null, true);
  assert.equal(c.kind, P.KIND.RICH);
  assert.equal(c.size, P.SIZE.L, 'room for the photo and the why');
  assert.equal(c.value, 46);
  assert.equal(c.photo, 1);
  assert.equal(c.photoKey, 'places/x/photos/y');
  assert.equal(c.items.split('\t')[0], '4.6');
  assert.match(c.items, /1\.8k/);
  assert.equal(c.rate, 'idea.maps-review');
  const plain = C.feedCards([{ title: 'Easy pace', body: 'Keep it conversational.', type: 'run-tip', useful: 6 }])[0];
  assert.equal(plain.kind, P.KIND.TEXT, 'no parts: a plain text card');
  const noPhoto = C.feedCards([Object.assign({}, f, { found: Object.assign({}, f.found, { photo: null }) })])[0];
  assert.equal(noPhoto.kind, P.KIND.RICH);
  assert.equal(noPhoto.photo, 0);
});

test('dismissing and hiding ideas is counted per topic', () => {
  const key = R.topic('Recipe ideas');
  R.feedback(key, 'dismissed'); R.feedback(key, 'dismissed'); R.feedback(key, 'hidden');
  const t = R.list(null, {}).find(x => x.key === key);
  assert.deepEqual(t.stats, { shown: 0, dismissed: 2, hidden: 1 });
});

test('a photo becomes 16 Pebble colours, 4 bits a pixel, cropped to fill', () => {
  const w = 80, h = 40, rgb = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) { rgb[i * 3] = (i % w) * 3; rgb[i * 3 + 1] = 90; rgb[i * 3 + 2] = 200; }
  const pic = photo.toWatch({ width: w, height: h, rgb }, 30, 30);
  assert.equal(pic.width, 30);
  assert.equal(pic.data.length, 15 * 30);
  assert.equal(pic.palette.length, 16);
  pic.palette.forEach(c => assert.equal(c & 0xC0, 0xC0, 'opaque'));
  const odd = photo.toWatch({ width: w, height: h, rgb }, 7, 3);
  assert.equal(odd.data.length, 4 * 3, 'rows padded to whole bytes');
});

test('Google resizes the photo to a PNG the watch can decode', () => {
  assert.equal(gplaces.sized('https://lh3.googleusercontent.com/place-photos/AB12=s4800-w400', 200, 64),
               'https://lh3.googleusercontent.com/place-photos/AB12=w200-h64-c-rp');
  assert.equal(gplaces.sized('https://lh3.googleusercontent.com/p/AB12', 100, 50), 'https://lh3.googleusercontent.com/p/AB12=w100-h50-c-rp');
});

test('Check in now asks every pass, shows each step, and never stays stuck', async () => {
  const mg = require('../src/pkjs/mygemini');
  const agent = require('../src/pkjs/agent');
  const keep = { enabled: mg.enabled, status: mg.status, ask: mg.ask, ready: agent.ready };
  store.set({ myGemini: true, feed: true, relayOn: false });
  mg.enabled = () => true;
  mg.status = () => ({ state: 'working' });
  agent.ready = () => false;   // no key: Gemini answers in JSON itself
  K._stuckMs(200);
  try {
    mg.ask = () => new Promise(() => {});   // never answers
    const p = K.sync(null, {}, 'all');
    assert.ok(K.progress().running, 'under way');
    assert.match(K.progress().running.step, /email/);
    assert.equal(K.progress().running.of, 4);
    await new Promise(r => setTimeout(r, 850));   // four passes: four times as long before it counts as stuck
    // The next one isn't held up by it.
    const asked = [];
    mg.ask = q => { asked.push(q); return Promise.resolve({ text: '{"items":[{"about":"idea:food","title":"Pho near you","detail":"Open until 10pm.","source":"maps","importance":3}]}' }); };
    const changed = await K.sync(null, {}, 'all');
    assert.equal(changed, true);
    assert.equal(asked.length, 4);
    assert.match(asked[0], /^@Gmail/);
    assert.equal(K.progress().running, null);
    assert.equal(K.progress().last.ok, true);
    assert.ok(K.kb().items.some(i => i.title === 'Pho near you'));
    // A rejected ask says so, and the next pass still goes.
    mg.ask = () => Promise.reject(new Error('Your Gemini account is signed out (paste fresh cookies in settings).'));
    await K.sync(null, {}, 'all');
    assert.match(K.progress().last.error, /signed out/);
    assert.ok(K.kb().items.some(i => i.title === 'Pho near you'), 'keeps what it knew');
    // Nobody to ask: says why.
    mg.status = () => ({ state: 'needs_attention' });
    await assert.rejects(K.sync(null, {}, 'all'), /signing in again/);
    K.note('Not while driving.');
    assert.equal(K.progress().last.error, 'Not while driving.');
  } finally {
    Object.assign(mg, keep); agent.ready = keep.ready;
    K._stuckMs(6 * 60000);
    store.set({ myGemini: false });
  }
});

test('each question gives only what it asked about: a pickup "from the calendar" out of the interests question is dropped', () => {
  const now = at(12);
  const r = K._merge({}, { items: [
    { about: 'trip:school-pickup', title: 'Zoe Pickup', place: 'Roosevelt Elementary', time: '2026-12-15T17:15', source: 'calendar' },
    { about: 'idea:recipe', title: 'Miso salmon', detail: 'You have salmon.', source: 'chats' }
  ] }, now, 'life');
  assert.deepEqual(r.kb.items.map(i => i.about), ['idea:recipe']);
  assert.equal(r.dropped, 1);
  const m = K._merge({}, { items: [
    { about: 'event:dentist', title: 'Dentist', time: '2026-12-15T16:00', source: 'calendar' },
    { about: 'package:rei', title: 'REI package', source: 'gmail' }
  ] }, now, 'mail');
  assert.deepEqual(m.kb.items.map(i => i.about), ['package:rei'], 'the email question doesn\'t answer for the calendar');
});

test('an out-of-scope item kept from before (the interests question\'s pickup) no longer shows', () => {
  localStorage._d = {};
  store.set({ myGemini: true });
  store.setJson('ai.gem.kb', { rev: 'g1', at: Date.now(), notes: [], items: [
    { about: 'trip:school-pickup', title: 'Zoe Pickup', source: 'gemini', pass: 'life', src: 'calendar', until: Date.now() + 3600000, importance: 5 },
    { about: 'idea:recipe', title: 'Miso salmon', source: 'gemini', pass: 'life', src: 'chats', until: Date.now() + 3600000, importance: 3 }] });
  assert.deepEqual(K.kb().items.map(i => i.about), ['idea:recipe']);
});

test('the same news told twice in other words is kept once; two things about the same person stay two', () => {
  const now = Date.UTC(2026, 11, 15, 22, 0), end = now + 25 * 3600e3;
  const r = K._merge({}, { items: [
    { about: 'event:child-care-pickup', title: 'Zoe alternate pickup tomorrow', detail: 'Cait Yahnee picking up Zoe Bolger tomorrow (Wednesday, 12/16/2026). Alternate pickup arranged for tomorrow', until: end, source: 'gmail' },
    { about: 'event:zoe-pickup', title: 'Cait Yahnee Picking Up Zoe', detail: 'Cait Yahnee is confirmed to pick Zoe up tomorrow.', until: end, source: 'gmail' },
    { about: 'event:zoe-dentist', title: 'Zoe dentist tomorrow', detail: 'Dr. Park at 9, bring the insurance card.', until: end, source: 'gmail' },
  ] }, now, 'mail');
  assert.equal(r.kb.items.length, 2);
  assert.equal(r.kb.items.filter(i => /pickup/.test(i.about)).length, 1, 'one pickup card');
  assert.ok(r.kb.items.some(i => i.about === 'event:zoe-dentist'));
});
