// AdaptiveInfo relay: a Cloudflare Worker. One Durable Object per watch holds its knowledge base.
//
//   POST /mcp/<token>        the MCP connector you add to ChatGPT or Claude (the token is the secret)
//   POST /ingest/<token>     a whole snapshot (JSON, or a document's text with JSON in it), e.g. from the
//                            Google Apps Script that forwards the Doc a ChatGPT scheduled task writes
//   POST /v1/sync            the phone: send the screen and answers, get the knowledge and requests
//                            for the face's assistant   (Authorization: Bearer <phone key>)
//   POST /v1/connector       the phone: a connector link for one assistant ({name}); one with that name is replaced
//   POST /v1/cutoff          the phone: cut off one link ({id}); the others keep working
//   POST /v1/wipe            the phone: delete everything stored for this watch
//   POST /lab/<secret>/<op>  the layout lab and a debug build of the face (lab.js); its own store
//   /google/...              Google sign-in for the face (google.js): tokens pass through to the phone,
//                            never stored here
//
// The phone key never leaves the phone and is never shown; the device's id is a hash of it. No API
// keys, sign-ins or email ever come here: only the Collector's short summaries, which expire.

import * as kb from './kb.js';
import { handle } from './mcp.js';
import { lab } from './lab.js';
import * as google from './google.js';

var MAX_BODY = 256 * 1024;

function json(data, status, extra) {
  return new Response(JSON.stringify(data), { status: status || 200, headers: Object.assign({ 'content-type': 'application/json', 'cache-control': 'no-store' }, extra || {}) });
}

async function sha256hex(s) {
  var d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}

function randomHex(n) {
  var a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return Array.from(a).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}

function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  var x = 0;
  for (var i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

async function body(req) {
  var t = await req.text();
  if (t.length > MAX_BODY) throw new Error('too large');
  return t ? JSON.parse(t) : {};
}

async function text(req) {
  var t = await req.text();
  if (t.length > MAX_BODY) throw new Error('too large');
  return t;
}

// Who is writing, from the caller's user agent: shown in settings next to each item.
function collectorOf(req) {
  var ua = (req.headers.get('user-agent') || '').toLowerCase();
  if (ua.indexOf('openai') >= 0 || ua.indexOf('chatgpt') >= 0) return 'ChatGPT';
  if (ua.indexOf('claude') >= 0 || ua.indexOf('anthropic') >= 0) return 'Claude';
  if (ua.indexOf('gemini') >= 0 || ua.indexOf('google') >= 0) return 'Gemini';
  return 'assistant';
}

// Connector links: one per assistant (Billy, ChatGPT, Claude...), each cut off on its own. Only a hash
// of each secret is kept, so a link can't be shown again from here: the phone keeps the links.
// A watch from before named links has one tokenHash: it is the link named "First link".
var MAX_LINKS = 8;
function tokensOf(m) {
  var t = Array.isArray(m.tokens) ? m.tokens.slice() : [];
  if (m.tokenHash && !t.some(function (x) { return x.id === 'first'; })) t.unshift({ id: 'first', name: 'First link', hash: m.tokenHash, at: 0, used: 0 });
  return t;
}
function linksOf(m) { return tokensOf(m).map(function (t) { return { id: t.id, name: t.name, at: t.at || 0, used: t.used || 0 }; }); }
function linkName(n) { return String(n || '').replace(/[^\w .'-]/g, '').trim().slice(0, 24) || 'First link'; }

// The Durable Object's storage, in the shape kb.js expects.
function storeOf(storage) {
  return {
    get: function (k) { return storage.get(k); },
    put: function (k, v) { return storage.put(k, v); },
    delete: function (k) { return storage.delete(k); },
    list: async function (prefix) {
      var m = await storage.list(prefix ? { prefix: prefix } : {});
      var out = [];
      m.forEach(function (v, k) { out.push({ key: k, value: v }); });
      return out;
    }
  };
}

export class Watch {
  constructor(state, env) { this.state = state; this.store = storeOf(state.storage); }

  async alarm() { await this.state.storage.delete('gcode'); }

  async fetch(req) {
    var url = new URL(req.url), op = url.pathname.slice('/do/'.length), now = Date.now(), store = this.store;
    var input = req.method === 'POST' ? await req.json() : {};
    if (op.indexOf('lab/') === 0) return json(await lab(store, op.slice(4), input, now));
    if (op === 'google/hold') {        // the one-time sign-in code, under its own id; gone in ten minutes
      await store.put('gcode', input);
      if (this.state.storage.setAlarm) await this.state.storage.setAlarm(now + google.HOLD_MS);
      return json({ ok: true });
    }
    if (op === 'google/take') {
      var held = await store.get('gcode');
      if (held) await store.delete('gcode');
      return json({ held: held || null });
    }
    var m = await kb.meta(store);

    if (op === 'phone') {             // every phone call proves the phone key
      if (!m.keyHash) { m.keyHash = input.keyHash; await store.put('meta', m); }
      if (!same(m.keyHash, input.keyHash)) return json({ error: 'wrong key' }, 403);
      var a = input.action;
      if (a === 'sync') {
        await kb.setScreen(store, input.screen, input.share ? input.snapshot : null, now);
        await kb.answerAsks(store, input.answers, now);
        var meta = await kb.meta(store);
        var syncs = (await kb.syncLog(store)).slice(0, 5), asks = await kb.waitingAsks(store, now);
        if (input.since != null && input.since === meta.rev) return json({ rev: meta.rev, same: true, connector: tokensOf(meta).length > 0, links: linksOf(meta), syncs: syncs, asks: asks });
        var k = await kb.knowledge(store, now);
        return json({ rev: k.rev, items: k.items, notes: k.notes, connector: tokensOf(meta).length > 0, links: linksOf(meta), syncs: syncs, asks: asks });
      }
      if (a === 'connector') {       // a link for one assistant; a link with the same name is replaced
        var name = linkName(input.name), secret = randomHex(18), lid = randomHex(4);
        var keep = tokensOf(m).filter(function (t) { return t.name !== name; });
        m.tokens = keep.concat([{ id: lid, name: name, hash: await sha256hex(secret), at: now, used: 0 }]).slice(-MAX_LINKS);
        delete m.tokenHash;
        await store.put('meta', m);
        return json({ secret: secret, id: lid, name: name });
      }
      if (a === 'cutoff') {          // cut off one link; the others keep working
        m.tokens = tokensOf(m).filter(function (t) { return t.id !== input.id; });
        delete m.tokenHash;
        await store.put('meta', m);
        return json({ links: linksOf(m) });
      }
      if (a === 'links') return json({ links: linksOf(m) });
      if (a === 'forget') return json(await kb.forget(store, input.id));
      if (a === 'retire') return json(await kb.upsert(store, [{ about: input.about, done: true }], 'phone', now));
      if (a === 'wipe') { await kb.wipe(store); await store.put('meta', { rev: m.rev + 1, keyHash: m.keyHash }); return json({ wiped: true }); }
      return json({ error: 'unknown action' }, 400);
    }

    if (op === 'mcp' || op === 'ingest') {
      var h = await sha256hex(input.secret || ''), tok = tokensOf(m).filter(function (t) { return same(t.hash, h); })[0];
      if (!tok) return json({ error: 'unknown connector' }, 404);
      if (!input.collector || input.collector === 'assistant') input.collector = tok.name;
      if (now - (tok.used || 0) > 10 * 60000) {   // when each link was last used, for settings (at most every 10 min)
        m.tokens = tokensOf(m).map(function (t) { return t.id === tok.id ? Object.assign({}, t, { used: now }) : t; });
        delete m.tokenHash;
        await store.put('meta', m);
      }
      if (op === 'ingest') {
        var payload = input.payload;
        if (payload == null) {
          var found = kb.jsonIn(input.text);
          if (found.error) return json({ error: found.error }, 400);
          payload = found.value;
        }
        var r = await kb.ingest(store, payload, input.collector, now);
        return json(r, r.error ? 400 : 200);
      }
      var reply = await handle(input.message, store, { now: function () { return Date.now(); }, collector: input.collector });
      return reply ? json(reply) : new Response(null, { status: 202 });
    }
    return json({ error: 'not found' }, 404);
  }
}

function watchFor(env, id) { return env.WATCH.get(env.WATCH.idFromName(id)); }

async function forward(env, id, op, payload) {
  return watchFor(env, id).fetch('https://watch/do/' + op, { method: 'POST', body: JSON.stringify(payload) });
}

export default {
  async fetch(req, env) {
    var url = new URL(req.url), path = url.pathname;
    try {
      if (path === '/' || path === '') {
        return new Response('AdaptiveInfo relay. Add your connector URL from the watchface settings to ChatGPT or Claude.\n', { headers: { 'content-type': 'text/plain' } });
      }

      var mm = /^\/mcp\/([a-f0-9]{24})\.([a-f0-9]{36})\/?$/.exec(path);
      if (mm) {
        if (req.method === 'GET') return new Response('This MCP server does not stream; POST JSON-RPC here.', { status: 405, headers: { allow: 'POST' } });
        if (req.method === 'DELETE') return new Response(null, { status: 405, headers: { allow: 'POST' } });
        if (req.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });
        var msg;
        try { msg = await body(req); } catch (e) { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
        if (Array.isArray(msg)) return json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Batches are not supported' } }, 400);
        var named = String(req.headers.get('x-collector') || '').replace(/[^\w .-]/g, '').trim().slice(0, 24);
        return forward(env, mm[1], 'mcp', { secret: mm[2], message: msg, collector: named || collectorOf(req) });
      }

      var im = /^\/ingest\/([a-f0-9]{24})\.([a-f0-9]{36})\/?$/.exec(path);
      if (im) {
        if (req.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });
        var raw;
        try { raw = await text(req); } catch (e) { return json({ error: 'too large' }, 413); }
        var parsed = null;
        try { parsed = JSON.parse(raw); } catch (e) { parsed = null; }
        var who = req.headers.get('x-collector') || (/google-apps-script/i.test(req.headers.get('user-agent') || '') ? 'ChatGPT' : collectorOf(req));
        return forward(env, im[1], 'ingest', parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? { secret: im[2], payload: parsed, collector: who } : { secret: im[2], text: raw, collector: who });
      }

      var lm = /^\/lab\/([a-f0-9]{48})\/(jobs|take|result|results|sample|samples|ping|status|wipe)$/.exec(path);
      if (lm) {
        if (req.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });
        var li;
        try { li = await body(req); } catch (e) { return json({ error: 'bad body' }, 400); }
        return forward(env, 'lab:' + (await sha256hex('lab:' + lm[1])).slice(0, 24), 'lab/' + lm[2], li);
      }

      if (path.indexOf('/google/') === 0) {
        var g = await google.route(req, env, path, {
          hash: async function (state) { return 'google:' + (await sha256hex('google:' + state)).slice(0, 24); },
          hold: async function (id, value) { await forward(env, id, 'google/hold', value); },
          take: async function (id) { var r = await forward(env, id, 'google/take', {}); return (await r.json()).held; },
          fetch: env.FETCH
        });
        if (g) return g;
      }

      var pm = /^\/v1\/(sync|connector|cutoff|links|forget|retire|wipe)$/.exec(path);
      if (pm && req.method === 'POST') {
        var auth = req.headers.get('authorization') || '', key = auth.replace(/^Bearer\s+/i, '');
        if (!/^[a-f0-9]{48,128}$/.test(key)) return json({ error: 'missing phone key' }, 401);
        var id = (await sha256hex('device:' + key)).slice(0, 24);
        var input = await body(req);
        input.action = pm[1];
        input.keyHash = await sha256hex('key:' + key);
        var r = await forward(env, id, 'phone', input);
        if (pm[1] === 'connector' && r.status === 200) {
          var j = await r.json();
          return json({ url: url.origin + '/mcp/' + id + '.' + j.secret, id: j.id, name: j.name });
        }
        return r;
      }
      return json({ error: 'not found' }, 404);
    } catch (e) {
      return json({ error: 'relay error' }, 500);
    }
  }
};
