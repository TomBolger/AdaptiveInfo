const test = require('node:test');
const assert = require('node:assert');

global.localStorage = { _d: {}, getItem(k) { return this._d[k] || null; }, setItem(k, v) { this._d[k] = String(v); } };
const net = require('../src/pkjs/net');
const store = require('../src/pkjs/store');
const talk = require('../src/pkjs/talk');
const chats = require('../src/pkjs/chats');
const notes = require('../src/pkjs/notes');

function screen(o) {
  return Object.assign({ time: 'Thu Dec 10 2026 12:05', ctx: 'drive', why: 'moving fast', driving: false, dest: null, cards: [], places: [], next: '', hidden: [] }, o);
}

function harness(sc) {
  const sent = [], acts = [];
  talk.init({
    screen: () => sc,
    act: (a) => { acts.push(a); return a.go !== undefined ? (a.go ? 'Route to ' + a.go + '.' : 'No route: just the map.') : a.hide ? 'Hid card ' + a.hide + '.' : a.remember ? 'Noted: ' + a.remember : ''; },
    send: (m) => sent.push(m)
  });
  return { sent, acts };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

test('with no key the rules ask about the guess and the places ahead; waiting through them all changes nothing', async () => {
  store.set({ geminiKey: '', claudeKey: '', openaiKey: '' });
  const h = harness(screen({ driving: true, dest: { name: 'Work', guess: true, why: 'your calendar' },
    places: [{ name: 'Burger Barn', km: 2, ahead: true }, { name: 'Home', km: 9, ahead: false }, { name: 'Gym', km: 4, ahead: true }] }));
  talk.prepare();
  await talk.begin();
  assert.equal(h.sent[0].qText, 'Going to Work?');
  talk.answer(h.sent[0].qId, false);
  assert.equal(h.sent[1].qText, 'Going to Burger Barn?');
  talk.answer(h.sent[1].qId, false);
  assert.equal(h.sent[2].qText, 'Going to Gym?');   // Home is behind you
  talk.answer(h.sent[2].qId, false);
  assert.deepEqual(h.acts, []);                      // waiting is never an answer that acts
  assert.equal(h.sent[3].qSay, 'OK, nothing changed');
  const c = chats.all()[0];
  assert.equal(c.kind, 'shake');
  assert.deepEqual(c.msgs.map((m) => m.who), ['agent', 'you', 'agent', 'you', 'agent', 'you', 'agent']);
});

test('a yes routes there and ends the questions', async () => {
  const h = harness(screen({ driving: true, places: [{ name: 'Burger Barn', km: 2, ahead: true }] }));
  talk.prepare();
  await talk.begin();
  talk.answer(h.sent[0].qId, true);
  assert.deepEqual(h.acts, [{ go: 'Burger Barn' }]);
  assert.equal(h.sent[1].qSay, 'Route to Burger Barn.');
});

test('over cards, the rules only offer changes a yes asks for; waiting never hides or scores', async () => {
  const h = harness(screen({ ctx: 'desk', cards: [{ n: 1, title: 'Sunny 52°', rate: 'weather' }, { n: 2, title: 'Recipe idea', rate: 'idea.recipe' }] }));
  talk.prepare();
  await talk.begin();
  assert.match(h.sent[0].qText, /^More cards like /);
  talk.answer(h.sent[0].qId, false);
  assert.match(h.sent[1].qText, /^More cards like /);
  talk.answer(h.sent[1].qId, true);
  assert.deepEqual(h.acts, [{ more: 'idea.recipe' }]);
  const h2 = harness(screen({ ctx: 'desk', cards: [{ n: 1, title: 'Sunny 52°', rate: 'weather' }] }));
  talk.prepare();
  await talk.begin();
  talk.answer(h2.sent[0].qId, false);
  talk.answer(h2.sent[1].qId, false);
  assert.deepEqual(h2.acts, []);
  assert.equal(h2.sent[2].qSay, 'OK, nothing changed');
});

test('whatever the agent writes, a "no" branch loses its actions', () => {
  const t = talk.clean({ q: 'Lunch?', yes: { do: [{ go: 'Burger Barn' }] }, no: { do: [{ go: null }, { hide: 1, minutes: 60 }], say: 'Map only', q: 'Gym?', yes: { do: [{ go: 'Gym' }] }, no: { do: [{ less: 'weather' }] } } }, 0);
  assert.deepEqual(t.yes.do, [{ go: 'Burger Barn' }]);
  assert.equal(t.no.do, undefined);
  assert.deepEqual(t.no.yes.do, [{ go: 'Gym' }]);
  assert.equal(t.no.no.do, undefined);
});

test('the agent writes the tree in one quick call; at most three questions on any path', async () => {
  store.set({ claudeKey: 'sk-a', agentProvider: 'claude', claudeQuickModel: 'claude-haiku-5-5' });
  const deep = { q: 'Lunch?', icon: 'fork', yes: { q: 'Burger Barn?', yes: { q: 'Fries?', yes: { q: 'Too deep?', yes: { do: [{ go: 'X' }] } } } }, no: { do: [{ go: null }], say: 'Map only' } };
  const sent = [];
  net.request = (method, url, opts) => {
    sent.push(JSON.parse(opts.body));
    return Promise.resolve({ status: 200, text: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(deep) }] }) });
  };
  const h = harness(screen({ driving: true }));
  talk.prepare();
  await talk.begin();
  assert.equal(sent[0].model, 'claude-haiku-5-5');
  assert.deepEqual(sent[0].thinking, { type: 'disabled' });
  assert.match(sent[0].messages[0].content, /Driving with no destination/);
  assert.equal(h.sent[0].qText, 'Lunch?');
  talk.answer(h.sent[0].qId, true);
  talk.answer(h.sent[1].qId, true);
  assert.equal(h.sent[2].qText, 'Fries?');
  talk.answer(h.sent[2].qId, true);
  assert.ok(h.sent[3].qSay, 'the fourth question was cut');
  assert.equal(talk.clean({ q: 'a', yes: { do: [{ bogus: 1 }, { hide: 2 }] } }, 0).yes.do.length, 1);
});

test('a slow or broken answer falls back to the rules', async () => {
  net.request = () => Promise.resolve({ status: 500, text: '{"error":{"message":"overloaded"}}' });
  const h = harness(screen({ driving: true, places: [{ name: 'Gym', km: 3, ahead: true }] }));
  talk.prepare();
  await talk.begin();
  assert.equal(h.sent[0].qText, 'Going to Gym?');
  assert.match(talk.status().error, /overloaded/);
});

test('the settings chat uses tools, then says what it changed', async () => {
  notes.remove('');
  const replies = [
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'remember', input: { fact: 'Lunch is at noon' } }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Got it: lunch at noon.' }] }
  ];
  const bodies = [];
  net.request = (m, u, o) => { bodies.push(JSON.parse(o.body)); return Promise.resolve({ status: 200, text: JSON.stringify(replies.shift()) }); };
  const h = harness(screen({ ctx: 'desk' }));
  const r = await talk.chat('I eat lunch at noon', { kind: 'chat' });
  assert.equal(r.reply, 'Got it: lunch at noon.');
  assert.deepEqual(h.acts, [{ remember: 'Lunch is at noon' }]);
  assert.equal(bodies[0].model, 'claude-opus-5-5');   // the settings chat isn't rushed
  assert.ok(bodies[0].tools.some((t) => t.name === 'set_card_score'));
  assert.equal(bodies[1].messages[2].content[0].type, 'tool_result');
  const c = chats.get(r.chatId);
  assert.deepEqual(c.msgs.map((m) => m.who), ['you', 'face', 'agent']);
  // the next message continues the same conversation
  replies.push({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Sure.' }] });
  await talk.chat('thanks', { chatId: r.chatId });
  assert.equal(bodies[2].messages.length, 3);
});

test('shake menu while driving: the calendar event first, then places that fit the time', () => {
  const places = [{ name: 'Home', ahead: true, km: 3 }, { name: 'Work', ahead: true, km: 5 }, { name: 'Gym', ahead: true, km: 2, nearNow: true }];
  // a weekday evening: no Work, the gym (often around now) before Home
  const ev = { driving: true, hour: 18, weekday: true, places: places, cards: [] };
  let t = talk.ruleTree(ev);
  assert.equal(t.q, 'Going to Gym?');
  assert.equal(t.no.q, 'Going to Home?');
  assert.ok(!JSON.stringify(t).includes('Work'));
  // a weekday morning: Work, not Home
  t = talk.ruleTree(Object.assign({}, ev, { hour: 8 }));
  assert.ok(JSON.stringify(t).includes('Work') && !JSON.stringify(t).includes('Home'));
  // an event with a place in the next hour always comes first
  const sc = Object.assign({}, ev, { event: { title: 'Dentist', location: '12 Main St', when: '6:30' } });
  t = talk.withEvent(sc, talk.ruleTree(sc));
  assert.equal(t.q, 'Going to Dentist?');
  assert.deepEqual(t.yes.do, [{ go: '@event' }]);
  assert.equal(t.no.q, 'Going to Gym?');
  // not driving: no event question
  assert.equal(talk.withEvent(Object.assign({}, sc, { driving: false }), { say: 'x' }).say, 'x');
});
