const test = require('node:test');
const assert = require('node:assert');
const A = require('../src/pkjs/composer');
const C = require('../src/pkjs/compose');
const P = require('../src/pkjs/protocol');
const S = P.SIZE;

const NOW = new Date(2026, 11, 12, 9, 0).getTime(), H = 3600000;
function desk(extra) {
  return Object.assign({ ctx: P.CTX.DESK, now: NOW, ratings: {}, weather: null,
    events: [{ id: 'a', title: 'Design review', start: NOW + 2 * H, end: NOW + 3 * H, location: 'Room 4B' },
             { id: 'b', title: 'Lunch with Sam', start: NOW + 3.5 * H, end: NOW + 4.5 * H, location: '' }],
    knowledge: [{ about: 'package:rei', title: 'REI package today', detail: 'Arrives by 8pm', importance: 3, until: NOW + 10 * H }],
    insight: { title: 'Focus block', body: 'Two clear hours before the review: good time for the budget doc', icon: 'clock' } }, extra || {});
}

test('the plan names cards by what they are about, and the prompt offers them', () => {
  const cands = C.build(desk());
  const text = A.prompt({ now: NOW, situation: { ctx: 'desk' }, cands });
  cands.forEach(c => assert.ok(text.indexOf(JSON.stringify(A.ref(c))) >= 0, 'offered ' + A.ref(c)));
  assert.ok(/words: yours/.test(text) && /live/.test(text));
});

test('a plan scores every card and words its own; live cards keep their words; all compete for the screen', () => {
  const cands = C.build(desk());
  const cal = cands.find(c => c.rate === 'next'), pkg = cands.find(c => c.about === 'package:rei');
  const plan = A.clean({ situation: 'Morning at the desk', color: 'purple', cards: [
    { ref: A.ref(pkg), score: 9, title: 'REI box today', line: 'By 8pm: someone home?', body: 'By 8pm: someone home?' },
    { ref: A.ref(cal), score: 4, title: 'Hacked' },
    { ref: 'nonsense', score: 10 }] }, cands, NOW);
  assert.strictEqual(plan.cards.length, 2);
  const out = A.apply(plan, cands, C.card);
  assert.strictEqual(out.length, cands.length, 'every candidate stays in the running');
  assert.strictEqual(out.find(c => c.about === 'package:rei').prio, 9);
  const layout = C.arrange(Object.assign(desk(), { plan }), cands);
  const k = layout.cards.find(c => c.rate === 'know.package'), n = layout.cards.find(c => c.rate === 'next');
  assert.ok(k && n, 'both on: ' + layout.cards.map(c => c.rate));
  assert.strictEqual(k.title, 'REI box today');
  assert.notStrictEqual(n.title, 'Hacked');
  assert.ok(k.row <= n.row, 'the higher score reads first');
  assert.strictEqual(layout.railColor, P.COLOR.purple);
});
test('the plan holds while values change, and an urgent new card joins it', () => {
  const cands = C.build(desk());
  const cal = cands.find(c => c.rate === 'next');
  const plan = A.clean({ cards: [{ ref: A.ref(cal), size: 'M' }] }, cands, NOW);
  // 50 minutes later: the countdown changed; a new alert arrived
  const later = C.build(desk({ now: NOW + 50 * 60000 }));
  later.push(C.card({ id: 41, size: S.S, title: 'Tornado warning', body: 'Take shelter', prio: 10 }));
  later[later.length - 1].rate = 'sig.alert';
  const out = A.apply(plan, later, C.card);
  assert.ok(out.some(c => c.rate === 'next'));
  assert.ok(out.some(c => c.title === 'Tornado warning'));
});

test('its own cards carry what they are about, so dismissing one works', () => {
  const cands = C.build(desk());
  const plan = A.clean({ cards: [{ own: { title: 'Leave by 10:40', body: 'Review is across town', icon: 'car', about: 'event:design-review' }, size: 'S' }] }, cands, NOW, 'gabbro', ['Leave by 10:40 for the review']);
  const own = A.apply(plan, cands, C.card).find(c => c.rate === 'composer');
  assert.strictEqual(own.key, 'own:event:design-review');
  assert.strictEqual(own.id, A.ID_OWN);
});

test('the signature ignores live values but not what is on offer', () => {
  const a = A.signature(2, C.build(desk())), b = A.signature(2, C.build(desk({ now: NOW + 5 * 60000 })));
  assert.strictEqual(a, b);
  const c = A.signature(2, C.build(desk({ knowledge: [] })));
  assert.notStrictEqual(a, c);
});

test('forms that overrun their room on this watch are dropped, not cut', () => {
  const cands = C.build(desk());
  const plan = A.clean({ cards: [{ own: { title: 'Bedtime', line: 'x'.repeat(60), value: '10:50pm tonight', label: 'Bed', body: 'Sleep by 10:50pm', icon: 'moon' } }] }, cands, NOW, 'gabbro', ['Bedtime 10:50pm']);
  const o = plan.cards[0].own;
  assert.strictEqual(o.line, undefined);
  assert.strictEqual(o.value, undefined);
  assert.strictEqual(o.body, 'Sleep by 10:50pm');
});

test('the instructions carry the room measured for each watch', () => {
  assert.ok(A.system('emery').indexOf('rectangular') >= 0);
  assert.ok(A.system('gabbro').indexOf('at most ' + require('../src/pkjs/pack').budgets('gabbro').line + ' characters') >= 0);
});

test('a card of its own stating a number found nowhere in the facts is dropped', () => {
  const cands = C.build(desk());
  const plan = A.clean({ cards: [
    { own: { title: 'Bedtime', value: '22:00', label: 'Bedtime', icon: 'moon' } },
    { own: { title: 'REI box', line: 'By 8pm today', icon: 'gift' } },
    { own: { title: 'Snow tomorrow', line: 'Light snow all day', icon: 'snow' } }] }, cands, NOW);
  assert.deepStrictEqual(plan.cards.map(p => p.own.title), ['REI box', 'Snow tomorrow']);
  assert.ok(A.madeUp({ value: '22:00' }, A.factsOf(cands)));
  assert.ok(!A.madeUp({ line: 'Review at 11:00' }, A.factsOf(cands, ['Design review 11:00'])));
});

test('likes are offered as preferences, not as facts', () => {
  const text = A.prompt({ now: NOW, situation: { ctx: 'home' }, cands: C.build(desk()), likes: ['Snow tomorrow'], twelve: true });
  assert.match(text, /preferences only, NOT facts/);
  assert.match(text, /12-hour/);
});

test('a sentence never lands in one cell, whatever the plan asked', () => {
  const cands = C.build(desk());
  const pkg = cands.find(c => c.about === 'package:rei');
  const plan = A.clean({ cards: [{ ref: A.ref(pkg), size: '1x1',
    body: 'Arrives by 8pm today: someone needs to be home to sign for it, or it goes back to the depot.' }] }, cands, NOW);
  const layout = C.arrange(Object.assign(desk(), { plan }), cands);
  const k = layout.cards.find(c => c.about === 'package:rei');
  assert.notStrictEqual(k.size, S.T, 'a sentence has no one-cell form');
});
