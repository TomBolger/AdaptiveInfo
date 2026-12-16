const test = require('node:test');
const assert = require('node:assert');
const R = require('../src/pkjs/read');
const A = require('../src/pkjs/composer');
const C = require('../src/pkjs/compose');
const P = require('../src/pkjs/protocol');

const NOW = new Date(2026, 11, 13, 19, 0).getTime(), H = 3600000;

test('a read card stays away while it is the same news', () => {
  const gem = { rate: 'sig.meteors', key: 'sky:meteors:geminids:2026', title: 'Geminids peak tonight', prio: 5, keyUntil: NOW + 15 * H };
  const L = R.mark([], [gem], NOW);
  assert.ok(R.has(L, Object.assign({}, gem, { title: 'Geminids peak tonight' }), NOW + H));
  // A different shower is news again, and so is the same one once its night is over.
  assert.ok(!R.has(L, { rate: 'sig.meteors', key: 'sky:meteors:ursids:2026', title: 'Ursids peak tonight', prio: 5 }, NOW + H));
  assert.ok(!R.has(L, gem, NOW + 16 * H));
});

test('a read event comes back when it turns urgent, and a changed forecast is news', () => {
  let L = R.mark([], [{ key: 'event:dentist', title: 'in 3h · Dentist', prio: 6, keyUntil: NOW + 5 * H }], NOW);
  assert.ok(R.has(L, { key: 'event:dentist', title: 'in 2h · Dentist', prio: 6 }, NOW + H));
  assert.ok(!R.has(L, { key: 'event:dentist', title: 'in 5m · Dentist', prio: 9.5 }, NOW + 3 * H));
  L = R.mark(L, [{ rate: 'weather', title: 'Partly cloudy', prio: 4 }], NOW);
  assert.ok(R.has(L, { rate: 'weather', title: 'Partly cloudy', prio: 4 }, NOW + H));
  assert.ok(!R.has(L, { rate: 'weather', title: 'Rain soon', prio: 4 }, NOW + H));
  assert.ok(!R.has(L, { rate: 'weather', title: 'Partly cloudy', prio: 4 }, NOW + 12 * H), 'a new day');
});

test('a card the composer wrote, once read, also keeps the card it was about away', () => {
  const L = R.mark([], [{ rate: 'composer', title: 'Geminids tonight', origTitle: 'Geminids tonight', prio: 6 }], NOW);
  assert.ok(R.has(L, { rate: 'sig.meteors', key: 'sky:meteors:geminids:2026', title: 'Geminids peak tomorrow night', prio: 4 }, NOW));
  assert.ok(!R.has(L, { rate: 'sig.wind', title: 'Wind advisory', prio: 4 }, NOW));
});

function desk(extra) {
  return Object.assign({ ctx: P.CTX.DESK, now: NOW - 9 * H, ratings: {}, weather: null, platform: 'gabbro',
    events: [{ id: 'a', title: 'Design review', start: NOW - 7 * H, end: NOW - 6 * H, location: 'Room 4B' },
             { id: 'b', title: 'Lunch with Sam', start: NOW - 5.5 * H, end: NOW - 4.5 * H, location: '' }],
    knowledge: [{ about: 'package:rei', title: 'REI package today', detail: 'Arrives by 8pm', importance: 3, until: NOW + H }],
    insight: { title: 'Focus block', body: 'Two clear hours before the review: good time for the budget doc', icon: 'clock' } }, extra || {});
}

test('marking one card read leaves no gap: the rest of the plan fills its room at once', () => {
  const cands = C.build(desk());
  const cal = cands.find(c => c.rate === 'next'), pkg = cands.find(c => c.about === 'package:rei');
  const plan = A.clean({ situation: 'Desk', cards: [{ ref: A.ref(pkg) }, { ref: A.ref(cal), hero: true }] }, cands, NOW - 9 * H);
  const before = C.arrange(Object.assign(desk(), { plan }), cands);
  assert.strictEqual(before.cards.length, 2);
  const gone = before.cards.find(c => c.rate === 'next');
  const read = R.mark([], [gone], NOW - 9 * H);
  const d = desk({ plan, read });
  const after = C.arrange(d, C.build(d));
  assert.ok(!after.cards.some(c => c.rate === 'next'), 'the read card is gone');
  assert.ok(after.cards.some(c => c.rate === 'know.package'), 'the rest stays');
  assert.ok(after.cards.length >= 2, 'its room goes to another card: ' + after.cards.map(c => c.title).join(', '));
});

test('the composer hears which cards are read, and that a dismiss is not a request for new cards', () => {
  const text = A.prompt({ now: NOW, situation: { ctx: 'desk' }, cands: [], read: ['Geminids peak tonight'], dismissed: 'Geminids peak tonight' });
  assert.ok(/Already read/.test(text) && /Geminids peak tonight/.test(text));
  assert.ok(/did not ask for new cards/.test(text));
});

test('tiers: read once is tier 2, read again tier 3; the best tier-2 card only just beats the weakest new one', () => {
  const idea = { rate: 'idea.recipe', title: 'Miso salmon bowl', prio: 6 };
  let L = R.mark([], [idea], NOW);
  assert.strictEqual(R.tier(L, idea, NOW + H), 2);
  L = R.mark(L, [idea], NOW + H);
  assert.strictEqual(R.tier(L, idea, NOW + 2 * H), 3);
  assert.strictEqual(R.tier(L, { rate: 'idea.recipe', title: 'Lamb tagine', prio: 6 }, NOW + 2 * H), 1, 'a different idea is news');
  assert.ok(R.tierPrio(10, 2) > 1 && R.tierPrio(10, 2) < 1.5, 'the most useful tier-2 card: just over a barely useful new one');
  assert.ok(R.tierPrio(10, 3) < R.tierPrio(2, 2), 'tier 3 under all but the weakest of tier 2');
});

test('a card about where you are is read there, and news again once you have moved on', () => {
  const here = { lat: 47.65, lon: -117.41 }, park = { rate: 'idea.location', title: 'Liberty Park', prio: 4 };
  const L = R.mark([], [park], NOW, here);
  assert.strictEqual(R.tier(L, park, NOW + 20 * H, here), 2, 'still there the next day: still read');
  assert.strictEqual(R.tier(L, park, NOW + H, { lat: 47.67, lon: -117.41 }), 1, '2 km away: news again');
  const wx = { rate: 'weather', title: 'Partly cloudy', prio: 4 };
  assert.strictEqual(R.tier(R.mark([], [wx], NOW, here), wx, NOW + H, { lat: 47.67, lon: -117.41 }), 2, 'the weather does not care where you read it');
});

test('a read card comes back a tier down, and only when nothing new is left', () => {
  const cands = C.build(desk());
  const cal = cands.find(c => c.rate === 'next');
  const read = R.mark([], [cal], NOW - 9 * H);
  const built = C.build(desk({ read }));
  const again = built.find(c => c.rate === 'next');
  assert.strictEqual(again.tier, 2);
  assert.ok(again.prio < 1.5 && again.prio < built.find(c => c.rate === 'insight').prio, 'under every new card');
});
