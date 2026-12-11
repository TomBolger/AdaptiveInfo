const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/pkjs/compose');
const P = require('../src/pkjs/protocol');
const K = require('../src/pkjs/knowledge');

const NOW = new Date(2026, 11, 11, 13, 0).getTime();
const H = 3600000;

function desk(knowledge, events) {
  return { ctx: P.CTX.DESK, now: NOW, events: events, knowledge: knowledge, idleCards: 'none', ratings: {} };
}

test('only items whose window is open, most important first', () => {
  const kb = { items: [
    { about: 'a:later', title: 'Later', importance: 5, from: NOW + H, until: NOW + 5 * H },
    { about: 'a:low', title: 'Low', importance: 2, until: NOW + H },
    { about: 'a:high', title: 'High', importance: 4, from: NOW - H, until: NOW + H },
    { about: 'a:gone', title: 'Gone', importance: 5, until: NOW - 1 }
  ] };
  assert.deepEqual(K.active(kb, NOW).map((i) => i.about), ['a:high', 'a:low']);
});

test('an item about a calendar event becomes that event\'s card: one card, not two', () => {
  const events = [{ title: 'Dentist', start: NOW + 2 * H, end: NOW + 3 * H, location: '' },
                  { title: 'Standup', start: NOW + 4 * H, end: NOW + 4.5 * H, location: '' }];
  const item = { about: 'event:dentist-dec-11', title: 'Dentist', detail: 'Bring the new insurance card', importance: 3, until: NOW + 3 * H };
  const cards = C.build(desk([item], events));
  const know = cards.filter((c) => c.about === 'event:dentist-dec-11');
  assert.equal(know.length, 1);
  assert.match(know[0].title, /Dentist/);
  assert.match(know[0].body, /insurance/);
  const cal = cards.filter((c) => c.rate === 'next');
  assert.equal(cal.length, 1);
  assert.ok(!/Dentist/.test(cal[0].title + cal[0].body + cal[0].items), 'the calendar card leaves the dentist out');
});

test('a lone event joined to an item leaves no "No meetings left" card', () => {
  const events = [{ title: 'Dentist', start: NOW + 2 * H, end: NOW + 3 * H, location: '' }];
  const cards = C.build(desk([{ about: 'event:dentist', title: 'Dentist appointment', detail: 'Bring the card', importance: 3, until: NOW + 3 * H }], events));
  assert.equal(cards.filter((c) => c.rate === 'free').length, 0);
  assert.equal(cards.filter((c) => c.about === 'event:dentist').length, 1);
});

test('a must-not-miss item shows even on a run; a nice-to-know one does not', () => {
  const run = (imp) => C.build({ ctx: P.CTX.RUN, now: NOW, events: [], ratings: {}, run: { startedAt: NOW - 600000, distM: 2000 },
                                knowledge: [{ about: 'package:x', title: 'Package', detail: 'Signature needed by 2pm', importance: imp, until: NOW + H }] });
  assert.equal(run(5).filter((c) => c.about).length, 1);
  assert.equal(run(2).filter((c) => c.about).length, 0);
});
