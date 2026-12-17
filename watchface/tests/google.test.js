// The face's own Google sign-in (google.js) and Gather reading Gmail, Calendar and Tasks with it.
global.localStorage = { _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const store = require('../src/pkjs/store');
const net = require('../src/pkjs/net');
const agent = require('../src/pkjs/agent');
const mygemini = require('../src/pkjs/mygemini');
const G = require('../src/pkjs/google');
const K = require('../src/pkjs/knowledge');

const H = 3600000;
let calls = [], routes = {};
function reset() { localStorage._d = {}; calls = []; routes = {}; }
function reply(method, url, opts) {
  calls.push({ method, url, opts });
  for (const k of Object.keys(routes)) if (url.indexOf(k) >= 0) return Promise.resolve().then(() => routes[k](url, opts));
  return Promise.reject(Object.assign(new Error('HTTP 404 ' + url), { status: 404 }));
}
net.request = (method, url, opts) => reply(method, url, opts || {});
net.getJson = (url, opts) => reply('GET', url, opts || {});
net.postJson = (url, body, opts) => reply('POST', url, Object.assign({ json: body }, opts || {}));
mygemini.enabled = () => false;
mygemini.status = () => ({ state: 'off' });
const RELAY = 'https://adaptiveinfo-relay.tombolger.workers.dev';

function signIn() {
  store.setJson('google.auth', { refresh: 'rt-secret-refresh', access: 'at-1', exp: Date.now() + H, email: 'me@example.com',
                                 scope: 'openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/tasks.readonly', at: Date.now() });
}

test('the sign-in link: the relay\'s client, PKCE S256 of a verifier kept on the phone, the same link while pending', async () => {
  reset();
  routes['/google/config'] = () => ({ configured: true, client_id: 'cid.apps.googleusercontent.com', redirect_uri: RELAY + '/google/callback' });
  const { url } = await G.start();
  const q = new URL(url).searchParams;
  assert.equal(new URL(url).origin, 'https://accounts.google.com');
  assert.equal(q.get('client_id'), 'cid.apps.googleusercontent.com');
  assert.equal(q.get('redirect_uri'), RELAY + '/google/callback');
  assert.equal(q.get('access_type'), 'offline');
  assert.match(q.get('scope'), /gmail\.readonly/);
  assert.doesNotMatch(q.get('scope'), /gmail\.(send|modify|compose)|auth\/calendar(\s|$)/, 'read-only');
  const p = store.getJson('google.pending');
  assert.equal(q.get('state'), p.state);
  assert.equal(q.get('code_challenge'), crypto.createHash('sha256').update(p.verifier).digest('base64url'));
  assert.equal(q.get('code_challenge_method'), 'S256');
  assert.equal(new URL((await G.start()).url).searchParams.get('state'), p.state, 'settings reopened: same link');
  assert.equal(G.status().state, 'waiting');
  routes['/google/config'] = () => ({ configured: false });
  store.setJson('google.pending', null);
  await assert.rejects(G.start(), /your relay has no Google sign-in client/);
});

test('claiming: waits, then keeps the sign-in on the phone; status never shows a token', async () => {
  reset();
  store.setJson('google.pending', { state: 'ab'.repeat(16), verifier: 'v'.repeat(64), at: Date.now() });
  let ready = false;
  routes['/google/claim'] = (u, o) => {
    assert.deepEqual(o.json, { state: 'ab'.repeat(16), verifier: 'v'.repeat(64) });
    return ready ? { access_token: 'at-1', expires_in: 3599, refresh_token: 'rt-secret-refresh', scope: 'gmail.readonly calendar.readonly tasks.readonly', email: 'me@example.com' } : { waiting: true };
  };
  assert.equal((await G.claim()).state, 'waiting');
  ready = true;
  const st = await G.claim();
  assert.equal(st.state, 'signed_in');
  assert.equal(st.email, 'me@example.com');
  assert.ok(st.gmail && st.calendar && st.tasks);
  assert.equal(JSON.stringify(st).indexOf('rt-secret'), -1);
  assert.equal(JSON.stringify(st).indexOf('at-1'), -1);
  assert.equal(store.getJson('google.pending'), null);
  assert.ok(G.ready());
});

test('an old token is refreshed through the relay; a revoked sign-in asks you to sign in again', async () => {
  reset(); signIn();
  const a = store.getJson('google.auth'); a.exp = Date.now() - 1; store.setJson('google.auth', a);
  routes['/google/refresh'] = (u, o) => { assert.equal(o.json.refresh_token, 'rt-secret-refresh'); return { access_token: 'at-2', expires_in: 3599 }; };
  assert.equal(await G.token(), 'at-2');
  assert.equal(await G.token(), 'at-2', 'kept until it ages');
  routes['/google/refresh'] = () => Promise.reject(Object.assign(new Error('HTTP 401'), { status: 401 }));
  await assert.rejects(G.token(true), /sign in again/);
  assert.equal(G.status().state, 'needs_attention');
  assert.equal(G.ready(), false);
});

test('signed in with an AI key: Email reads Gmail itself, Calendar reads Calendar and Tasks, one AI call each', async () => {
  reset(); signIn();
  store.set({ geminiKey: 'k', relayOn: false, gatherPace: 'normal' });
  const asked = [];
  const keep = { ready: agent.ready, ask: agent.ask, name: agent.name };
  agent.ready = () => true; agent.name = () => 'Gemini API';
  agent.ask = (system, q) => {
    asked.push({ system, q });
    return Promise.resolve(/GMAIL/.test(q)
      ? { items: [{ about: 'package:rei', title: 'REI order arrives today', source: 'gmail', importance: 4, until: new Date(Date.now() + 8 * H).toISOString() }] }
      : { items: [{ about: 'trip:dentist', title: 'Dentist', source: 'calendar', time: new Date(Date.now() + 3 * H).toISOString(), place: 'Spokane Dental', importance: 4 }] });
  };
  routes['gmail.googleapis.com/gmail/v1/users/me/messages?'] = () => ({ messages: [{ id: 'm1' }, { id: 'm2' }] });
  routes['gmail.googleapis.com/gmail/v1/users/me/messages/m'] = (u) => ({ snippet: 'Your order ' + u.slice(-60, -50), payload: { headers: [{ name: 'From', value: 'REI <orders@rei.com>' }, { name: 'Subject', value: 'Arriving today' }] } });
  routes['/calendarList'] = () => ({ items: [{ id: 'primary' }, { id: 'hidden@x', selected: false }] });
  routes['/calendars/primary/events'] = () => ({ items: [{ summary: 'Dentist', location: 'Spokane Dental', start: { dateTime: new Date(Date.now() + 3 * H).toISOString() }, end: { dateTime: new Date(Date.now() + 4 * H).toISOString() } }] });
  routes['tasks.googleapis.com/tasks/v1/users/@me/lists'] = () => ({ items: [{ id: 'L1' }] });
  routes['tasks.googleapis.com/tasks/v1/lists/L1/tasks'] = () => ({ items: [{ title: 'Pay power bill', due: new Date(Date.now() + 20 * H).toISOString() }] });
  try {
    assert.equal(K.source(), 'gemini');
    const passes = K.status().passes;
    assert.deepEqual(passes.filter(p => p.on).map(p => p.key), ['mail', 'calendar', 'trips', 'life'], 'Email and Calendar are on without a Gemini account');
    assert.equal(passes[0].via, 'google');
    const t0 = Date.now();
    store.setJson('ai.gem.kb', { rev: null, items: [], notes: [], last: { calendar: t0, trips: t0, life: t0 } });   // email due alone
    await K.sync(null, { place: 'Home', situation: 'Home' }, false);
    assert.equal(asked.length, 1);
    assert.match(asked[0].q, /GMAIL \(recent/);
    assert.match(asked[0].q, /Arriving today/);
    const gm = calls.filter(c => /gmail\.googleapis/.test(c.url));
    assert.ok(gm.every(c => c.opts.headers.Authorization === 'Bearer at-1'), 'Google calls carry the token');
    assert.ok(gm.some(c => /format=metadata/.test(c.url)), 'headers and snippet only, never the whole message');
    assert.equal(calls.filter(c => /relay/.test(c.url)).length, 0, 'nothing went to the relay');
    const k1 = store.getJson('ai.gem.kb', {});
    k1.last.calendar = Date.now() - 31 * 60000;   // now the calendar
    store.setJson('ai.gem.kb', k1);
    await K.sync(null, { place: 'Home', situation: 'Home' }, false);
    assert.equal(asked.length, 2);
    assert.match(asked[1].q, /CALENDAR \(next 48 hours\).*Dentist/);
    assert.match(asked[1].q, /TASKS \(due soon\).*Pay power bill/);
    assert.ok(!calls.some(c => /hidden%40x/.test(c.url)), 'calendars you hide are left alone');
    const items = K.kb().items.map(i => i.about).sort();
    assert.deepEqual(items, ['package:rei', 'trip:dentist']);
    assert.equal(K.kb().items[0].by, 'Google');
    assert.equal(K.status().syncs[0].by, 'Google');
  } finally { Object.assign(agent, keep); }
});

test('not signed in: Email and Calendar still need your Gemini account, as before', () => {
  reset();
  store.set({ geminiKey: 'k', relayOn: false });
  const keep = agent.ready; agent.ready = () => true;
  try {
    const on = K.status().passes.filter(p => p.on).map(p => p.key);
    assert.deepEqual(on, ['trips', 'life']);
    assert.match(K.status().passes[0].needs, /Gemini account or Google sign-in/);
  } finally { agent.ready = keep; }
});
