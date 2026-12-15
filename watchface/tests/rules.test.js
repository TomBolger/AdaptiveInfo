// Your rules (rules.js): lasting corrections the face enforces itself.
global.localStorage = { _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
const test = require('node:test');
const assert = require('node:assert');
const rules = require('../src/pkjs/rules');
const calendar = require('../src/pkjs/calendar');
const talk = require('../src/pkjs/talk');

const TUE = new Date(2026, 11, 15, 15, 0).getTime(), WED = new Date(2026, 11, 16, 15, 0).getTime();

test('"no Zoe pickup on Tuesdays" takes out Tuesday\'s pickups however they are worded, and keeps Wednesday\'s', () => {
  localStorage._d = {};
  assert.equal(rules.add('Zoe pickup', ['Tuesday']), 'No cards about "zoe pickup" on Tuesdays.');
  const items = [
    { about: 'trip:school-pickup', title: 'Zoe Pickup', detail: 'Roosevelt Elementary', time: new Date(2026, 11, 15, 17, 15).getTime() },
    { about: 'event:zoe', title: 'Pick up Zoe', time: new Date(2026, 11, 15, 17, 15).getTime() },
    { about: 'pickup:zoe', title: 'Zoe Pickup', time: new Date(2026, 11, 16, 17, 15).getTime() },
    { about: 'package:rei', title: 'REI package', time: TUE }];
  assert.deepEqual(rules.items(items, TUE).map((i) => i.about), ['pickup:zoe', 'package:rei']);
  calendar._setForTest([{ title: 'Zoe pickup', start: TUE + 2 * 3600000, end: TUE + 3 * 3600000 }, { title: 'Zoe pickup', start: WED + 2 * 3600000, end: WED + 3 * 3600000 }]);
  assert.equal(calendar.all().length, 1);
  assert.equal(calendar.all()[0].start, WED + 2 * 3600000);
  assert.match(rules.lines()[0], /Tuesdays/);
});

test('days: weekends, weekdays, short names; no days means every day; removing by words', () => {
  assert.deepEqual(rules.parseDays(['weekends']), [0, 6]);
  assert.deepEqual(rules.parseDays('tues, thu'), [2, 4]);
  localStorage._d = {};
  rules.add('recipe ideas');
  assert.ok(rules.blocks('Recipe idea: miso salmon', WED));
  assert.equal(rules.remove('recipe'), 1);
  assert.ok(!rules.blocks('Recipe idea: miso salmon', WED));
});

test('the chat agent\'s block_cards tool makes a rule', () => {
  assert.deepEqual(talk._toolAction('block_cards', { words: 'Zoe pickup', days: ['Tuesday'] }), { block: { words: 'Zoe pickup', days: ['Tuesday'] } });
});
