// The agent's check-in (feed.js): when it checks in, what it may change, and the cards it builds
// from parts (compose.js, photo.js).
const test = require('node:test');
const assert = require('node:assert');
global.localStorage = { _d: {}, getItem(k) { return this._d[k] || null; }, setItem(k, v) { this._d[k] = String(v); } };
const C = require('../src/pkjs/compose');
const P = require('../src/pkjs/protocol');
const R = require('../src/pkjs/ratings');
const feed = require('../src/pkjs/feed');
const photo = require('../src/pkjs/photo');
const gplaces = require('../src/pkjs/gplaces');
const store = require('../src/pkjs/store');

const at = (h, m) => new Date(2026, 11, 10, h, m || 0).getTime();
const W = { temp: 41, text: 'Cloudy', icon: P.ICON.CLOUDY, wx: P.WX.CLOUDY, moon: -1, high: 46, low: 33 };

test('checks in at your interval, sooner after a failure or when you move', () => {
  const hit = { at: at(12), ctx: 'desk', place: 'work' };
  assert.equal(feed.due({ now: at(12, 3), ctx: 'desk', place: 'work', force: true }, hit), true, 'New cards');
  assert.equal(feed.due({ now: at(12, 3), ctx: 'walk', place: '' }, hit), false, 'never twice in 5 minutes');
  assert.equal(feed.due({ now: at(12, 20), ctx: 'desk', place: 'work' }, hit), false);
  assert.equal(feed.due({ now: at(12, 30), ctx: 'desk', place: 'work' }, hit), true, 'the default 30 minutes');
  assert.equal(feed.due({ now: at(12, 12), ctx: 'walk', place: '' }, hit), true, 'out for a walk');
  assert.equal(feed.due({ now: at(12, 16), ctx: 'desk', place: 'work' }, Object.assign({ error: 'x' }, hit)), true, 'retry');
  store.set({ checkinMin: 120 });
  assert.equal(feed.due({ now: at(13), ctx: 'desk', place: 'work' }, hit), false, 'your interval');
  assert.equal(feed.due({ now: at(14), ctx: 'desk', place: 'work' }, hit), true);
  store.set({ checkinMin: 30 });
});

test('its cards say when and where they belong; never two of a topic', () => {
  const cards = feed.clean({ cards: [
    { topic: 'Maps review', label: 'Google Maps reviews', title: 'Trattoria Lucia', body: 'Cacio e pepe night.', useful: 7,
      place: "Trattoria Lucia, 12 Mott St", show: ['photo', 'stars', 'bogus'], where: ['home', 'walk'], until: '21:00' },
    { topic: 'maps review', title: 'Another place', body: 'Also good.', useful: 7, where: ['any'] },
    { topic: 'run tip', title: 'Easy pace', body: 'Keep it conversational today.', useful: 6, where: ['run'] }] }, at(17));
  assert.equal(cards[0].type, 'maps-review');
  assert.equal(cards[0].place, 'Trattoria Lucia, 12 Mott St');
  assert.deepEqual(cards[0].show, ['photo', 'stars']);
  const set = { at: at(17), cards };
  assert.deepEqual(feed.pick(set, at(17, 5), 3, {}, 'home').map(c => c.title), ['Trattoria Lucia']);
  assert.deepEqual(feed.pick(set, at(17, 5), 3, {}, 'run').map(c => c.title), ['Another place', 'Easy pace']);
  assert.deepEqual(feed.pick(set, at(21, 5), 3, {}, 'home').map(c => c.title), ['Another place'], 'past its time');
  assert.deepEqual(feed.pick(set, at(17, 5), 3, { 'idea.maps-review': -10 }, 'home').map(c => c.title), [], 'you said never');
});

test('it nudges the face\'s own cards, within limits and only for a while', () => {
  R.topic('Maps review', 'Google Maps reviews');
  const set = { at: at(12), boost: { weather: 3, 'sig.moon': -9, 'idea.maps-review': 4, 'made.up': 2 } };
  // get() cleans what the agent sends; here, what a clean boost does to the face's own cards
  const built = C.build({ ctx: P.CTX.IDLE, now: at(12, 5), weather: W, events: [], idleCards: 'weather', feed: [], signals: [] });
  const plain = built.find(c => c.rate === 'weather').prio;
  const boosted = C.build({ ctx: P.CTX.IDLE, now: at(12, 5), weather: W, events: [], idleCards: 'weather', feed: [], signals: [],
                            boost: { weather: 3 } }).find(c => c.rate === 'weather').prio;
  assert.equal(boosted, Math.min(10, plain + 3));
  assert.deepEqual(feed.boost(set, at(13)), set.boost, 'within three check-ins');
  assert.deepEqual(feed.boost(set, at(14)), {}, 'then the rules alone');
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

test('dismissing and hiding its cards is what the agent hears next time', () => {
  const key = R.topic('Recipe ideas');
  R.feedback(key, 'dismissed'); R.feedback(key, 'dismissed'); R.feedback(key, 'hidden');
  const t = R.list(null, {}).find(x => x.key === key);
  assert.deepEqual(t.stats, { shown: 0, dismissed: 2, hidden: 1 });
  const said = feed.situation({ now: at(12), ctx: 'home', place: 'home', topics: [{ key, label: t.label, shown: 3, dismissed: 2, hidden: 1, score: 0 }] });
  assert.match(said, /recipe-ideas \(Recipe ideas: shown 3, dismissed 2, hidden 1\)/);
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
