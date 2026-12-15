import test from 'node:test';
import assert from 'node:assert/strict';
import * as kb from '../src/kb.js';
import { handle, TOOLS } from '../src/mcp.js';
import worker, { Watch } from '../src/worker.js';

// In-memory stand-ins for Durable Object storage and the namespace binding.
function memStorage() {
  var m = new Map();
  return {
    get: async (k) => m.get(k), put: async (k, v) => { m.set(k, structuredClone(v)); }, delete: async (k) => m.delete(k),
    list: async (o) => { var out = new Map(); [...m.keys()].sort().forEach((k) => { if (!o || !o.prefix || k.startsWith(o.prefix)) out.set(k, m.get(k)); }); return out; }
  };
}
function kbStore() {
  var s = memStorage();
  return { get: s.get, put: s.put, delete: s.delete, list: async (p) => [...(await s.list({ prefix: p }))].map(([key, value]) => ({ key, value })) };
}
function env() {
  var objs = new Map();
  return { WATCH: {
    idFromName: (n) => n,
    get: (id) => { if (!objs.has(id)) objs.set(id, new Watch({ storage: memStorage() }, {})); var w = objs.get(id);
      return { fetch: (u, init) => w.fetch(new Request(u, init)) }; }
  } };
}

var NOW = Date.parse('2026-12-11T17:00:00Z');

test('items upsert by about key, keep old fields, clamp and retire', async () => {
  var s = kbStore();
  var r = await kb.upsert(s, [{ about: 'Package:REI Order 4821', title: 'REI package', detail: 'Arrives today', importance: 4, until: '2026-12-11T23:00:00Z' }], 'ChatGPT', NOW);
  assert.deepEqual(r.saved, ['package:rei-order-4821']);
  r = await kb.upsert(s, [{ about: 'package:rei-order-4821', why: 'needs a signature' }], 'ChatGPT', NOW);
  var k = await kb.knowledge(s, NOW);
  assert.equal(k.items.length, 1);
  assert.equal(k.items[0].detail, 'Arrives today');
  assert.equal(k.items[0].why, 'needs a signature');
  assert.equal(k.items[0].importance, 4);
  await kb.upsert(s, [{ about: 'trip:far', title: 'Far', until: '2027-06-01' }], 'x', NOW);
  k = await kb.knowledge(s, NOW);
  assert.ok(k.items.find((i) => i.about === 'trip:far').until <= NOW + 7 * 86400000);
  r = await kb.upsert(s, [{ about: 'package:rei-order-4821', done: true }], 'x', NOW);
  assert.deepEqual(r.retired, ['package:rei-order-4821']);
  assert.equal((await kb.knowledge(s, NOW)).items.length, 1);
});

test('bad items are reported, not stored; expired ones drop after the grace hour', async () => {
  var s = kbStore();
  var r = await kb.upsert(s, [{ about: 'nokind', title: 'x' }, { about: 'a:b' }, { about: 'a:c', title: 'ok', from: 'soon' }], 'x', NOW);
  assert.equal(r.saved.length, 0);
  assert.equal(r.errors.length, 3);
  await kb.upsert(s, [{ about: 'a:d', title: 'short', until: NOW + 60000 }], 'x', NOW);
  assert.equal((await kb.knowledge(s, NOW + 2 * 3600000)).items.length, 0);
});

test('notes: add, update by id, forget', async () => {
  var s = kbStore();
  var a = await kb.remember(s, 'Skis at Crystal most winter Saturdays', 'skiing', 'ChatGPT', NOW);
  assert.equal(a.id, 'skiing');
  await kb.remember(s, 'Skis at Crystal or Stevens most winter Saturdays', 'skiing', 'ChatGPT', NOW);
  var k = await kb.knowledge(s, NOW);
  assert.equal(k.notes.length, 1);
  assert.match(k.notes[0].text, /Stevens/);
  await kb.forget(s, 'skiing');
  assert.equal((await kb.knowledge(s, NOW)).notes.length, 0);
});

test('MCP: initialize, list, call, notifications, unknown', async () => {
  var s = kbStore(), ctx = { now: () => NOW, collector: 'ChatGPT' };
  var init = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }, s, ctx);
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.ok(init.result.instructions.length > 100);
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, s, ctx), null);
  var list = await handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, s, ctx);
  assert.deepEqual(list.result.tools.map((t) => t.name), TOOLS.map((t) => t.name));
  var up = await handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'upsert_items', arguments: { items: [{ about: 'event:dentist', title: 'Dentist', detail: 'Bring the insurance card' }] } } }, s, ctx);
  assert.equal(up.result.isError, false);
  var get = await handle({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_knowledge', arguments: {} } }, s, ctx);
  assert.equal(get.result.structuredContent.items[0].by, 'ChatGPT');
  assert.equal(JSON.parse(get.result.content[0].text).items[0].about, 'event:dentist');
  var bad = await handle({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'nope' } }, s, ctx);
  assert.equal(bad.error.code, -32602);
  var none = await handle({ jsonrpc: '2.0', id: 6, method: 'resources/read' }, s, ctx);
  assert.equal(none.error.code, -32601);
});

test('worker: phone syncs, makes a connector, the connector writes, the phone sees it, revoke works', async () => {
  var e = env(), key = 'ab'.repeat(32), base = 'https://relay.example';
  var phone = (op, b) => worker.fetch(new Request(base + '/v1/' + op, { method: 'POST', headers: { authorization: 'Bearer ' + key }, body: JSON.stringify(b || {}) }), e);
  var r = await (await phone('sync', { screen: { cards: [{ title: 'Next: Dentist' }] } })).json();
  assert.equal(r.items.length, 0);
  assert.equal(r.connector, false);
  var url = (await (await phone('connector')).json()).url;
  assert.match(url, /^https:\/\/relay\.example\/mcp\/[a-f0-9]{24}\.[a-f0-9]{36}$/);
  var mcp = (m) => worker.fetch(new Request(url, { method: 'POST', headers: { 'user-agent': 'openai-mcp/1.0', 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify(m) }), e);
  var res = await mcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'upsert_items', arguments: { items: [{ about: 'package:rei', title: 'REI package', importance: 4 }] } } });
  assert.equal(res.status, 200);
  var scr = await (await mcp({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_screen', arguments: {} } })).json();
  assert.equal(scr.result.structuredContent.cards[0].title, 'Next: Dentist');
  assert.equal(scr.result.structuredContent.where, null);
  assert.equal((await mcp({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  r = await (await phone('sync', {})).json();
  assert.equal(r.items[0].title, 'REI package');
  assert.equal(r.items[0].by, 'ChatGPT');
  var again = await (await phone('sync', { since: r.rev })).json();
  assert.equal(again.same, true);
  // a wrong phone key can't read this watch
  var other = await worker.fetch(new Request(base + '/v1/sync', { method: 'POST', headers: { authorization: 'Bearer ' + 'cd'.repeat(32) }, body: '{}' }), e);
  assert.equal((await other.json()).items.length, 0);
  // a link for another assistant leaves this one working; a new link with the same name replaces it
  var billy = await (await phone('connector', { name: 'Billy' })).json();
  assert.equal(billy.name, 'Billy');
  assert.equal((await mcp({ jsonrpc: '2.0', id: 3, method: 'ping' })).status, 200);
  var bm = (m) => worker.fetch(new Request(billy.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(m) }), e);
  await bm({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'remember', arguments: { text: 'Skis at Crystal most winter Saturdays' } } });
  r = await (await phone('sync', {})).json();
  assert.equal(r.notes[0].by, 'Billy');          // no user agent to go by: the link's name
  assert.deepEqual(r.links.map((l) => l.name), ['First link', 'Billy']);
  assert.ok(r.links[1].used > 0);
  await phone('connector');
  assert.equal((await mcp({ jsonrpc: '2.0', id: 3, method: 'ping' })).status, 404);
  assert.equal((await bm({ jsonrpc: '2.0', id: 5, method: 'ping' })).status, 200);
  var links = (await (await phone('cutoff', { id: billy.id })).json()).links;
  assert.deepEqual(links.map((l) => l.name), ['First link']);
  assert.equal((await bm({ jsonrpc: '2.0', id: 6, method: 'ping' })).status, 404);
  assert.equal((await worker.fetch(new Request(url, { method: 'GET' }), e)).status, 405);
  await phone('wipe');
  assert.equal((await (await phone('sync', {})).json()).items.length, 0);
});

test('snapshot ingest: our format, records format, idempotent, nothing dropped by omission', async () => {
  var s = kbStore();
  var p1 = { schema: 'adaptiveinfo.sync/1', sync_id: 'a', coverage: { gmail: { status: 'success', messages_retrieved: 27 }, calendar: 'success' },
    items: [{ about: 'package:phone', title: 'New phone', detail: 'Ships Friday', importance: 3, until: '2026-12-14T00:00:00Z' },
            { about: 'bill:visa-dec', title: 'Visa payment due', until: '2026-12-15T00:00:00Z', importance: 4 }],
    notes: [{ id: 'skiing', text: 'Skis at Crystal most winter Saturdays' }] };
  var r = await kb.ingest(s, p1, 'ChatGPT', NOW);
  assert.equal(r.saved, 2);
  assert.equal(r.notes, 1);
  assert.equal(r.coverage.gmail, 'success');
  r = await kb.ingest(s, p1, 'ChatGPT', NOW + 1000);
  assert.equal(r.same, true);
  // a later snapshot that leaves the bill out keeps it; done retires the phone
  r = await kb.ingest(s, { items: [{ about: 'package:phone', done: true }] }, 'ChatGPT', NOW + 2000);
  var k = await kb.knowledge(s, NOW + 2000);
  assert.deepEqual(k.items.map((i) => i.about), ['bill:visa-dec']);
  assert.equal(k.notes.length, 1);
  // the provisional records format
  r = await kb.ingest(s, { records: [
    { key: 'project.collector', category: 'active_project', fact: 'Building a personal-context sync for a Pebble watchface.', priority: 0.95 },
    { key: 'trip.ski-whistler', category: 'event', fact: 'Ski trip to Whistler. Leave Friday 6am.', start_at: '2026-12-12T14:00:00Z', end_at: '2026-12-14T00:00:00Z', priority: 0.8 },
    { key: 'subscription.tesla', category: 'subscription', fact: 'Tesla connectivity renews', due_at: '2026-12-13T00:00:00Z', status: 'resolved' }
  ] }, 'ChatGPT', NOW + 3000);
  k = await kb.knowledge(s, NOW + 3000);
  assert.ok(k.items.find((i) => i.about === 'trip:ski-whistler' && i.title === 'Ski trip to Whistler' && i.importance === 4));
  assert.ok(k.notes.find((n) => n.id === 'project-collector'));
  assert.equal((await kb.syncLog(s)).length, 4);
});

test('JSON from a document: code fences, escaped underscores, curly quotes', () => {
  assert.deepEqual(kb.jsonIn('Here you go:\n```json\n{\n  "schema\\_version": “1.0”\n}\n```').value, { schema_version: '1.0' });
  assert.ok(kb.jsonIn('no json here').error);
  assert.ok(kb.jsonIn('{ "a": ').error);
});

test('worker: the ingest link takes a Doc\'s text; a wrong secret is refused', async () => {
  var e = env(), key = 'ef'.repeat(32), base = 'https://relay.example';
  var phone = (op, b) => worker.fetch(new Request(base + '/v1/' + op, { method: 'POST', headers: { authorization: 'Bearer ' + key }, body: JSON.stringify(b || {}) }), e);
  var url = (await (await phone('connector')).json()).url.replace('/mcp/', '/ingest/');
  var doc = '{\n\n  "schema\\_version": "1.0",\n\n  "items": [{"about": "event:dentist", "title": "Dentist", "detail": "Bring the insurance card"}]\n\n}';
  var res = await worker.fetch(new Request(url, { method: 'POST', headers: { 'content-type': 'text/plain', 'user-agent': 'Mozilla/5.0 (compatible; Google-Apps-Script)' }, body: doc }), e);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).saved, 1);
  var bad = await worker.fetch(new Request(url, { method: 'POST', body: 'hello' }), e);
  assert.equal(bad.status, 400);
  var wrong = await worker.fetch(new Request(url.slice(0, -4) + 'aaaa', { method: 'POST', body: doc }), e);
  assert.equal(wrong.status, 404);
  var r = await (await phone('sync', {})).json();
  assert.equal(r.items[0].by, 'ChatGPT');
  assert.equal(r.syncs[0].saved, 1);
});

test('the lab mailbox: jobs out to the phone, answers back, retaken when lost, all wipeable', async () => {
  var e = env(), S = 'ab'.repeat(24), u = (op) => 'https://relay.test/lab/' + S + '/' + op;
  var post = async (op, b) => (await worker.fetch(new Request(u(op), { method: 'POST', body: JSON.stringify(b || {}) }), e)).json();
  assert.equal((await post('jobs', { jobs: [{ id: 'a1', system: 'sys', user: 'u1' }, { id: 'bad id!', system: 'x' }, { id: 'a2', user: 'u2' }] })).queued, 2);
  var t = await post('take', { agent: 'Gemini' });
  assert.deepEqual(t.jobs.map((j) => j.id), ['a1', 'a2']);
  assert.equal((await post('take')).jobs.length, 0, 'taken jobs are not offered again at once');
  assert.ok((await post('result', { id: 'a1', text: '{"cards":[]}', ms: 900, agent: 'Gemini' })).ok);
  assert.equal((await post('result', { id: 'zz', text: 'x' })).error, 'no such job');
  var r = await post('results', {});
  assert.equal(r.results.length, 1);
  assert.equal(r.results[0].text, '{"cards":[]}');
  await post('sample', { input: { now: 1 }, platform: 'gabbro' });
  var st = await post('status');
  assert.equal(st.jobs, 1);
  assert.equal(st.samples, 1);
  assert.equal(st.seen.agent, 'Gemini');
  await post('wipe');
  st = await post('status');
  assert.equal(st.jobs + st.results + st.samples, 0);
  var other = await worker.fetch(new Request('https://relay.test/lab/' + 'cd'.repeat(24) + '/status', { method: 'POST', body: '{}' }), e);
  assert.equal((await other.json()).jobs, 0);
  assert.equal((await worker.fetch(new Request('https://relay.test/lab/short/status', { method: 'POST', body: '{}' }), e)).status, 404);
});

test('requests for the face\'s assistant: asked through the connector, picked up and answered by the phone', async () => {
  var e = env(), key = 'ef'.repeat(32), base = 'https://relay.example';
  var phone = (op, b) => worker.fetch(new Request(base + '/v1/' + op, { method: 'POST', headers: { authorization: 'Bearer ' + key }, body: JSON.stringify(b || {}) }), e);
  var url = (await (await phone('connector')).json()).url;
  var call = async (name, args) => (await (await worker.fetch(new Request(url, { method: 'POST', headers: { 'x-collector': 'Billy' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args || {} } }) }), e)).json()).result;
  var q = await call('ask_watchface', { request: 'Show the weather bigger and stop showing recipes' });
  assert.equal(q.isError, false);
  var id = q.structuredContent.id;
  var r = await (await phone('sync', {})).json();
  assert.deepEqual(r.asks.map(a => [a.id, a.text, a.by]), [[id, 'Show the weather bigger and stop showing recipes', 'Billy']]);
  var same = await (await phone('sync', { since: r.rev })).json();
  assert.equal(same.same, true);
  assert.equal(same.asks.length, 1, 'still waiting until answered');
  var replies = (await call('get_watchface_replies')).structuredContent.requests;
  assert.equal(replies[0].answer, null);
  r = await (await phone('sync', { since: r.rev, answers: [{ id, text: 'Weather is pinned as a square; recipes are off.' }, { id: 'nope', text: 'x' }] })).json();
  assert.equal(r.asks.length, 0);
  replies = (await call('get_watchface_replies')).structuredContent.requests;
  assert.equal(replies[0].answer, 'Weather is pinned as a square; recipes are off.');
  assert.equal(replies[0].ok, true);
  assert.equal((await call('ask_watchface', { request: '  ' })).isError, true);
  for (var i = 0; i < 5; i++) await call('ask_watchface', { request: 'change ' + i });
  assert.match((await call('ask_watchface', { request: 'one too many' })).structuredContent.error, /already waiting/);
});

test('requests older than a day are gone', async () => {
  var s = kbStore();
  await kb.ask(s, 'old one', 'Billy', NOW);
  assert.equal((await kb.waitingAsks(s, NOW + 3600e3)).length, 1);
  assert.equal((await kb.waitingAsks(s, NOW + 86400e3 + 1)).length, 0);
});

test('a companion app\'s report: times, leave-by and icons kept, coverage logged with who sent it', async () => {
  var s = kbStore();
  var r = await kb.ingest(s, { schema: 'adaptiveinfo.sync/1', collector: 'Billy', coverage: { gmail: 'ok', calendar: 'ok', tasks: 'no access' },
    items: [{ about: 'trip:dentist', title: 'Dentist', time: '2026-12-15T17:00:00Z', leave: '2026-12-15T16:35:00Z', icon: 'Calendar',
              place: { name: 'Spokane Dental', lat: 47.66, lon: -117.42 }, source: 'calendar', until: '2026-12-15T18:00:00Z' },
            { about: 'package:rei', title: 'REI order arrives', leave: '2026-12-15T16:00:00Z', source: 'gmail' }] }, 'Billy', NOW);
  assert.equal(r.saved, 2);
  assert.deepEqual((await kb.syncLog(s))[0].coverage, { gmail: 'ok', calendar: 'ok', tasks: 'no access' });
  assert.equal((await kb.syncLog(s))[0].by, 'Billy');
  var k = await kb.knowledge(s, NOW), trip = k.items.filter(function (i) { return i.about === 'trip:dentist'; })[0];
  assert.equal(trip.time, Date.parse('2026-12-15T17:00:00Z'));
  assert.equal(trip.leave, Date.parse('2026-12-15T16:35:00Z'));
  assert.equal(trip.icon, 'calendar');
  assert.equal(trip.by, 'Billy');
  var pkg = k.items.filter(function (i) { return i.about === 'package:rei'; })[0];
  assert.equal(pkg.leave, undefined, 'only trips have a time to leave');
});

test('Google sign-in: link settings, callback holds the code, the phone claims tokens once, refresh; nothing kept', async () => {
  var e = env(), calls = [];
  e.GOOGLE_CLIENT_ID = 'cid.apps.googleusercontent.com'; e.GOOGLE_CLIENT_SECRET = 'shh';
  var idTok = 'x.' + Buffer.from(JSON.stringify({ email: 'me@example.com' })).toString('base64url') + '.y';
  e.FETCH = async (u, init) => {
    var f = Object.fromEntries(new URLSearchParams(init.body));
    calls.push(f);
    if (f.grant_type === 'authorization_code') return new Response(JSON.stringify({ access_token: 'at1', expires_in: 3599, refresh_token: 'rt-0123456789abcdefghij', scope: 'gmail', id_token: idTok }));
    if (f.refresh_token === 'rt-0123456789abcdefghij') return new Response(JSON.stringify({ access_token: 'at2', expires_in: 3599 }));
    return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
  };
  var go = (path, init) => worker.fetch(new Request('https://relay.example' + path, init), e);
  var cfg = await (await go('/google/config')).json();
  assert.equal(cfg.client_id, 'cid.apps.googleusercontent.com');
  assert.equal(cfg.redirect_uri, 'https://relay.example/google/callback');
  assert.equal(JSON.stringify(cfg).indexOf('shh'), -1, 'the secret never leaves the relay');

  var state = 'ab'.repeat(16), verifier = 'v'.repeat(50);
  var post = (path, b) => go(path, { method: 'POST', body: JSON.stringify(b) });
  assert.deepEqual(await (await post('/google/claim', { state, verifier })).json(), { waiting: true }, 'nothing yet');
  var page = await go('/google/callback?state=' + state + '&code=4/abc');
  assert.match(await page.text(), /Signed in/);
  var t = await (await post('/google/claim', { state, verifier })).json();
  assert.equal(t.access_token, 'at1');
  assert.equal(t.refresh_token, 'rt-0123456789abcdefghij');
  assert.equal(t.email, 'me@example.com');
  assert.equal(calls[0].code_verifier, verifier, 'the phone\'s verifier goes with the code');
  assert.equal(calls[0].client_secret, 'shh');
  assert.equal(calls[0].redirect_uri, 'https://relay.example/google/callback');
  assert.deepEqual(await (await post('/google/claim', { state, verifier })).json(), { waiting: true }, 'a code is claimed once');

  var r = await (await post('/google/refresh', { refresh_token: 'rt-0123456789abcdefghij' })).json();
  assert.equal(r.access_token, 'at2');
  var bad = await post('/google/refresh', { refresh_token: 'rt-revoked-0123456789abc' });
  assert.equal(bad.status, 401);
  assert.equal((await bad.json()).error, 'expired');

  await go('/google/callback?state=' + 'cd'.repeat(16) + '&error=access_denied');
  var no = await post('/google/claim', { state: 'cd'.repeat(16), verifier });
  assert.equal(no.status, 400);
  assert.match((await no.json()).error, /didn't allow/);
  assert.match(await (await go('/google/callback?state=nothex&code=1')).text(), /didn't come from the watchface/);

  delete e.GOOGLE_CLIENT_SECRET;
  assert.equal((await (await go('/google/config')).json()).configured, false);
});

test('a watch from before named links keeps its link, as "First link", when it makes one for Billy', async () => {
  var storage = memStorage(), w = new Watch({ storage: storage }, {});
  var sha = async (s) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))).map((b) => b.toString(16).padStart(2, '0')).join('');
  var old = 'ab'.repeat(18);
  await storage.put('meta', { rev: 1, keyHash: 'k', tokenHash: await sha(old) });
  var call = async (op, b) => (await w.fetch(new Request('https://watch/do/' + op, { method: 'POST', body: JSON.stringify(b) }))).json();
  var ping = (secret) => w.fetch(new Request('https://watch/do/mcp', { method: 'POST', body: JSON.stringify({ secret: secret, message: { jsonrpc: '2.0', id: 1, method: 'ping' }, collector: 'ChatGPT' }) }));
  assert.equal((await ping(old)).status, 200);
  var billy = await call('phone', { keyHash: 'k', action: 'connector', name: 'Billy' });
  assert.equal((await ping(old)).status, 200);
  assert.equal((await ping(billy.secret)).status, 200);
  var links = (await call('phone', { keyHash: 'k', action: 'links' })).links;
  assert.deepEqual(links.map((l) => l.name), ['First link', 'Billy']);
  await call('phone', { keyHash: 'k', action: 'cutoff', id: 'first' });
  assert.equal((await ping(old)).status, 404);
  assert.equal((await ping(billy.secret)).status, 200);
});
