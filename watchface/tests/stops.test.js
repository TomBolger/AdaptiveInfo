// A stop you keep coming back to gets the street it is on, so no agent has to make one up.
global.localStorage = { _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); } };
const test = require('node:test');
const assert = require('node:assert');
const store = require('../src/pkjs/store');
const trips = require('../src/pkjs/trips');
const notes = require('../src/pkjs/notes');

test('OpenStreetMap properties become "street, area" or "named place, area"', () => {
  assert.equal(trips.where({ osm_key: 'highway', name: 'Elm Street', district: 'Browne\'s Addition', city: 'Spokane' }), 'Elm Street, Browne\'s Addition');
  assert.equal(trips.where({ osm_key: 'amenity', name: 'Manito Park', street: 'S Grand Blvd', city: 'Spokane' }), 'Manito Park, Spokane');
  assert.equal(trips.where({ osm_key: 'building', name: '1204', street: 'W 9th Ave', city: 'Spokane' }), 'W 9th Ave, Spokane');
  assert.equal(trips.where(null), '');
});

test('a frequent stop with no name is looked up once and named "a stop near ..."', async () => {
  const now = Date.now();
  store.setJson('ai.habits', [{ lat: 47.65, lon: -117.42, n: 5, hours: [18], days: [2], name: '', last: now }, { lat: 47.7, lon: -117.4, n: 1, hours: [], days: [], name: '', last: now }]);
  let asked = 0;
  const lookup = () => { asked++; return Promise.resolve({ osm_key: 'highway', name: 'Elm Street', city: 'Spokane' }); };
  assert.equal(await trips.nameStops(lookup, now), true);
  assert.equal(trips.label(trips.list()[0]), 'a stop near Elm Street, Spokane');
  assert.equal(await trips.nameStops(lookup, now + 1000), false, 'looked up once; a one-off stop is not');
  assert.equal(asked, 1);
  const c = trips.candidates({ pos: { lat: 47.6, lon: -117.3 }, now });
  assert.ok(c.some((p) => p.name === 'a stop near Elm Street, Spokane'));
});

test('a note that names nothing is never kept', () => {
  assert.equal(notes.add('Frequent evening stop at unnamed location'), null);
  assert.equal(notes.add('Picks up Zoe at Roosevelt Elementary at 5'), 'Picks up Zoe at Roosevelt Elementary at 5');
  store.setJson('ai.notes', [{ text: 'Goes to an unknown place on Tuesdays', at: 1 }, { text: 'Likes pho', at: 2 }]);
  assert.deepEqual(notes.all().map((n) => n.text), ['Likes pho'], 'old vague notes drop out');
});
