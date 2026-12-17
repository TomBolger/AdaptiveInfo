import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, jsonResponse, T0 } from './helpers.js';
import { clock } from '../src/util.js';

var GEM = 'https://generativelanguage.googleapis.com';
var usage = { promptTokenCount: 1000, candidatesTokenCount: 200, thoughtsTokenCount: 100, totalTokenCount: 1300 };
// gemini-3.8-flash before 2027: 1000 * 0.75 + 300 * 3.75 = 1875 micro-dollars
var COST = 1875;

function upstreamCalls(t) { return t.fetch.calls.filter((c) => c.url.indexOf('oauth2/v3/certs') < 0); }

test('allowlist: unknown paths, services and methods are refused without going upstream', async () => {
  var t = await setup();
  var u = await t.user();
  var auth = { authorization: 'Bearer ' + u.token };
  var refused = [
    ['GET', '/p/gemini/v1beta/files'],
    ['POST', '/p/gemini/v1beta/cachedContents'],
    ['POST', '/p/gemini/v1beta/models/gemini-3.8-flash:countTokens'],
    ['GET', '/p/gemini/v1beta/interactions/abc'],
    ['GET', '/p/gemini/v1beta/models/gemini-3.8-flash:generateContent'],
    ['POST', '/p/gemini/v1beta/models/../../v1/files:generateContent'],
    ['POST', '/p/routes/distanceMatrix/v2:computeRouteMatrix'],
    ['POST', '/p/places/v1/places:searchText/extra'],
    ['GET', '/p/maps/maps/api/directions/json'],
    ['GET', '/p/maps/maps/api/place/nearbysearch/json'],
    ['POST', '/p/tts/v1/voices'],
    ['GET', '/p/tesla/api/1/vehicles'],
    ['GET', '/p/gemini/https://evil.example/x']
  ];
  for (var [m, p] of refused) {
    var r = await t.call(m, p, { headers: auth, body: m === 'POST' ? {} : undefined });
    assert.equal(r.status, 404, m + ' ' + p);
    assert.equal((await r.json()).error.status, 'NOT_FOUND');
  }
  assert.equal(upstreamCalls(t).length, 0);
});

test('proxy: strips client keys and credentials, injects the server key, passes the body through untouched', async () => {
  var t = await setup();
  var u = await t.user();
  var reply = JSON.stringify({ candidates: [{ content: { parts: [{ text: 'hi' }] } }], usageMetadata: usage });
  t.fetch.on(GEM + '/v1beta/models/gemini-3.8-flash:generateContent', () => new Response(reply, { status: 200, headers: { 'content-type': 'application/json', 'x-upstream': 'yes', 'set-cookie': 'NID=1' } }));
  var body = '{"contents":[{"parts":[{"text":"weather in Paris \\u00e9"}]}],  "generationConfig":{}}';
  var r = await t.call('POST', '/p/gemini/v1beta/models/gemini-3.8-flash:generateContent?key=CLIENT-KEY&alt=json', {
    headers: { authorization: 'Bearer ' + u.token, 'x-goog-api-key': 'CLIENT-KEY-2', cookie: 'a=b', 'content-type': 'application/json', 'x-forwarded-for': '1.2.3.4' },
    body: body
  });
  assert.equal(r.status, 200);
  assert.equal(await r.text(), reply);
  assert.equal(r.headers.get('x-upstream'), 'yes');
  assert.equal(r.headers.get('set-cookie'), null);
  assert.equal(r.headers.get('x-hub-cost'), String(COST));
  assert.equal(r.headers.get('x-hub-balance'), String(10e6 - COST));
  var c = upstreamCalls(t)[0];
  var url = new URL(c.url);
  assert.equal(url.origin + url.pathname, GEM + '/v1beta/models/gemini-3.8-flash:generateContent');
  assert.equal(url.searchParams.get('key'), null);
  assert.equal(url.searchParams.get('alt'), 'json');
  assert.equal(c.headers.get('x-goog-api-key'), 'SERVER-GEMINI-KEY');
  assert.equal(c.headers.get('authorization'), null);
  assert.equal(c.headers.get('cookie'), null);
  assert.equal(c.headers.get('x-forwarded-for'), null);
  assert.equal(Buffer.from(c.body).toString('utf8'), body);
  assert.ok(!c.url.includes('CLIENT-KEY'));
  var a = await t.account(u.accountId);
  assert.equal(a.balance_micros, 10e6 - COST);
  var led = t.db.raw.prepare('SELECT * FROM ledger').all();
  assert.equal(led.length, 1);
  assert.equal(led[0].micros, -COST);
  assert.equal(led[0].app, 'face');
  assert.equal(led[0].service, 'gemini');
  assert.equal(led[0].sku, 'gemini:gemini-3.8-flash');
});

test('proxy: Maps web services get the key as a query parameter; images pass through as bytes', async () => {
  var t = await setup();
  var u = await t.user('u', 'maps');
  var png = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 255]);
  t.fetch.on('https://maps.googleapis.com/maps/api/staticmap', () => new Response(png, { headers: { 'content-type': 'image/png' } }));
  var r = await t.call('GET', '/p/maps/maps/api/staticmap?center=1,2&size=10x10&key=MINE&signature=abc', { headers: { authorization: 'Bearer ' + u.token } });
  assert.equal(r.status, 200);
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), png);
  var url = new URL(upstreamCalls(t)[0].url);
  assert.equal(url.searchParams.get('key'), 'SERVER-MAPS-KEY');
  assert.equal(url.searchParams.getAll('key').length, 1);
  assert.equal(url.searchParams.get('signature'), null);
  assert.equal(url.searchParams.get('center'), '1,2');
  assert.equal(r.headers.get('x-hub-cost'), '2000');
  assert.equal(t.db.raw.prepare('SELECT app FROM ledger').get().app, 'maps');
});

test('proxy: geocoding is charged only for answers Google bills', async () => {
  var t = await setup();
  var u = await t.user();
  var status = 'OK';
  t.fetch.on('https://maps.googleapis.com/maps/api/geocode/json', () => jsonResponse({ status: status, results: [] }));
  var h = { authorization: 'Bearer ' + u.token };
  assert.equal((await t.call('GET', '/p/maps/maps/api/geocode/json?address=x', { headers: h })).headers.get('x-hub-cost'), '5000');
  status = 'ZERO_RESULTS';
  assert.equal((await t.call('GET', '/p/maps/maps/api/geocode/json?latlng=1,2', { headers: h })).headers.get('x-hub-cost'), '5000');
  status = 'REQUEST_DENIED';
  assert.equal((await t.call('GET', '/p/maps/maps/api/geocode/json?address=x', { headers: h })).headers.get('x-hub-cost'), '0');
});

test('proxy: Places and Routes charge the SKU from the field mask; the mask goes upstream', async () => {
  var t = await setup();
  var u = await t.user();
  t.fetch.on('https://places.googleapis.com/', () => jsonResponse({ places: [] }));
  t.fetch.on('https://routes.googleapis.com/', () => jsonResponse({ routes: [] }));
  var h = (mask) => ({ authorization: 'Bearer ' + u.token, 'x-goog-fieldmask': mask, 'content-type': 'application/json' });
  var r = await t.call('POST', '/p/places/v1/places:searchText', { headers: h('places.displayName,places.rating,places.location,places.photos'), body: { textQuery: 'x' } });
  assert.equal(r.headers.get('x-hub-cost'), '35000');
  assert.equal(upstreamCalls(t).at(-1).headers.get('x-goog-fieldmask'), 'places.displayName,places.rating,places.location,places.photos');
  assert.equal(upstreamCalls(t).at(-1).headers.get('x-goog-api-key'), 'SERVER-MAPS-KEY');
  r = await t.call('POST', '/p/places/v1/places:searchText', { headers: h('places.id'), body: { textQuery: 'x' } });
  assert.equal(r.headers.get('x-hub-cost'), '0');
  r = await t.call('GET', '/p/places/v1/places/ChIJabc123?fields=id,displayName,reviews', { headers: { authorization: 'Bearer ' + u.token } });
  assert.equal(r.headers.get('x-hub-cost'), '25000');
  r = await t.call('GET', '/p/places/v1/places/ChIJabc123/photos/AbC-_9/media?maxWidthPx=100&skipHttpRedirect=true', { headers: { authorization: 'Bearer ' + u.token } });
  assert.equal(r.headers.get('x-hub-cost'), '7000');
  r = await t.call('POST', '/p/places/v1/places:autocomplete', { headers: h('suggestions.placePrediction.placeId'), body: { input: 'x' } });
  assert.equal(r.headers.get('x-hub-cost'), '2830');
  r = await t.call('POST', '/p/routes/directions/v2:computeRoutes', { headers: h('routes.duration,routes.travelAdvisory.speedReadingIntervals'), body: { travelMode: 'DRIVE', routingPreference: 'TRAFFIC_AWARE_OPTIMAL', extraComputations: ['TRAFFIC_ON_POLYLINE'] } });
  assert.equal(r.headers.get('x-hub-cost'), '15000');
  r = await t.call('POST', '/p/routes/directions/v2:computeRoutes', { headers: h('routes.duration,routes.distanceMeters'), body: { travelMode: 'DRIVE', routingPreference: 'TRAFFIC_AWARE' } });
  assert.equal(r.headers.get('x-hub-cost'), '10000');
  r = await t.call('POST', '/p/routes/directions/v2:computeRoutes', { headers: h('routes.duration,routes.distanceMeters'), body: { travelMode: 'WALK' } });
  assert.equal(r.headers.get('x-hub-cost'), '5000');
});

test('proxy: text-to-speech is charged per character; unsupported voices are refused', async () => {
  var t = await setup();
  var u = await t.user('u', 'maps');
  t.fetch.on('https://texttospeech.googleapis.com/v1/text:synthesize', () => jsonResponse({ audioContent: 'AAAA' }));
  var h = { authorization: 'Bearer ' + u.token, 'content-type': 'application/json' };
  var r = await t.call('POST', '/p/tts/v1/text:synthesize', { headers: h, body: { input: { text: 'Turn left' }, voice: { languageCode: 'en-US', ssmlGender: 'FEMALE' }, audioConfig: { audioEncoding: 'LINEAR16' } } });
  assert.equal(r.headers.get('x-hub-cost'), String(9 * 30));
  assert.equal(upstreamCalls(t).at(-1).headers.get('x-goog-api-key'), 'SERVER-TTS-KEY');
  r = await t.call('POST', '/p/tts/v1/text:synthesize', { headers: h, body: { input: { text: 'Hi' }, voice: { languageCode: 'en-US', modelName: 'gemini-2.5-flash-tts' } } });
  assert.equal(r.status, 400);
});

test('proxy: TTS falls back to the Maps key when no TTS key is set', async () => {
  var t = await setup({ TTS_API_KEY: '' });
  var u = await t.user('u', 'maps');
  t.fetch.on('https://texttospeech.googleapis.com/v1/text:synthesize', () => jsonResponse({ audioContent: 'AAAA' }));
  await t.call('POST', '/p/tts/v1/text:synthesize', { headers: { authorization: 'Bearer ' + u.token }, body: { input: { text: 'x' } } });
  assert.equal(upstreamCalls(t).at(-1).headers.get('x-goog-api-key'), 'SERVER-MAPS-KEY');
});

test('proxy: out of credit -> 402 in Google\'s error shape, nothing sent upstream', async () => {
  var t = await setup();
  var u = await t.user();
  await t.setBalance(u.accountId, 0);
  var r = await t.call('POST', '/p/gemini/v1beta/models/gemini-3.8-flash:generateContent', { headers: { authorization: 'Bearer ' + u.token }, body: { contents: [] } });
  assert.equal(r.status, 402);
  var j = await r.json();
  assert.equal(j.error.code, 402);
  assert.equal(j.error.status, 'CREDITS');
  assert.match(j.error.message, /add credit at https:\/\/hub\.example\/account/i);
  assert.equal(r.headers.get('x-hub-balance'), '0');
  assert.equal(upstreamCalls(t).length, 0);
  // The free models list still works.
  t.fetch.on(GEM + '/v1beta/models', () => jsonResponse({ models: [] }));
  assert.equal((await t.call('GET', '/p/gemini/v1beta/models', { headers: { authorization: 'Bearer ' + u.token } })).status, 200);
});

test('proxy: the daily spending guard stops an account for the rest of the UTC day', async () => {
  var t = await setup({ DAILY_LIMIT_USD: '0.003' });
  var u = await t.user();
  t.fetch.on(GEM + '/v1beta/models/gemini-3.8-flash:generateContent', () => jsonResponse({ usageMetadata: usage }));
  var go = () => t.call('POST', '/p/gemini/v1beta/models/gemini-3.8-flash:generateContent', { headers: { authorization: 'Bearer ' + u.token }, body: {} });
  assert.equal((await go()).status, 200);   // 1875 spent
  assert.equal((await go()).status, 200);   // 3750 spent: over the limit now
  var r = await go();
  assert.equal(r.status, 429);
  assert.equal((await r.json()).error.status, 'DAILY_LIMIT');
  assert.equal(upstreamCalls(t).length, 2);
  clock.now = () => T0 + 86400000;
  assert.equal((await go()).status, 200);
});

test('proxy: per-device rate limit', async () => {
  var t = await setup({ DEVICE_RATE_PER_MIN: '3' });
  var u = await t.user();
  t.fetch.on(GEM + '/v1beta/models', () => jsonResponse({ models: [] }));
  var go = () => t.call('GET', '/p/gemini/v1beta/models', { headers: { authorization: 'Bearer ' + u.token } });
  for (var i = 0; i < 3; i++) assert.equal((await go()).status, 200);
  var r = await go();
  assert.equal(r.status, 429);
  assert.equal((await r.json()).error.status, 'RESOURCE_EXHAUSTED');
  clock.now = () => T0 + 61000;
  assert.equal((await go()).status, 200);
});

test('proxy: upstream errors pass through and are not charged', async () => {
  var t = await setup();
  var u = await t.user();
  var err = JSON.stringify({ error: { code: 503, status: 'UNAVAILABLE', message: 'overloaded' } });
  t.fetch.on(GEM + '/v1beta/models/gemini-3.8-flash:generateContent', () => new Response(err, { status: 503, headers: { 'content-type': 'application/json' } }));
  var r = await t.call('POST', '/p/gemini/v1beta/models/gemini-3.8-flash:generateContent', { headers: { authorization: 'Bearer ' + u.token }, body: {} });
  assert.equal(r.status, 503);
  assert.equal(await r.text(), err);
  assert.equal(r.headers.get('x-hub-cost'), '0');
  assert.equal((await t.account(u.accountId)).balance_micros, 10e6);
});

test('proxy: only priced models; the models list is cut to them', async () => {
  var t = await setup();
  var u = await t.user();
  var r = await t.call('POST', '/p/gemini/v1beta/models/gemini-3.1-pro-preview:generateContent', { headers: { authorization: 'Bearer ' + u.token }, body: {} });
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error.status, 'INVALID_ARGUMENT');
  t.fetch.on(GEM + '/v1beta/models', () => jsonResponse({ models: [{ name: 'models/gemini-3.8-flash' }, { name: 'models/gemini-3.1-pro-preview' }, { name: 'models/gemini-3.1-flash-lite' }] }));
  var list = await (await t.call('GET', '/p/gemini/v1beta/models?pageSize=100', { headers: { authorization: 'Bearer ' + u.token } })).json();
  assert.deepEqual(list.models.map((m) => m.name), ['models/gemini-3.8-flash', 'models/gemini-3.1-flash-lite']);
  assert.equal(new URL(upstreamCalls(t).at(-1).url).searchParams.get('pageSize'), '100');
});

test('proxy: interactions must be single and unstored; cost from usage', async () => {
  var t = await setup();
  var u = await t.user('u', 'billy');
  t.fetch.on(GEM + '/v1beta/interactions', () => jsonResponse({ id: 'i1', outputs: [], usage: { total_input_tokens: 2000, total_output_tokens: 100, total_thought_tokens: 0, grounding_tool_count: [{ type: 'google_search', count: 2 }] } }));
  var h = { authorization: 'Bearer ' + u.token };
  for (var body of [{ model: 'gemini-3.1-flash-lite', input: 'x' }, { model: 'gemini-3.1-flash-lite', input: 'x', store: true },
                    { model: 'gemini-3.1-flash-lite', input: 'x', store: false, previous_interaction_id: 'abc' },
                    { agent: 'deep-research', input: 'x', store: false }, { model: 'gemini-3.1-pro-preview', input: 'x', store: false }]) {
    var bad = await t.call('POST', '/p/gemini/v1beta/interactions', { headers: h, body: body });
    assert.equal(bad.status, 400, JSON.stringify(body));
  }
  assert.equal(upstreamCalls(t).length, 0);
  var r = await t.call('POST', '/p/gemini/v1beta/interactions', { headers: h, body: { model: 'gemini-3.1-flash-lite', input: 'x', store: false } });
  assert.equal(r.status, 200);
  // 2000 * 0.25 + 100 * 1.50 + grounding 14000 = 14650
  assert.equal(r.headers.get('x-hub-cost'), '14650');
  assert.equal(t.db.raw.prepare('SELECT app, sku FROM ledger').get().sku, 'gemini:gemini-3.1-flash-lite+search');
});

test('proxy: streaming passes the stream through unchanged and charges from the final usageMetadata (SSE)', async () => {
  var t = await setup();
  var u = await t.user();
  var chunks = [
    'data: {"candidates":[{"content":{"parts":[{"text":"Hel"}]}}],"usageMetadata":{"promptTokenCount":1000}}\r\n\r\n',
    'data: {"candidates":[{"content":{"parts":[{"text":"lo {not json} \\"q\\""}]}}]',
    ',"usageMetadata":{"promptTokenCount":1000,"candidatesTokenCount":5}}\r\n\r\n',
    'data: {"candidates":[{"content":{"parts":[{"text":"!"}]},"finishReason":"STOP","groundingMetadata":{"webSearchQueries":["paris weather"]}}],' +
    '"usageMetadata":{"promptTokenCount":1000,"candidatesTokenCount":200,"thoughtsTokenCount":100,"totalTokenCount":1300}}\r\n\r\n'
  ];
  t.fetch.on(GEM + '/v1beta/models/gemini-3.8-flash:streamGenerateContent', () => {
    var enc = new TextEncoder();
    return new Response(new ReadableStream({ start(c) { chunks.forEach((x) => c.enqueue(enc.encode(x))); c.close(); } }), { headers: { 'content-type': 'text/event-stream' } });
  });
  var r = await t.call('POST', '/p/gemini/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse', { headers: { authorization: 'Bearer ' + u.token }, body: {} });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-hub-cost'), 'pending');
  assert.equal(r.headers.get('content-type'), 'text/event-stream');
  assert.equal(await r.text(), chunks.join(''));
  await t.settle();
  var led = t.db.raw.prepare('SELECT micros, sku FROM ledger').get();
  assert.equal(led.micros, -(COST + 14000));
  assert.equal(led.sku, 'gemini:gemini-3.8-flash+search');
  assert.equal((await t.account(u.accountId)).balance_micros, 10e6 - COST - 14000);
});

test('proxy: streaming as a JSON array (no alt=sse) is metered too', async () => {
  var t = await setup();
  var u = await t.user();
  var text = '[{\n  "candidates": [{"content": {"parts": [{"text": "a}b"}]}}]\n}\n,\r\n{\n  "candidates": [],\n  "usageMetadata": ' + JSON.stringify(usage) + '\n}\n]';
  t.fetch.on(GEM + '/v1beta/models/gemini-3.8-flash:streamGenerateContent', () => {
    var enc = new TextEncoder();
    return new Response(new ReadableStream({ start(c) { for (var i = 0; i < text.length; i += 7) c.enqueue(enc.encode(text.slice(i, i + 7))); c.close(); } }));
  });
  var r = await t.call('POST', '/p/gemini/v1beta/models/gemini-3.8-flash:streamGenerateContent', { headers: { authorization: 'Bearer ' + u.token }, body: {} });
  assert.equal(await r.text(), text);
  await t.settle();
  assert.equal((await t.account(u.accountId)).balance_micros, 10e6 - COST);
});

test('proxy: CORS preflight and headers for in-browser callers', async () => {
  var t = await setup();
  var r = await t.call('OPTIONS', '/p/gemini/v1beta/models');
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  assert.match(r.headers.get('access-control-allow-headers'), /authorization/);
});

test('proxy: no server key configured -> 503, nothing sent', async () => {
  var t = await setup({ GEMINI_API_KEY: '' });
  var u = await t.user();
  var r = await t.call('POST', '/p/gemini/v1beta/models/gemini-3.8-flash:generateContent', { headers: { authorization: 'Bearer ' + u.token }, body: {} });
  assert.equal(r.status, 503);
  assert.equal(upstreamCalls(t).length, 0);
});
