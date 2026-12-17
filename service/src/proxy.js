// The proxy: /p/<service>/<path> -> Google, with our key instead of the caller's.
//
// Device token in `Authorization: Bearer hd_...`. Only the paths the three apps use are allowed.
// Keys the caller sends are dropped; the server key goes in. Bodies are never logged or stored:
// they pass through as bytes (the hub only reads the parts that set the price). The response comes
// back untouched, plus x-hub-cost (micro-dollars, or "pending" while a stream runs) and x-hub-balance.

import { clock, gfail, num, publicUrl } from './util.js';
import * as auth from './auth.js';
import { debit, dailyLimitMicros, spentToday } from './ledger.js';
import { maybeAutoTopUp } from './billing.js';
import * as cost from './cost.js';

var UPSTREAM = {
  gemini: 'https://generativelanguage.googleapis.com',
  routes: 'https://routes.googleapis.com',
  places: 'https://places.googleapis.com',
  maps: 'https://maps.googleapis.com',
  tts: 'https://texttospeech.googleapis.com'
};

var MAX_BODY = 10 * 1024 * 1024;
var DROP_QUERY = ['key', 'signature', 'client', 'access_token', 'oauth_token', 'quotaUser', 'userIp'];
var PASS_HEADERS = ['content-type', 'accept', 'accept-language', 'x-goog-fieldmask'];
var PLACE = '[A-Za-z0-9_-]{1,300}';

// [service, method, path pattern, operation]
var ALLOW = [
  ['gemini', 'GET', /^v1(beta)?\/models$/, 'models'],
  ['gemini', 'POST', /^v1(beta)?\/models\/([A-Za-z0-9._-]{1,80}):(generateContent|streamGenerateContent)$/, 'generate'],
  ['gemini', 'POST', /^v1beta\/interactions$/, 'interactions'],
  ['routes', 'POST', /^directions\/v2:computeRoutes$/, 'routes'],
  ['places', 'POST', /^v1\/places:searchText$/, 'text'],
  ['places', 'POST', /^v1\/places:searchNearby$/, 'nearby'],
  ['places', 'POST', /^v1\/places:autocomplete$/, 'autocomplete'],
  ['places', 'GET', new RegExp('^v1/places/' + PLACE + '$'), 'details'],
  ['places', 'GET', new RegExp('^v1/places/' + PLACE + '/photos/' + PLACE + '/media$'), 'photo'],
  ['maps', 'GET', /^maps\/api\/staticmap$/, 'static'],
  ['maps', 'GET', /^maps\/api\/geocode\/json$/, 'geocode'],
  ['maps', 'GET', /^maps\/api\/timezone\/json$/, 'timezone'],
  ['tts', 'POST', /^v1\/text:synthesize$/, 'tts']
];

export var CORS = {
  'access-control-allow-origin': '*',
  'access-control-expose-headers': 'x-hub-cost, x-hub-balance'
};

export function preflight() {
  return new Response(null, { status: 204, headers: Object.assign({
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'authorization, content-type, x-goog-fieldmask, x-goog-api-key',
    'access-control-max-age': '86400'
  }, CORS) });
}

export function match(service, method, rest) {
  for (var i = 0; i < ALLOW.length; i++) {
    var a = ALLOW[i];
    if (a[0] !== service || a[1] !== method) continue;
    var m = a[2].exec(rest);
    if (m) return { op: a[3], m: m };
  }
  return null;
}

function keyFor(env, service) {
  if (service === 'gemini') return env.GEMINI_API_KEY;
  if (service === 'tts') return env.TTS_API_KEY || env.MAPS_API_KEY;
  return env.MAPS_API_KEY;
}

function parse(bytes) {
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch (e) { return null; }
}

// Checks that need the request body, before anything goes upstream. -> error Response or null
function checkBody(op, model, body) {
  if (op === 'generate') {
    if (!cost.geminiOffered(model)) return gfail(400, 'INVALID_ARGUMENT', 'Model ' + model + ' is not offered here. See /pricing for the models you can use.');
    if (body && body.cachedContent) return gfail(400, 'INVALID_ARGUMENT', 'cachedContent is not supported here.');
  }
  if (op === 'interactions') {
    if (!body) return gfail(400, 'INVALID_ARGUMENT', 'Send a JSON body.');
    if (body.store !== false) return gfail(400, 'INVALID_ARGUMENT', 'Set "store": false; stored interactions are not supported here.');
    if (body.previous_interaction_id || body.agent || body.agent_config || body.background || body.stream) {
      return gfail(400, 'INVALID_ARGUMENT', 'Only single, non-streamed model interactions are supported here.');
    }
    if (!cost.geminiOffered(body.model)) return gfail(400, 'INVALID_ARGUMENT', 'Model ' + body.model + ' is not offered here. See /pricing for the models you can use.');
  }
  return null;
}

// The price of a finished, successful request whose cost doesn't depend on the response.
function fixedCost(op, mask, body) {
  if (op === 'routes') return cost.mapsCost(cost.routesSku(mask, body));
  if (op === 'text' || op === 'nearby' || op === 'details') return cost.mapsCost(cost.placesSku(op, mask));
  if (op === 'autocomplete') return cost.mapsCost('places.autocomplete');
  if (op === 'photo') return cost.mapsCost('places.photo');
  if (op === 'static') return cost.mapsCost('maps.static');
  if (op === 'geocode') return cost.mapsCost('maps.geocode');
  if (op === 'timezone') return cost.mapsCost('maps.timezone');
  if (op === 'tts') return cost.ttsCost(body);
  return null;
}

function outHeaders(upstream, extra) {
  var h = new Headers();
  upstream.headers.forEach(function (v, k) {
    if (k === 'set-cookie' || k === 'alt-svc' || k === 'server-timing' || k === 'content-length') return;
    h.set(k, v);
  });
  Object.keys(CORS).forEach(function (k) { h.set(k, CORS[k]); });
  Object.keys(extra).forEach(function (k) { h.set(k, String(extra[k])); });
  return h;
}

// The models list, cut to the models we offer (so an app that picks "the newest Flash" from it
// always picks one that works here).
function filterModels(bytes) {
  var j = parse(bytes);
  if (!j || !Array.isArray(j.models)) return bytes;
  j.models = j.models.filter(function (m) { return cost.geminiOffered(m && m.name); });
  return new TextEncoder().encode(JSON.stringify(j));
}

// Charge the account. A failed write doesn't take the answer away from the caller.
async function settle(env, ctx, who, service, c) {
  try {
    var r = await debit(env, who.account, who.device, service, c);
    if (r.autoDue) ctx.waitUntil(maybeAutoTopUp(env, who.account.id).catch(function () {}));
    return r.balance;
  } catch (e) {
    console.error('watch-hub debit failed:', e && e.name);
    return who.account.balance_micros;
  }
}

// Reads the copy of a streamed answer, keeping only the last usageMetadata and whether Search was
// used; then charges for it.
async function meterStream(env, ctx, who, model, stream) {
  var reader = stream.getReader(), dec = new TextDecoder(), feed = cost.objectScanner();
  var usage = null, grounded = false;
  for (;;) {
    var step = await reader.read();
    if (step.done) break;
    feed(dec.decode(step.value, { stream: true })).forEach(function (o) {
      if (o.usageMetadata) usage = o.usageMetadata;
      if (cost.chunkGrounded(o)) grounded = true;
    });
  }
  if (!usage && !grounded) return;
  var c = cost.geminiCost(model, cost.fromUsageMetadata(usage), grounded, clock.now());
  await settle(env, ctx, who, 'gemini', c);
}

export async function handle(req, env, ctx, service, rest) {
  if (!UPSTREAM[service]) return gfail(404, 'NOT_FOUND', 'No such service here.', CORS);
  var url = new URL(req.url);
  var hit = match(service, req.method, rest);
  if (!hit) return gfail(404, 'NOT_FOUND', 'This request is not offered here.', CORS);

  var who = await auth.device(req, env);
  if (!who) return gfail(401, 'UNAUTHENTICATED', 'Sign in again: this app is not linked to an account, or was removed.', CORS);
  if (who.device.rl_n > num(env.DEVICE_RATE_PER_MIN, 120)) {
    return gfail(429, 'RESOURCE_EXHAUSTED', 'Too many requests from this app. Try again in a minute.', Object.assign({ 'retry-after': '60' }, CORS));
  }
  var key = keyFor(env, service);
  if (!key) return gfail(503, 'UNAVAILABLE', 'This service is not set up yet.', CORS);

  var op = hit.op, free = op === 'models';
  if (!free) {
    if (who.account.balance_micros <= 0) {
      return gfail(402, 'CREDITS', 'Out of credit. Add credit at ' + publicUrl(env, req) + '/account',
        Object.assign({ 'x-hub-balance': who.account.balance_micros }, CORS));
    }
    if (spentToday(who.account) >= dailyLimitMicros(env)) {
      return gfail(429, 'DAILY_LIMIT', 'Today\'s spending limit is reached. It resets at midnight UTC.', CORS);
    }
  }

  // The request: body as bytes (passed on unchanged), headers from a short allowlist.
  var bytes = null, body = null;
  if (req.method === 'POST') {
    if (Number(req.headers.get('content-length') || 0) > MAX_BODY) return gfail(413, 'INVALID_ARGUMENT', 'Request too large.', CORS);
    bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length > MAX_BODY) return gfail(413, 'INVALID_ARGUMENT', 'Request too large.', CORS);
    body = parse(bytes);
  }
  var model = op === 'generate' ? hit.m[2] : op === 'interactions' ? cost.modelId(body && body.model) : null;
  var bad = checkBody(op, model, body);
  if (bad) { Object.keys(CORS).forEach(function (k) { bad.headers.set(k, CORS[k]); }); return bad; }

  var mask = req.headers.get('x-goog-fieldmask') || url.searchParams.get('fields') || url.searchParams.get('$fields') || '';
  var fixed = fixedCost(op, mask, body);
  if (fixed && fixed.error) return gfail(400, 'INVALID_ARGUMENT', fixed.error, CORS);

  var target = new URL(UPSTREAM[service] + '/' + rest);
  url.searchParams.forEach(function (v, k) { if (DROP_QUERY.indexOf(k) < 0) target.searchParams.append(k, v); });
  var headers = new Headers();
  PASS_HEADERS.forEach(function (h) { var v = req.headers.get(h); if (v) headers.set(h, v); });
  if (service === 'maps') target.searchParams.set('key', key);
  else headers.set('x-goog-api-key', key);

  var upstream;
  try {
    upstream = await fetch(target.toString(), { method: req.method, headers: headers, body: bytes, redirect: 'follow' });
  } catch (e) {
    return gfail(502, 'UNAVAILABLE', 'Google could not be reached. Try again.', CORS);
  }
  var balance = who.account.balance_micros;

  // Failed upstream requests are not billed by Google, so not by us.
  if (!upstream.ok) return new Response(upstream.body, { status: upstream.status, headers: outHeaders(upstream, { 'x-hub-cost': 0, 'x-hub-balance': balance }) });

  if (op === 'generate' && hit.m[3] === 'streamGenerateContent' && upstream.body) {
    var pair = upstream.body.tee();
    ctx.waitUntil(meterStream(env, ctx, who, model, pair[1]).catch(function () {}));
    return new Response(pair[0], { status: upstream.status, headers: outHeaders(upstream, { 'x-hub-cost': 'pending', 'x-hub-balance': balance }) });
  }

  if (op === 'models') {
    var listed = filterModels(new Uint8Array(await upstream.arrayBuffer()));
    return new Response(listed, { status: upstream.status, headers: outHeaders(upstream, { 'x-hub-cost': 0, 'x-hub-balance': balance }) });
  }

  var out = upstream.body, c = fixed;
  if (op === 'generate' || op === 'interactions' || op === 'geocode' || op === 'timezone') {
    out = new Uint8Array(await upstream.arrayBuffer());
    var j = parse(out);
    if (op === 'generate') c = cost.geminiCost(model, cost.fromUsageMetadata(j && j.usageMetadata), cost.chunkGrounded(j), clock.now());
    else if (op === 'interactions') c = cost.geminiCost(model, cost.fromInteractionUsage(j && j.usage), cost.interactionGrounded(j), clock.now());
    else if (!j || (j.status !== 'OK' && j.status !== 'ZERO_RESULTS')) c = { micros: 0, sku: fixed.sku, units: 0 };
  }
  if (c && c.micros > 0) balance = await settle(env, ctx, who, service, c);
  return new Response(out, { status: upstream.status, headers: outHeaders(upstream, { 'x-hub-cost': c ? c.micros : 0, 'x-hub-balance': balance }) });
}
