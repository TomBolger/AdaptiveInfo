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
  // a wrong phone key can't read this watch; a new connector retires the old one
  var other = await worker.fetch(new Request(base + '/v1/sync', { method: 'POST', headers: { authorization: 'Bearer ' + 'cd'.repeat(32) }, body: '{}' }), e);
  assert.equal((await other.json()).items.length, 0);
  await phone('connector');
  assert.equal((await mcp({ jsonrpc: '2.0', id: 3, method: 'ping' })).status, 404);
  assert.equal((await worker.fetch(new Request(url, { method: 'GET' }), e)).status, 405);
  await phone('wipe');
  assert.equal((await (await phone('sync', {})).json()).items.length, 0);
});
