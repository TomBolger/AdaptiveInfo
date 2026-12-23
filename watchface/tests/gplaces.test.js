// Stars and a distance only for a place the card is about, and only when Google Maps found that place.
const test = require('node:test');
const assert = require('node:assert');
global.localStorage = { _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
const G = require('../src/pkjs/gplaces');
const gmaps = require('../src/pkjs/gmaps');
const ideas = require('../src/pkjs/ideas');

test('home, a workshop and online are no particular place', () => {
  ['home', 'Home', 'at home', 'my workshop', 'online', 'the office', ''].forEach((p) => assert.ok(!G.named(p), p));
  ['Trattoria Lucia', 'Manito Park', 'Home Depot', 'Café Kacao'].forEach((p) => assert.ok(G.named(p), p));
});

test('what the search found has to be what was asked for', async () => {
  assert.ok(G.sameName('Trattoria Lucia, Springfield', 'Trattoria Lucia Ristorante'));
  assert.ok(G.sameName('Cafe Kacao', 'Café Kacao'));
  assert.ok(G.sameName("Trader Joe's", 'Trader Joes'));
  assert.ok(!G.sameName('Pebble workshop', 'Hobby Lobby'));
  localStorage._d = {};
  const real = [gmaps.access, gmaps.request];
  let asked = 0, name = 'Hobby Lobby';
  gmaps.access = () => 'k';
  gmaps.request = () => { asked++; return Promise.resolve({ places: [{ displayName: { text: name }, rating: 4.2, userRatingCount: 733 }] }); };
  try {
    await assert.rejects(G.find('home'), /name/);
    assert.equal(asked, 0, 'no search for "home"');
    await assert.rejects(G.find('Maker Loft'), /something else/);
    await assert.rejects(G.find('Maker Loft'), /something else/);
    assert.equal(asked, 1, 'and not asked for again');
    name = 'Trattoria Lucia';
    assert.equal((await G.find('Trattoria Lucia')).rating, 4.2);
  } finally { gmaps.access = real[0]; gmaps.request = real[1]; }
});

test('a hobby at home is no place card, and "work on it" is no card at all', () => {
  const now = new Date(2026, 11, 22, 20, 0).getTime();
  const one = (title, detail, place) => ideas.fromItems([{ about: 'idea:project-x', title, detail, place, importance: 4, until: now + 3600000 }], now)[0];
  assert.equal(one('Pebble card pipeline', 'Work on Pebble smartwatch assistant card pipeline at home.', 'home'), undefined);
  assert.equal(one('Bookshelf', 'Sand the walnut shelf: 120 then 220 grit.', 'home').place, undefined);
  assert.equal(one('Pasta night', 'Cacio e pepe until 9pm, book first.', 'Trattoria Lucia').place, undefined, 'the card never says where');
  assert.equal(one('Pasta night', 'Trattoria Lucia: cacio e pepe until 9pm.', 'Trattoria Lucia').place, 'Trattoria Lucia');
});

test('a name cut to fit ends at a word', () => {
  const { shorten } = require('../src/pkjs/text');
  assert.equal(shorten('Work ends / head home', 14), 'Work ends');
  assert.equal(shorten('Quarterly planning with the team', 14), 'Quarterly');
  assert.equal(shorten('Drive to the airport tonight', 14), 'Drive');
  assert.equal(shorten('Zoe pickup', 14), 'Zoe pickup');
  assert.equal(shorten('Supercalifragilistic', 14), 'Supercalifrag…');
});
