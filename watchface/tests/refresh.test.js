// The watch changes rarely and all at once (index.js): the phone prepares cards on every render,
// but a new set goes up only at a refresh (asked, a new situation, a card over or urgent, or the
// time for it); in between only numbers move, quietly; and when the agent is laying out the screen
// just then, the refresh waits for it.
global.localStorage = { _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
const test = require('node:test');
const assert = require('node:assert');

const Module = require('module');
const keys = {}; require('../package.json').pebble.messageKeys.forEach((k, i) => { keys[k.replace(/\[.*$/, '')] = 10000 + i; });
const resolve0 = Module._resolveFilename;
Module._resolveFilename = function (r, ...a) { return r === 'message_keys' ? 'message_keys' : resolve0.call(this, r, ...a); };
require.cache.message_keys = { id: 'message_keys', filename: 'message_keys', loaded: true, exports: keys };
const sent = [];
global.Pebble = { addEventListener: () => {}, sendAppMessage: (m, ok) => { sent.push(m); setImmediate(ok); }, getActiveWatchInfo: () => ({ platform: 'gabbro' }) };
global.navigator = { geolocation: { getCurrentPosition: (ok, bad) => bad({ code: 2, message: 'none' }), watchPosition: () => 0, clearWatch: () => {} } };
global.XMLHttpRequest = function () { this.open = () => {}; this.setRequestHeader = () => {}; this.send = () => { setImmediate(() => this.onerror && this.onerror()); }; };

const idx = require('../src/pkjs/index');
const S = idx._S;
const card = (o) => Object.assign({ kind: 0, icon: 1, color: 5, items: '', value: 0, body: '' }, o);
const dentist = card({ id: 7, size: 3, col: 0, row: 0, title: 'Dentist', body: 'in 40 min', key: 'event:dentist', prio: 7 });
const weather = card({ id: 9, size: 1, col: 0, row: 2, title: '42°', body: 'Cloudy', rate: 'weather', prio: 5 });
const mail = card({ id: 40, size: 1, col: 0, row: 3, title: 'Package at the door', body: 'REI', key: 'know:package:rei', rate: 'know.package', prio: 6 });

function onWatch(cards, minutesAgo) {
  const layout = { ctx: 1, railColor: 5, calm: false, cards };
  S.lastLayout = JSON.stringify(layout);
  S.shown = { at: Date.now() - minutesAgo * 60000, tickAt: Date.now() - minutesAgo * 60000, ctx: 1, sig: idx._layoutSig(layout), keys: cards.map((c) => c.key || c.rate), layout: S.lastLayout };
  S.warm = false; S.refreshAsk = null;
  idx._planState().busy = false;
}
const now = (cards, pool) => [{ ctx: 1, calm: false, cards }, { pool: pool || cards }];

test('a different screen ready on the phone waits for the refresh', () => {
  onWatch([dentist, weather], 3);
  const moved = [Object.assign({}, dentist, { size: 1 }), Object.assign({}, weather, { row: 1 })];
  assert.equal(idx._refreshWhy(...now(moved)), null, 'not yet');
  S.shown.at = Date.now() - 16 * 60000;
  assert.equal(idx._refreshWhy(...now(moved)), 'time', 'the normal profile: every 15 minutes');
  assert.equal(idx._refreshWhy(...now([dentist, weather])), null, 'nothing to change, nothing sent');
});

test('a screen stays up 5 minutes whatever the phone learns; only what you do changes it sooner', () => {
  onWatch([dentist, weather], 1);
  assert.equal(idx._refreshWhy(...now([weather]), true), 'asked');
  assert.equal(idx._refreshWhy({ ctx: 4, cards: [weather] }, { pool: [weather] }), 'locked');
  assert.equal(idx._refreshWhy(...now([Object.assign({}, weather, { size: 3 })], [weather])), 'locked', 'the dentist is over');
  const leave = card({ id: 3, size: 1, col: 0, row: 2, title: 'Leave now', key: 'trip:airport', prio: 9.5 });
  assert.equal(idx._refreshWhy(...now([dentist, leave], [dentist, weather, leave])), 'locked', 'even urgent');
  clearTimeout(S.lockTimer);
});

test('sooner: you asked, the situation changed, a card is over or read, something urgent', () => {
  onWatch([dentist, weather], 6);
  assert.equal(idx._refreshWhy(...now([weather]), true), 'asked');
  assert.equal(idx._refreshWhy({ ctx: 4, cards: [weather] }, { pool: [weather] }), 'situation');
  assert.equal(idx._refreshWhy(...now([Object.assign({}, weather, { size: 3 })], [weather])), 'over or read', 'the dentist is over');
  const leave = card({ id: 3, size: 1, col: 0, row: 2, title: 'Leave now', key: 'trip:airport', prio: 9.5 });
  assert.equal(idx._refreshWhy(...now([dentist, leave], [dentist, weather, leave])), 'urgent');
  const idea = card({ id: 50, size: 1, col: 0, row: 2, title: 'Try the new cafe', rate: 'idea.outing', prio: 6 });
  assert.equal(idx._refreshWhy(...now([dentist, idea], [dentist, weather, idea])), null, 'new but not urgent: at the next refresh');
});

test('the agent laying out the screen: the refresh waits for it, once', () => {
  onWatch([dentist, weather], 20);
  const st = idx._planState();
  st.busy = true; st.busySince = Date.now() - 2000;
  assert.equal(idx._refreshWhy(...now([weather])), 'hold');
  assert.ok(S.refreshAsk, 'it goes up when the plan comes');
  st.busy = false;
  assert.ok(idx._refreshWhy(...now([weather])));
  clearTimeout(S.holdTimer);
});

test('you asked (a dismiss, new cards): the next cards go up at once, the agent busy or not', () => {
  onWatch([dentist, weather], 1);
  const st = idx._planState();
  st.busy = true; st.busySince = Date.now() - 2000;
  S.refreshAsk = null;
  assert.equal(idx._refreshWhy(...now([weather]), true), 'asked');
  st.busy = false;
});

test('back on the face, before the facts are in: nothing replaces the screen you left', () => {
  onWatch([dentist, weather], 40);
  S.warm = true;
  assert.equal(idx._refreshWhy(...now([weather])), null);
  S.warm = false;
});

test('between refreshes only numbers move: every 5 minutes, quietly; new words wait', async () => {
  const settle = () => new Promise((r) => setTimeout(r, 50));
  onWatch([dentist, weather], 2);
  sent.length = 0;
  const later = [Object.assign({}, dentist, { body: 'in 35 min' }), Object.assign({}, weather, { title: '43°' })];
  idx._between(...now(later)); await settle();
  assert.equal(sent.length, 0, 'not every minute');
  S.shown.tickAt = Date.now() - 6 * 60000;
  idx._between(...now(later)); await settle();
  const titles = sent.filter((m) => m.title != null).map((m) => m.title + '|' + m.body);
  assert.deepEqual(titles, ['Dentist|in 35 min', '43°|Cloudy']);
  sent.length = 0;
  S.shown.tickAt = Date.now() - 6 * 60000;
  idx._between(...now([Object.assign({}, dentist, { body: 'bring the form' }), later[1]])); await settle();
  assert.equal(sent.filter((m) => m.title != null).length, 0, 'new words are a new card: at the refresh');
});

test('"mark the emails as read" (by voice): the agent marks those cards read, as the shake menu does', () => {
  onWatch([dentist, mail], 6);
  const talk = require('../src/pkjs/talk');
  assert.deepEqual(talk._toolAction('mark_read', { cards: [2] }), { read: [2] });
  const said = idx._act({ read: [2] });
  assert.match(said, /Marked as read: Package at the door/);
  const readList = JSON.parse(localStorage.getItem('ai.read') || '[]');
  assert.ok(JSON.stringify(readList).includes('know:package:rei'), JSON.stringify(readList));
  assert.equal(idx._act({ read: [9] }), '', 'no such card');
  clearTimeout(S.lockTimer); clearTimeout(S.holdTimer);
});

test('the agent reads dictation for what you meant: sound-alike words, no punctuation', () => {
  const talk = require('../src/pkjs/talk');
  const sys = talk._chatSystem({ ctx: 'Idle', cards: [{ n: 1, title: 'Package at the door', rate: 'know.package', prio: 6 }] });
  assert.match(sys, /dictation, which often mishears/);
  assert.match(sys, /"mark the emails as red" means mark them read/);
  assert.match(sys, /Ask me only when two sensible readings would do different things/);
});
