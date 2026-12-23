// Whether a card still holds, matters where you are, and says something (relevance.js).
const test = require('node:test');
const assert = require('node:assert');
global.localStorage = { _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
const R = require('../src/pkjs/relevance');
const C = require('../src/pkjs/compose');
const K = require('../src/pkjs/knowledge');
const P = require('../src/pkjs/protocol');
const pack = require('../src/pkjs/pack');
const A = require('../src/pkjs/composer');

const MIN = 60000, H = 60 * MIN, D = 24 * H;
const NOW = new Date(2026, 11, 22, 15, 0).getTime();
const HOME = { lat: 47.65, lon: -117.42 };
const off = (m) => ({ lat: HOME.lat + m / 111195, lon: HOME.lon });
const me = (x) => Object.assign({ now: NOW, pos: HOME, posAt: NOW, familiar: () => false }, x);
const why = (c, m) => (R.weigh([c], m || me()).out[0] || {}).why || '';

test('facts that change go out of date; a set time holds until it passes', () => {
  const trip = { rate: 'know.trip', title: 'Leave by 4:10', body: '25 min to the clinic with traffic' };
  assert.equal(why(Object.assign({ seen: NOW - 20 * MIN }, trip)), '');
  const old = Object.assign({ seen: NOW - 2 * H }, trip);
  R.weigh([old], me());
  assert.ok(old.cap > 0 && old.cap < 6, 'worth less: ' + old.cap);
  assert.equal(R.score(old, 9), old.cap, 'whatever it was scored');
  assert.equal(why(Object.assign({ seen: NOW - 4 * H }, trip)), 'out of date');
  const dentist = { rate: 'know.event', title: 'Dentist', body: 'Dr. Lee, 4:30pm', when: NOW + 90 * MIN, seen: NOW - 3 * D };
  assert.equal(R.fresh(dentist, NOW), 1);
  assert.equal(R.fresh(Object.assign({}, dentist, { when: NOW - H }), NOW), 0);
  assert.equal(why({ rate: 'know.message', title: 'Contract from Ana', body: 'Wants it signed this week', seen: NOW, asof: NOW - 9 * D }), 'out of date');
});

test('what later looks at the same source leave out fades, then goes', () => {
  const x = (about, title, extra) => Object.assign({ about, title, detail: 'About ' + title + ', by noon', source: 'gmail' }, extra);
  let kb = K._merge({}, { items: [x('message:a', 'Permit approved'), x('message:b', 'Leak in 4B')] }, NOW, 'mail').kb;
  const a = () => kb.items.find((i) => i.about === 'message:a');
  assert.equal(a().missed || 0, 0);
  kb = K._merge(kb, { items: [] }, NOW + H, 'mail').kb;
  assert.equal(a().missed || 0, 0, 'an empty answer says nothing');
  kb = K._merge(kb, { items: [x('trip:c', 'Leave at five')] }, NOW + H, 'trips').kb;
  assert.equal(a().missed || 0, 0, 'nor does another question');
  kb = K._merge(kb, { items: [x('message:b', 'Leak in 4B')] }, NOW + 2 * H, 'mail').kb;
  assert.equal(a().missed, 1);
  kb = K._merge(kb, { items: [x('message:b', 'Leak in 4B')] }, NOW + 3 * H, 'mail').kb;
  assert.equal(a().missed, 2);
  assert.equal(R.fresh({ rate: 'know.message', seen: NOW, missed: 1 }, NOW), 0.5);
  assert.equal(R.fresh({ rate: 'know.message', seen: NOW, missed: 2 }, NOW), 0);
  kb = K._merge(kb, { items: [x('message:a', 'Permit approved')] }, NOW + 4 * H, 'mail').kb;
  assert.equal(a().missed || 0, 0, 'found again: as new');
});

test('a card has to say something: a name and "a neighborhood" is not enough', () => {
  const idea = (title, body, extra) => Object.assign({ rate: 'idea.outing', title, body }, extra);
  assert.equal(why(idea('Manito Park', 'Manito Park neighborhood')), 'says too little');
  assert.equal(why(idea('Manito Park', 'A lovely park nearby to explore')), 'says too little');
  assert.equal(why(idea('Manito Park', 'Holiday lights in the conservatory until 7:30pm')), '');
  assert.equal(why({ rate: 'know.package', title: 'REI package today', body: '' }), '', 'news can be all in its title');
  assert.equal(why({ rate: 'composer', title: 'Park', body: 'Nearby' }), 'says too little');
  assert.equal(why({ rate: 'sig.tide', title: 'High tide', body: '' }), '', 'live data says its value');
  assert.equal(why(idea('Manito Park', '', { keep: true })), '', 'a kind you pinned');
});

test('a place you are at, or know well, is no suggestion', () => {
  const c = (m, body) => ({ rate: 'idea.outing', title: 'Rose garden', body: body || 'Quiet paths under old lilacs', go: true, spot: off(m) });
  assert.equal(why(c(60)), "you're there");
  assert.equal(why(c(900)), '');
  assert.equal(why(c(900), me({ familiar: () => true })), 'you know the place');
  assert.equal(why(c(900, 'Lantern walk at 6pm, free'), me({ familiar: () => true })), '', 'something is happening there');
  assert.equal(why(c(60), me({ posAt: NOW - 3 * H })), '', 'an old fix says nothing about where you are');
});

test('where the car is: the newest word on it that nothing since has overtaken', () => {
  const parked = { pos: off(1600), at: NOW - 3 * H, steps: 2000 };   // a stop on the way, a mile off
  const at = (o) => R.whereCar(Object.assign({ now: NOW, pos: HOME, steps: 2300 }, o));
  assert.deepEqual(at({ reading: { pos: off(20), seen: NOW - H } }).pos, off(20), 'the car\'s own word, being newer');
  assert.equal(at({ parked, rodeAt: NOW - 2 * H }), null, 'you rode on since');
  assert.equal(at({ parked }), null, 'a mile off in 300 steps: it came with you');
  assert.deepEqual(at({ parked, steps: 4300 }).pos, parked.pos, 'walked from it');
  assert.deepEqual(at({ parked, steps: 50 }).pos, parked.pos, 'a new day\'s step count: can\'t tell');
  assert.equal(at({ reading: { pos: off(20), seen: NOW, driving: true } }), null);
});

test('words an AI wrote get two rows; a live value that reads whole can have one', () => {
  const w = (id, prio, rate, title, body) => ({ id, prio, rate, kind: P.KIND.TEXT, size: P.SIZE.S, title, body });
  for (const platform of ['gabbro', 'emery']) {
    const placed = pack.pack([w(1, 8, 'know.message', 'Permit approved', 'The city signed off on the deck'), w(2, 7, 'free', 'No meetings left', 'Clear until 5pm'),
                              w(3, 6, 'idea.recipe', 'Leek soup', 'You have leeks to use by Friday')], { platform });
    placed.forEach((c) => { if (c.rate !== 'free') assert.ok([P.SIZE.S, P.SIZE.T].indexOf(c.size) < 0, platform + ' ' + c.title); });
    assert.ok(placed.length >= 2);
  }
});

test('on the screen: the vague and the outdated are left out, before and after the AI has its say', () => {
  const d = () => ({ ctx: P.CTX.HOME, now: NOW, platform: 'gabbro', weather: null, events: [], ratings: {}, me: me(),
    knowledge: [{ about: 'message:permit', title: 'Permit approved', detail: 'The city signed off on the deck', importance: 4, at: NOW - H, until: NOW + D },
                { about: 'message:leak', title: 'Leak in 4B', detail: 'Plumber comes before noon', importance: 5, at: NOW - H, missed: 2, until: NOW + D }],
    feed: [{ title: 'Manito Park', body: 'Manito Park neighborhood', type: 'outing', icon: 'tree', useful: 9 }] });
  const x = d(), cands = C.build(x);
  assert.deepEqual(cands.map((c) => c.title), ['Permit approved']);
  assert.deepEqual(x.leftOut.map((o) => o.why).sort(), ['out of date', 'says too little']);
  const plan = A.clean({ cards: [{ ref: A.ref(cands[0]) }, { own: { title: 'Manito Park', body: 'Park neighborhood', icon: 'tree' }, score: 9 }] }, cands, NOW);
  const layout = C.arrange(Object.assign(d(), { plan }), cands);
  assert.deepEqual(layout.cards.map((c) => c.title), ['Permit approved']);
});

test('the AI hears how old each fact is', () => {
  assert.equal(R.ageNote({ seen: NOW - 10 * MIN }, NOW), '');
  assert.equal(R.ageNote({ seen: NOW - 3 * H, asof: NOW - 3 * D, missed: 1 }, NOW), 'checked 3 h ago, its source is 3 days old, not found when its source was last looked at');
  const cands = [Object.assign(C.card({ id: 60, title: 'Lift 6 on hold', body: 'Wind', prio: 5 }), { rate: 'know.mountain', key: 'k', about: 'mountain:six', seen: NOW - 2 * H })];
  assert.match(A.prompt({ now: NOW, situation: { ctx: 'home' }, cands }), /checked 2 h ago/);
});
