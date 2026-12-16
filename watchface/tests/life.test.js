// How long a card stays on the watch (life.js): news you've had in front of you a while is read;
// cards that keep themselves current have no limit.
const test = require('node:test');
const assert = require('node:assert');
const L = require('../src/pkjs/life');
const read = require('../src/pkjs/read');

test('each kind of card has its lifetime: arriving somewhere briefly, email and ideas short, weather and calendar none', () => {
  assert.equal(L.minutes({ rate: 'venue' }), 10);
  assert.equal(L.minutes({ rate: 'know.package' }), 45);
  assert.equal(L.minutes({ rate: 'idea.recipe' }), 30);
  assert.equal(L.minutes({ key: 'own:drinks', rate: '' }), 30, 'the agent\'s own card');
  assert.equal(L.minutes({ rate: 'know.car' }), null, 'your car: until it is not true');
  ['weather', 'next', 'tripWeather', 'walkSteps', undefined].forEach((r) => assert.equal(L.minutes({ rate: r }), null, String(r)));
});

test('the clock starts when a card first shows, and its time up makes it read', () => {
  const t = Date.UTC(2026, 11, 16, 18, 0);
  const venue = { rate: 'venue', title: 'REI Spokane', key: 'venue:rei' }, wx = { rate: 'weather', title: '38°' };
  let seen = L.note({}, [venue, wx], t, read.keyOf);
  assert.deepEqual(Object.keys(seen), ['venue:rei'], 'only cards with a lifetime are timed');
  seen = L.note(seen, [venue, wx], t + 5 * 60000, read.keyOf);
  assert.equal(seen['venue:rei'], t, 'still on: the first time counts');
  assert.deepEqual(L.due(seen, [venue, wx], t + 9 * 60000, read.keyOf), []);
  assert.deepEqual(L.due(seen, [venue, wx], t + 10 * 60000, read.keyOf), [venue]);
  assert.equal(L.next(seen, [venue, wx], t, read.keyOf), t + 10 * 60000);
  assert.deepEqual(L.note(seen, [], t + 25 * 3600000, read.keyOf), {}, 'forgotten after a day off the watch');
});
