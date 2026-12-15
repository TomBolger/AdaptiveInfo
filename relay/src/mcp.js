// A small MCP server (JSON-RPC over Streamable HTTP, JSON responses, no sessions) for the Collector:
// the AI that knows you (ChatGPT, Claude, ...) reads and updates your watch's knowledge base with these
// tools. Transport-free: handle(message, kbStore, ctx) returns the JSON-RPC reply, or null for a
// notification.

import * as kb from './kb.js';

export var VERSION = '0.1.0';
var PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

export var INSTRUCTIONS = [
  'AdaptiveInfo is a smartwatch face. A phone-side agent decides what cards the watch shows, using live data',
  '(location, motion, fitness, the phone calendar, weather, traffic). It cannot read email or know the person.',
  'You are its Collector: you know the person and can read their email, calendar and history. Your job is to',
  'keep a small knowledge base of things that may matter on their wrist in the next ~48 hours, plus lasting',
  'notes about them. You write knowledge, not cards: the phone decides when and how to show it.',
  '',
  'Each run: call get_knowledge first, then upsert_items with new or changed items, and retire stale ones',
  'with done: true. Keep the same `about` key for the same thing across runs (e.g. "package:rei-order-4821",',
  '"event:dentist-2026-12-14", "flight:ua-1423-2026-12-20", "person:mom-birthday", "bill:electric-dec").',
  'Good items: deliveries and pickups, travel and check-in times, bills and deadlines, things to bring to a',
  'calendar event, who is coming over, changed plans in email, reservations, school notices, reminders the',
  'person would want at the right place or time. Give `from`/`until` as the window when it matters, a place',
  'when it matters somewhere, `why` in a few words, importance 1-5 (5 = must not miss).',
  'Do not copy the calendar: the phone already has it. Only add an event when you know something extra about',
  'it, and then use the event\'s own title in `title` so the phone can join them.',
  'Use remember for durable facts that change what is useful to them (hobbies and where they do them, routines,',
  'people, preferences), e.g. "Skis at Crystal Mountain most winter Saturdays; on ski days snow, lift status',
  'and the drive matter". Keep notes short and few; update an existing note by its id instead of adding.',
  'Never store passwords, codes, full card numbers or anything secret. Summaries only; no full email text.'
].join('\n');

function obj(props, required) { return { type: 'object', properties: props, required: required || [], additionalProperties: false }; }

var ITEM = obj({
  about: { type: 'string', description: 'Stable key "kind:name" for this thing, the same every run, e.g. "package:rei-order-4821".' },
  title: { type: 'string', description: 'Short title, max 60 characters. For a calendar event, the event\'s own title.' },
  detail: { type: 'string', description: 'What the person needs to know, max 400 characters.' },
  why: { type: 'string', description: 'Why it matters now, a few words.' },
  from: { type: 'string', description: 'ISO 8601 time from which it is relevant (optional).' },
  until: { type: 'string', description: 'ISO 8601 time after which it no longer matters. Default: a day; max: a week.' },
  importance: { type: 'integer', minimum: 1, maximum: 5, description: '1 nice to know ... 5 must not miss. Default 3.' },
  time: { type: 'string', description: 'ISO 8601 time it happens, when at a set time (a pickup, a delivery window, a reservation).' },
  leave: { type: 'string', description: 'For a "trip:" item: ISO 8601 time to leave.' },
  icon: { type: 'string', description: 'Card icon, one word (e.g. package, plane, food, calendar).' },
  place: obj({ name: { type: 'string' }, lat: { type: 'number' }, lon: { type: 'number' } }),
  source: { type: 'string', description: 'Where you learned it: email, calendar, chat, memory...' },
  done: { type: 'boolean', description: 'true retires the item (it happened, or no longer matters).' }
}, ['about']);

export var TOOLS = [
  { name: 'get_knowledge', title: 'Read the watch\'s knowledge base',
    description: 'Everything you and other Collectors have stored for the watch: current items and notes about the person. Call this first on every run.',
    inputSchema: obj({}), annotations: { readOnlyHint: true, openWorldHint: false } },
  { name: 'upsert_items', title: 'Add or update knowledge',
    description: 'Add or update items by their `about` key (fields left out keep their values). Set done: true to retire an item. Up to 40 per call.',
    inputSchema: obj({ items: { type: 'array', items: ITEM, maxItems: 40 } }, ['items']),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
  { name: 'remember', title: 'Remember something about the person',
    description: 'Store or update a short lasting note about the person that changes what is useful on their watch. Pass the id of an existing note to update it.',
    inputSchema: obj({ text: { type: 'string', maxLength: 300 }, id: { type: 'string', description: 'Existing note id to update, or a short name for a new one.' } }, ['text']),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
  { name: 'forget', title: 'Forget a note',
    description: 'Remove a note that is wrong or no longer true.',
    inputSchema: obj({ id: { type: 'string' } }, ['id']),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false } },
  { name: 'ask_watchface', title: 'Ask the watchface to change',
    description: 'Pass a request to the watchface\'s own assistant, as if the person said it in the watchface settings: which cards to show more or less, card shapes and pins, look, battery, places, what to remember. It runs on the phone, so it is applied the next time the phone syncs (within minutes while the watchface is on the watch). Check the answer later with get_watchface_replies.',
    inputSchema: obj({ request: { type: 'string', maxLength: 500, description: 'What the person wants, in their words.' } }, ['request']),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } },
  { name: 'get_watchface_replies', title: 'Read the watchface\'s answers',
    description: 'Requests from the last day and the watchface assistant\'s answers; a request without an answer is still waiting for the phone.',
    inputSchema: obj({}), annotations: { readOnlyHint: true, openWorldHint: false } },
  { name: 'get_screen', title: 'See what the watch shows',
    description: 'The cards on the watch right now and, if the person allowed it, roughly where they are and what they are doing.',
    inputSchema: obj({}), annotations: { readOnlyHint: true, openWorldHint: false } }
];

function ok(id, result) { return { jsonrpc: '2.0', id: id, result: result }; }
function fail(id, code, message) { return { jsonrpc: '2.0', id: id == null ? null : id, error: { code: code, message: message } }; }
function textResult(data, isError) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 1) }], structuredContent: data, isError: !!isError };
}

function iso(t) { return t == null ? null : new Date(t).toISOString(); }
function forReading(k) {
  return {
    items: k.items.map(function (it) {
      var o = { about: it.about, title: it.title, importance: it.importance, until: iso(it.until) };
      if (it.from != null) o.from = iso(it.from);
      if (it.detail) o.detail = it.detail;
      if (it.why) o.why = it.why;
      if (it.place) o.place = it.place;
      if (it.time) o.time = iso(it.time);
      if (it.leave) o.leave = iso(it.leave);
      if (it.source) o.source = it.source;
      if (it.by) o.by = it.by;
      return o;
    }),
    notes: k.notes.map(function (n) { return { id: n.id, text: n.text }; })
  };
}

async function call(name, args, store, ctx) {
  var now = ctx.now();
  args = args || {};
  if (name === 'get_knowledge') return textResult(Object.assign({ now: iso(now) }, forReading(await kb.knowledge(store, now))));
  if (name === 'upsert_items') {
    var r = await kb.upsert(store, args.items, ctx.collector, now);
    return textResult(r, !!r.error || (r.errors && r.errors.length && !r.saved.length && !r.retired.length));
  }
  if (name === 'remember') { var m = await kb.remember(store, args.text, args.id, ctx.collector, now); return textResult(m, !!m.error); }
  if (name === 'forget') { var f = await kb.forget(store, args.id); return textResult(f, !!f.error); }
  if (name === 'ask_watchface') { var q = await kb.ask(store, args.request, ctx.collector, now); return textResult(q, !!q.error); }
  if (name === 'get_watchface_replies') {
    return textResult({ now: iso(now), requests: (await kb.asks(store, now)).map(function (a) {
      return { id: a.id, request: a.text, asked: iso(a.at), answer: a.answer || null, ok: a.answer ? a.ok : null, answered: iso(a.answeredAt) };
    }) });
  }
  if (name === 'get_screen') {
    var sc = await kb.screen(store, now), sn = await kb.snapshot(store, now);
    return textResult({ now: iso(now), shown_at: iso(sc.at), situation: sc.situation || null, cards: sc.cards, where: sn ? { place: sn.place, moving: sn.moving, situation: sn.situation } : null });
  }
  return null;
}

export async function handle(msg, store, ctx) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return fail(msg && msg.id, -32600, 'Invalid request');
  }
  var isNote = !('id' in msg);
  var p = msg.params || {};
  if (isNote) return null;   // notifications/initialized and friends: nothing to say back
  switch (msg.method) {
    case 'initialize':
      return ok(msg.id, {
        protocolVersion: PROTOCOLS.indexOf(p.protocolVersion) >= 0 ? p.protocolVersion : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'adaptiveinfo', title: 'AdaptiveInfo watch', version: VERSION },
        instructions: INSTRUCTIONS
      });
    case 'ping': return ok(msg.id, {});
    case 'tools/list': return ok(msg.id, { tools: TOOLS });
    case 'tools/call': {
      var res;
      try { res = await call(p.name, p.arguments, store, ctx); } catch (e) { return ok(msg.id, textResult({ error: String(e && e.message || e) }, true)); }
      return res ? ok(msg.id, res) : fail(msg.id, -32602, 'Unknown tool: ' + p.name);
    }
    case 'resources/list': return ok(msg.id, { resources: [] });
    case 'prompts/list': return ok(msg.id, { prompts: [] });
    default: return fail(msg.id, -32601, 'Method not found: ' + msg.method);
  }
}
