const test = require('node:test');
const assert = require('node:assert');
global.localStorage = { _d: {}, getItem(k) { return this._d[k] || null; }, setItem(k, v) { this._d[k] = String(v); } };
const planner = require('../src/pkjs/planner');
const directions = require('../src/pkjs/directions');
const places = require('../src/pkjs/places');
const C = require('../src/pkjs/compose');
const P = require('../src/pkjs/protocol');
const demo = require('../src/pkjs/demo');

test('planner output is cleaned and limited to the next 3 hours', () => {
  const now = new Date(2026, 11, 9, 14, 0).getTime();
  const p = planner.clean({ trip: { to: 'School', label: 'School run with a long label', leave: '14:50', why: 'pick up' },
                            insight: { title: 'Rain at pickup', body: 'Bring the umbrella.', icon: 'rain' } }, now);
  assert.equal(p.trip.to, 'School');
  assert.equal(p.trip.label.length, 14);
  assert.equal(new Date(p.trip.leave).getHours(), 14);
  assert.equal(new Date(p.trip.leave).getMinutes(), 50);
  assert.equal(p.insight.title, 'Rain at pickup');
  assert.equal(planner.clean({ trip: { to: 'X', leave: '19:30' } }, now).trip, null);
  assert.equal(planner.clean({ trip: { to: 'X', leave: 'soon' } }, now).trip, null);
  assert.equal(planner.clean(null, now).trip, null);
});

test('encoded polylines decode', () => {
  const pts = directions.decode('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
  assert.equal(pts.length, 3);
  assert.ok(Math.abs(pts[0].lat - 38.5) < 1e-6 && Math.abs(pts[0].lon + 120.2) < 1e-6);
  assert.ok(Math.abs(pts[2].lat - 43.252) < 1e-6 && Math.abs(pts[2].lon + 126.453) < 1e-6);
});

test('places parse "Name: address" lines', () => {
  const list = places.parse('School: 1200 Oak St, Springfield\n\nGym | 55 Main St\nnonsense');
  assert.deepEqual(list.map(p => p.name), ['School', 'Gym']);
  assert.equal(list[0].address, '1200 Oak St, Springfield');
});

test('the school run shows no-meetings, the route map and the weather when out', () => {
  const sc = [...Array(demo.count).keys()].map(i => demo.scene(i, Date.now())).find(s => s.name === 'School run');
  const layout = C.compose(sc.data);
  const ids = layout.cards.map(c => c.id);
  assert.ok(ids.includes(C.ID.AGENDA) && ids.includes(C.ID.TRIP_WX), ids.join(','));
  const map = layout.cards.find(c => c.kind === P.KIND.MAP);
  assert.equal(map.value, -2);
  assert.match(map.body, /23 min · \+6 traffic/);
  const wx = layout.cards.find(c => c.id === C.ID.TRIP_WX);
  assert.match(wx.body, /feels 31°/);
  assert.match(wx.title, /^Light rain \d+[ap]m · 70%$/);
});

test('desk ignores shift-long blocks and tomorrow', () => {
  const now = new Date(2026, 11, 9, 14, 0).getTime();
  const events = [{ title: 'Work', start: now - 5 * 3600000, end: now + 3 * 3600000 },
                  { title: 'Work', start: now + 19 * 3600000, end: now + 28 * 3600000 }];
  const cards = C.build({ ctx: P.CTX.DESK, now, events, twelveHour: true, workEnd: 17 });
  assert.equal(cards.length, 1);
  assert.equal(cards[0].title, 'No meetings left');
  assert.equal(cards[0].body, 'Clear until 5pm');
});

test('planner asks my Gemini through the tool, and says so when it fails', async () => {
  const agent = require('../src/pkjs/agent');
  const mygemini = require('../src/pkjs/mygemini');
  const store = require('../src/pkjs/store');
  store.set({ myGemini: true, geminiKey: 'k' });
  const turns = [];
  agent.turn = (system, contents, decl) => {
    turns.push({ system, n: contents.length, decl: decl.length, last: contents[contents.length - 1] });
    if (turns.length === 1) return Promise.resolve({ role: 'model', parts: [{ functionCall: { name: 'ask_my_gemini', args: { question: 'When do I pick up Ava?' } }, thoughtSignature: 'sig' }] });
    return Promise.resolve({ role: 'model', parts: [{ text: '{"trip":{"to":"School","label":"School","leave":"14:50","why":"Ava"},"insight":null}' }] });
  };
  let asked = null;
  mygemini.ask = q => { asked = q; return Promise.resolve({ text: 'Ava gets out at 3:15 at Lincoln Elementary.', images: [], model: 'Flash' }); };
  const now = new Date(2026, 11, 9, 14, 0).getTime();
  const r = await planner.run({ now, ctx: 'desk', events: [], weather: null });
  assert.match(turns[0].system, /ask_my_gemini/);
  assert.equal(turns[0].decl, 1);
  assert.match(asked, /When do I pick up Ava\? Use my Home and Work places saved in Google Maps\./);
  assert.equal(turns[1].n, 3);
  assert.equal(turns[1].last.parts[0].functionResponse.response.status, 'ok');
  assert.equal(r.json.trip.to, 'School');

  turns.length = 0;
  mygemini.ask = () => Promise.reject(new Error('Your Gemini account is signed out (paste fresh cookies in settings).'));
  const p = await planner.plan({ now: now + 1, ctx: 'desk', events: [{ id: 'x', start: now + 1e6, end: now + 2e6, title: 'x' }], weather: null });
  assert.equal(p.insight.title, "My Gemini didn't answer");
  assert.match(p.insight.body, /signed out/);

  // A one-off dropped connection while the link still works isn't a card on the face.
  const keepStatus = mygemini.status;
  mygemini.status = () => ({ state: 'working', lastError: 'The connection dropped while Gemini was answering (it will try again).' });
  mygemini.ask = () => Promise.reject(new Error('The connection dropped while Gemini was answering (it will try again).'));
  const q = await planner.plan({ now: now + 2, ctx: 'desk', events: [{ id: 'y', start: now + 1e6, end: now + 2e6, title: 'y' }], weather: null });
  mygemini.status = keepStatus;
  assert.ok(!q.insight || !/didn't answer/.test(q.insight.title), 'no error card for a one-off drop');
  store.set({ myGemini: false });
});
