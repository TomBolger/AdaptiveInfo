const test = require('node:test');
const assert = require('node:assert');
const K = require('../src/pkjs/pack');
const P = require('../src/pkjs/protocol');
const S = P.SIZE;

function cellsOf(placed) {
  const grid = [[0, 0], [0, 0], [0, 0], [0, 0]];
  placed.forEach(c => {
    const u = K.UNITS[c.size];
    for (let y = c.row; y < c.row + u[1]; y++) for (let x = c.col; x < c.col + u[0]; x++) {
      assert.strictEqual(grid[y][x], 0, 'cards overlap at ' + x + ',' + y);
      grid[y][x] = c.id;
    }
  });
  return grid;
}
const emptyRows = g => g.filter(r => !r[0] && !r[1]).length;
const text = (id, prio, body, size) => ({ id, prio, kind: P.KIND.TEXT, size: size || S.S, title: 'T', body });

test('three short cards leave no empty row', () => {
  const placed = K.pack([text(1, 7, 'Rain at 3pm, take a coat'), text(2, 6, 'Lunch with Sam at noon'),
                         text(3, 5, 'Package arrives today by 8pm from REI')]);
  assert.strictEqual(placed.length, 3);
  assert.strictEqual(emptyRows(cellsOf(placed)), 0);
});

test('two short cards grow to fill the screen rather than leave it half empty', () => {
  const placed = K.pack([text(1, 7, 'Rain at 3pm'), text(2, 6, 'Lunch at noon')]);
  assert.strictEqual(emptyRows(cellsOf(placed)), 0);
});

test('the most useful card reads first', () => {
  const placed = K.pack([{ id: 12, prio: 10, kind: P.KIND.MAP, size: S.M, minSize: S.M }, text(2, 8, 'Design review at 3, room 4B'),
                         { id: 1, prio: 6, kind: P.KIND.METRICS, size: S.S, items: 'a\t1' }]);
  assert.strictEqual(placed[0].id, 12);
  assert.ok(placed.find(c => c.id === 12).size === S.M || placed.find(c => c.id === 12).size === S.L);
});

test('a list gets a row for each of its items', () => {
  const placed = K.pack([{ id: 3, prio: 8, kind: P.KIND.LIST, size: S.S, items: 'Standup\t9:00\nReview\t15:00' }, text(4, 5, 'Mom birthday tomorrow')]);
  const list = placed.find(c => c.id === 3);
  assert.ok(list.size === S.M || list.size === S.L || list.size === S.Q);
});

test('the least useful card is left off when there is no room', () => {
  const long = n => 'x'.repeat(n);
  const placed = K.pack([text(1, 9, long(140), S.L), text(2, 8, long(70), S.M), text(3, 7, long(70), S.M), text(4, 1, long(70), S.M)]);
  assert.ok(!placed.some(c => c.id === 4));
  cellsOf(placed);
});

test('cards stay where they were when nothing better comes up', () => {
  const a = () => [text(1, 6, 'Lunch at noon with Sam'), text(2, 6, 'Rain later this afternoon')];
  const first = K.pack(a());
  const prev = K.positions(first);
  const again = K.pack(a(), { prev });
  assert.deepStrictEqual(K.positions(again), prev);
});

test('a screen-filling card takes the whole screen', () => {
  const placed = K.pack([{ id: 15, prio: 10, kind: P.KIND.NAV, size: S.FULL }, text(2, 9, 'x')]);
  assert.deepStrictEqual(placed.map(c => c.id), [15]);
});

test('the card that matters most gets the room', () => {
  const placed = K.pack([Object.assign(text(1, 7, 'Ski day: first chair at 8:30 · lifts open 8:30 to 4 · powder 6 inches'), { hero: true }),
                         text(2, 6, 'Chains required on 410')]);
  const a = placed.find(c => c.id === 1), b = placed.find(c => c.id === 2);
  assert.ok(K.UNITS[a.size][1] > K.UNITS[b.size][1], 'hero ' + a.size + ' vs ' + b.size);
});

const C = require('../src/pkjs/compose');
test('an insight about a meeting and the calendar card make one card, not two', () => {
  const now = new Date(2026, 11, 11, 10, 0).getTime(), H = 3600000;
  const d = { ctx: P.CTX.DESK, now, ratings: {}, events: [
    { id: 'a', title: 'Design review', start: now + 3.75 * H, end: now + 4.75 * H, location: 'Room 4B' }],
    insight: { title: 'Prep for review', body: 'Design review at 1:45: bring the printed deck', icon: 'calendar' } };
  const cards = C.build(d);
  const about = cards.filter(c => (c.keys || [c.key]).indexOf('event:design-review') >= 0);
  assert.strictEqual(about.length, 1, cards.map(c => c.title).join(' | '));
});

test('a sentence never lands in one cell', () => {
  const s = 'Two clear hours before the review: good time for the budget doc';
  for (const z of [S.Q, S.T]) assert.strictEqual(K.fit(text(1, 5, s), z), 0);
  const placed = K.pack([text(1, 8, s), text(2, 7, 'Lunch with Sam at noon today')]);
  placed.forEach(c => assert.ok([S.Q, S.T].indexOf(c.size) < 0, 'card ' + c.id + ' at ' + c.size));
});

test('a value with a label reads in one cell, and shows its short form there', () => {
  const wx = Object.assign(text(1, 6, 'H 7° L 1° · wind 20'), { title: '4° Cloudy', glance: { value: '4°', label: 'Cloudy' } });
  assert.ok(K.fit(wx, S.Q) >= K.READABLE);
  const q = K.shortForm(Object.assign({}, wx, { size: S.Q, col: 1, row: 1 }));
  assert.strictEqual(q.body, '4°');
  assert.strictEqual(q.title, 'Cloudy');
  // A value nobody could place is not a one-cell form: one cell shows it with its label.
  const t = K.shortForm(Object.assign({}, wx, { size: S.T, col: 0, row: 1 }));
  assert.strictEqual(t.body, '4° Cloudy');
});

test('a narrow column only for short words', () => {
  assert.ok(K.fit(text(1, 5, 'Bring the printed deck and the budget numbers for the Q3 review with Dana and the team'), S.V3) < 0.75);
  assert.ok(K.fit(Object.assign(text(1, 5, 'Milk, eggs, bread'), { title: 'Shopping' }), S.V3) >= 0.85);
});

test('a body of parts leaves its last parts off in one row rather than scroll', () => {
  const c = Object.assign(text(1, 5, '38°, feels 31° · wind 14mph · dark at 1:20pm'), { title: 'Light rain 1pm' });
  assert.ok(K.fit(c, S.S) >= 0.75);
  const placed = K.pack([c, text(2, 9, 'x'.repeat(10), S.S)]);
  const one = placed.find(x => x.id === 1);
  one.size = S.S;
  assert.match(K.shortForm(one).body, /^38°, feels 31°/);
});

test('the composer writes to budgets measured from the watch fonts', () => {
  const g = K.budgets('gabbro'), e = K.budgets('emery');
  assert.ok(g.line >= 20 && g.line <= 32, 'gabbro line ' + g.line);
  assert.ok(g.value >= 6 && g.value <= 10, 'gabbro value ' + g.value);
  assert.ok(e.M < g.M, 'emery holds less');
});

test('a card that is only a value and its label says them under its title', () => {
  const c = { id: 1, prio: 6, kind: P.KIND.TEXT, size: S.S, title: 'Weather', body: '', glance: { value: '39°', label: 'Partly cloudy' } };
  const placed = K.pack([c, text(2, 5, 'Arrives by 8pm', S.S)]).map(x => K.shortForm(x));
  const w = placed.find(x => x.id === 1);
  assert.ok(w.size === S.Q || /39° Partly cloudy/.test(w.body), w.size + ' ' + w.body);
  const s = K.shortForm(Object.assign({}, c, { size: S.S, col: 0, row: 1 }));
  assert.strictEqual(s.body, '39° Partly cloudy');
});

const emptyCells = g => g.reduce((n, r) => n + (r[0] ? 0 : 1) + (r[1] ? 0 : 1), 0);
const value = (id, prio, v, label, extra) => Object.assign({ id, prio, kind: P.KIND.TEXT, size: S.Q, title: label, body: '', glance: { value: v, label } }, extra);

test('a half-width card the composer wanted never leaves the other half blank: a lower card fills it', () => {
  const placed = K.pack([value(1, 9, '45m', 'Dentist', { want: S.Q }), Object.assign(text(2, 8, 'Rain from 3pm, take a coat'), { want: S.M }),
                         Object.assign(text(3, 1, 'Library open till 8pm'), { filler: true, small: true }),
                         Object.assign(value(4, 0.9, '39°', 'Cloudy'), { filler: true, small: true })]);
  assert.strictEqual(emptyCells(cellsOf(placed)), 0, JSON.stringify(placed.map(c => [c.id, c.size, c.col, c.row])));
});

test('no lower card to fill with: the card takes the room rather than leave it blank', () => {
  const placed = K.pack([value(1, 9, '45m', 'Dentist', { want: S.Q }), Object.assign(text(2, 8, 'Rain from 3pm, take a coat'), { want: S.M })]);
  assert.strictEqual(emptyCells(cellsOf(placed)), 0);
});

test('room nothing can use is left at the top, for the clock', () => {
  const placed = K.pack([Object.assign(text(1, 8, 'Rain from 3pm, take a coat'), { size: S.M, fixed: true }),
                         Object.assign(text(2, 6, 'Lunch with Sam'), { size: S.S, fixed: true })]);
  assert.ok(placed.every(c => c.row >= 1), 'the top row is the one left: ' + JSON.stringify(placed.map(c => [c.id, c.row])));
});

test('a temporary card is third in line: the long-lived ones below the first two make room', () => {
  const placed = K.pack([text(1, 8, 'Rain from 3pm'),
                         text(2, 8, 'Standup at 10am'),
                         text(4, 7, 'Gym closes at 9pm tonight'), text(5, 6, 'Library open till 8pm'),
                         Object.assign(text(3, 2, 'Cider at Brick West'), { temp: true })]);
  assert.ok(placed.some(c => c.id === 3), 'the idea is on');
  assert.ok(placed.some(c => c.id === 1) && placed.some(c => c.id === 2), 'the two that matter most stay');
});

test('arranged with room left at the top: the clock grows into it', () => {
  const C = require('../src/pkjs/compose');
  const d = { ctx: P.CTX.DESK, now: Date.now(), platform: 'gabbro' };
  const layout = C.arrange(d, [Object.assign(text(1, 8, 'Rain from 3pm, take a coat'), { size: S.M, fixed: true }),
                               Object.assign(text(2, 7, 'Lunch with Sam'), { size: S.S, fixed: true })]);
  assert.ok(layout.cards.every(c => c.row >= 1));
  assert.strictEqual(layout.calm, true);
});

// From a watch: a map card that matters most, beside facts the agent gathered with long words.
const watchCards = (fittable) => {
  const know = (id, prio, title, body) => ({ rate: 'know.event', id, prio, kind: P.KIND.TEXT, size: S.L, title, body, group: 'g' + id, fittable });
  return [{ id: 5, prio: 10, kind: P.KIND.MAP, size: S.M, minSize: S.M, title: 'Zoe Pickup · leave 4:59', body: '10 min · clear', group: 'travel' },
          know(60, 7.9, 'Rubber Chicken Game Tonight', 'Doors 4:30 PM, arrive 5 PM. LC seating sec 102-123. Halftime dance signup at the booth.'),
          know(61, 7.2, 'Rubber Chicken Event', 'Operation: Take Chuck home at Numerica Veterans Arena. Doors open 4:30'),
          know(63, 5.8, 'PebbleRemote Granted Access', 'PebbleRemote was granted access to Tesla Account on Tue, Dec 15, 2026.'),
          know(65, 4.4, 'GitHub Build Failures', 'Build workflows failed on two repositories (APK job) this morning.')];
};

test('the most useful card is never left off for a less useful one; no card is a headline alone', () => {
  const placed = K.pack(watchCards(false), { platform: 'gabbro' });
  assert.ok(placed.some(c => c.id === 5), 'the trip is on');
  assert.equal(emptyRows(cellsOf(placed)), 0);
  placed.filter(c => c.id !== 5).forEach(c => assert.ok(String(K.shortForm(c, 'gabbro').body).length > 0, c.title + ' says something'));
});

test('cards the AI can word go where it can write them for the room, and say which rooms need words', () => {
  const placed = K.pack(watchCards(true), { platform: 'gabbro' });
  assert.equal(placed[0].id, 5);
  assert.ok(placed.length >= 2, 'more cards: ' + placed.map(c => c.title));
  assert.ok(placed.every(c => c.size !== S.S), 'words get two rows or more');
  const need = placed.map(c => K.fitNeed(c, 'gabbro')).filter(Boolean);
  assert.ok(need.length >= 1, 'words to write');
  need.forEach(n => assert.ok(n.room.title > 10 && n.room.body > 10, JSON.stringify(n)));
  // Written for the room, they show, whole.
  const c = placed.find(x => K.fitNeed(x, 'gabbro'));
  const n = K.fitNeed(c, 'gabbro');
  c.fit = { [n.key]: { title: c.title.slice(0, n.room.title), body: 'Doors 4:30 · sec 102'.slice(0, n.room.body) } };
  assert.equal(K.fitNeed(c, 'gabbro'), null);
  assert.equal(K.shortForm(c, 'gabbro').body, 'Doors 4:30 · sec 102'.slice(0, n.room.body));
});

test('on a round face the short card takes the narrow bottom row, and the long one the wider row above', () => {
  const lead = { id: 1, prio: 10, kind: P.KIND.MAP, size: S.M, minSize: S.M, maxSize: S.M, title: 'Zoe Pickup · leave 4:57', body: '13 min · clear' };
  const wx = { id: 2, prio: 10, kind: P.KIND.TEXT, size: S.S, maxSize: S.S, title: 'Cloudy 5pm', body: '33°, feels 28°', group: 'weather' };
  const mail = { id: 3, prio: 9.5, kind: P.KIND.TEXT, size: S.S, maxSize: S.S, title: 'Trust transfer', body: 'Sheryl sent Leslie’s info', group: 'mail' };
  const M = require('../src/pkjs/measure');
  // The mail's words read whole in the third row and not in the bottom one; the weather's in both.
  assert.ok(M.card(mail, S.S, 0, 2, 'gabbro').shown >= 0.97 && M.card(mail, S.S, 0, 3, 'gabbro').shown < 0.97, 'the case');
  const placed = K.pack([lead, wx, mail], { platform: 'gabbro' });
  const at = id => placed.find(c => c.id === id);
  assert.strictEqual(at(1).row, 0);
  assert.strictEqual(at(3).row, 2, JSON.stringify(placed.map(c => [c.id, c.size, c.row])));
  assert.strictEqual(at(2).row, 3);
});

test('one card per thing: of two about the same thing, the sooner one (today, not tomorrow)', () => {
  const H = 3600000, T = Date.now();
  const tomorrow = { id: 63, prio: 10, kind: P.KIND.TEXT, title: 'Zoe Pickup', body: 'Roosevelt Elementary · tomorrow', name: 'Zoe Pickup', about: 'event:zoe-pickup', when: T + 24 * H };
  const now = { id: 62, prio: 9.98, kind: P.KIND.TEXT, title: 'Now · Zoe Pickup', body: '7 min drive', name: 'Zoe Pickup', about: 'trip:zoe-pickup', when: T - 0.2 * H };
  assert.deepStrictEqual(K.distinct([tomorrow, now]).map(c => c.id), [62]);
  // The same subject under two headings, no times: the more useful one.
  const a = { id: 61, prio: 7, kind: P.KIND.TEXT, title: 'Contact Leslie Ann Fisher', body: 'Sheryl replied', about: 'alert:trust-transfer' };
  const b = { id: 65, prio: 5.4, kind: P.KIND.TEXT, title: 'Reply on Trust Transfer', body: 'About the advisor', about: 'message:trust-transfer' };
  assert.deepStrictEqual(K.distinct([b, a]).map(c => c.id), [61]);
  // Different things stay.
  assert.strictEqual(K.distinct([a, now]).length, 2);
});

test('a half-width card with nothing to go beside it leaves no hole: it takes the full width', () => {
  const half = (id, prio, x) => Object.assign(value(id, prio, '33°', 'Cloudy', {}), { rate: 'weather' }, x);
  const words = (id, prio, body) => ({ id, prio, rate: 'know.message', kind: P.KIND.TEXT, size: S.M, title: 'Permit approved', body });
  for (const platform of ['gabbro', 'emery']) for (const pin of [S.T, S.Q, S.V3, S.V4]) {
    const placed = K.pack([half(1, 9, { pinSize: pin, pin: true }), words(2, 8, 'The city signed off on the deck'), words(3, 7, 'Three due tomorrow, one on hold')], { platform });
    const g = cellsOf(placed);
    g.forEach((r) => assert.equal(!!r[0], !!r[1], platform + ' ' + pin + ': ' + JSON.stringify(g)));
    assert.ok(placed.some((c) => c.id === 1));
  }
  // With something for the other half, a pinned shape stays its shape.
  const two = K.pack([half(1, 9, { pinSize: S.Q, pin: true }), value(2, 8, '38%', 'Car', { pinSize: S.Q, pin: true })], { platform: 'gabbro' });
  assert.deepStrictEqual(two.map((c) => c.size), [S.Q, S.Q]);
});

test('weather and an event go one above the other, not side by side, unless you like them that way', () => {
  const P = require('../src/pkjs/protocol');
  const pk = require('../src/pkjs/pack');
  const make = (shapes) => [
    { id: 1, prio: 7, kind: P.KIND.HOURLY, title: '42° Cloudy', body: 'High 45', items: '3p\t42\t1\n4p\t41\t1\n5p\t40\t1\n6p\t39\t1', glance: { value: '42°', label: 'Cloudy' }, shapes },
    { id: 2, prio: 6, kind: P.KIND.TEXT, title: 'Zoe pickup', body: 'Leave by 2:50, bring the permission slip', glance: { value: '45m', label: 'Zoe pickup' }, shapes }];
  for (const platform of ['gabbro', 'emery']) {
    pk.pack(make(), { platform }).forEach((c) => assert.equal(pk.UNITS[c.size][0], 2, platform + ' size ' + c.size));
    const liked = pk.pack(make({ [P.SIZE.V4]: 6 }), { platform });
    assert.ok(liked.some((c) => c.size === P.SIZE.V4), platform + ': a half you rated best is still used');
  }
});
