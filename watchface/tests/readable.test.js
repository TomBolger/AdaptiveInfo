// What went wrong on a real screen: blank titles, sentences cut to "Zoe d…", two unlabelled
// forecast discs, and a card telling the wearer to "check local forecasts".
const test = require('node:test');
const assert = require('node:assert');
const P = require('../src/pkjs/protocol');
const Pk = require('../src/pkjs/pack');
const text = require('../src/pkjs/text');
const Cm = require('../src/pkjs/composer');
const { SIZE, KIND } = P;

test('text for the watch is cut between characters, within its bytes', () => {
  const t = text.fitBytes('First up: Dentist appointment · Zoe', 31);
  assert.ok(text.bytes(t) <= 31);
  assert.match(t, /…$/);
  assert.equal(text.fitBytes('Short', 31), 'Short');
  assert.equal(text.fitBytes('·'.repeat(20), 31), '·'.repeat(14) + '…');
});

test('cards that send you off to find something out are caught; check-in and check out are not', () => {
  assert.ok(text.sendsOff('Check local forecast', 'Check local forecasts for snow'));
  assert.ok(text.sendsOff('Roads', 'Monitor road conditions before you leave'));
  assert.ok(text.sendsOff('Package', 'Look up tracking in the UPS app'));
  assert.ok(!text.sendsOff('Check in: UA123', 'Fri 8am'));
  assert.ok(!text.sendsOff('Check out Tavolata', 'Great pasta, 5 min walk'));
  assert.ok(!text.sendsOff('Zoe dentist form', 'Fill in the new-patient form tonight'));
});

test('the composer\'s own send-off cards are dropped', () => {
  const plan = Cm.clean({ cards: [{ own: { title: 'Check local forecast', body: 'Check local forecasts for snow', icon: 'cloud' }, size: 'T' },
                                  { own: { title: ' ', body: 'No title', icon: 'spark' }, size: 'S' },
                                  { own: { title: 'Snow by 6am', body: '3 to 5 inches overnight', icon: 'snow' }, size: 'S' }] }, [], 0, 'gabbro', ['Snow 3-5 inches by 6am']);
  assert.equal(plan.cards.length, 1);
  assert.equal(plan.cards[0].own.title, 'Snow by 6am');
});

function textCard(id, title, body, prio, asked) {
  return { id, kind: KIND.TEXT, size: SIZE.S, title, body, items: '', prio, asked };
}

test('a sentence is never squeezed into one cell; with its line forms, all three cards show', () => {
  const cards = [
    Object.assign(textCard(1, 'Bed by 10:50pm', '8 h before Dentist (Zoe) at 7:50am', 6), { glance: { value: '10:50pm', label: 'Bedtime' } }),
    Object.assign(textCard(2, 'Zoe dentist form', 'Fill in the new-patient form tonight', 5), { line: 'Fill it in tonight' }),
    Object.assign(textCard(3, 'REI package arriving', 'UPS by 8pm, signature needed', 5), { line: 'By 8pm, sign for it' })
  ];
  const placed = Pk.pack(cards);
  for (const c of placed) {
    if (c.size === SIZE.T || c.size === SIZE.Q) assert.ok(Pk.glance(c), c.title + ' has no short form for one cell');
    assert.ok(Pk.shownAt(c, c.size, c.col, c.row) >= Pk.READABLE, c.title + ' reads ' + Pk.shownAt(c, c.size, c.col, c.row));
  }
  assert.equal(placed.length, 3);
});

test('an hour-by-hour forecast in one row: the next four hours across it; with fewer, a labelled line', () => {
  const few = Pk.shortForm({ id: 1, kind: KIND.HOURLY, size: SIZE.S, title: '33° Cloudy', body: 'H 36° L 28°', items: 'Now\t33 3 -1\n10p\t32 3 -1' });
  assert.equal(few.kind, KIND.TEXT);
  assert.equal(few.title, '33° Cloudy');
  assert.equal(few.items, '');
  const items = 'Now\t33 2 88\n6p\t33 2 88\n7p\t33 5 89\n8p\t34 5 89\n9p\t34 5 90';
  for (const platform of ['gabbro', 'emery']) for (const row of [0, 1, 2, 3]) {
    const c = Pk.shortForm({ id: 1, kind: KIND.HOURLY, size: SIZE.S, col: 0, row, title: '33° Cloudy', body: 'Snow from 7pm', items }, platform);
    assert.equal(c.kind, KIND.HOURLY, platform + ' row ' + row);
    assert.equal(require('../src/pkjs/measure').card(c, SIZE.S, 0, row, platform).shown, 1, platform + ' row ' + row + ': four hours fit');
  }
});
