import test from 'node:test';
import assert from 'node:assert/strict';
import * as cost from '../src/cost.js';
import * as prices from '../src/prices.js';

var DEC = Date.parse('2026-12-31T23:59:00Z'), JAN = Date.parse('2027-01-01T00:00:00Z');
var toks = (o) => Object.assign({ prompt: 0, cached: 0, toolUse: 0, audio: 0, output: 0, thoughts: 0 }, o);

test('gemini: tokens x published price, rounded up to a micro-dollar', () => {
  // 3.1 Flash-Lite: $0.25 in, $1.50 out per 1M
  assert.equal(cost.geminiCost('gemini-3.1-flash-lite', toks({ prompt: 1000, output: 100 }), false, DEC).micros, 250 + 150);
  assert.equal(cost.geminiCost('gemini-3.1-flash-lite', toks({ prompt: 1, output: 0 }), false, DEC).micros, 1);   // 0.25 -> 1
  // thinking tokens bill as output
  assert.equal(cost.geminiCost('gemini-3.1-flash-lite', toks({ prompt: 0, output: 100, thoughts: 900 }), false, DEC).micros, 1500);
  // cached tokens at the cache price, the rest at the input price
  assert.equal(cost.geminiCost('gemini-3.1-flash-lite', toks({ prompt: 10000, cached: 8000 }), false, DEC).micros, 2000 * 0.25 + 8000 * 0.025);
  // audio input at the audio price
  assert.equal(cost.geminiCost('gemini-3.1-flash-lite', toks({ prompt: 1000, audio: 400 }), false, DEC).micros, 600 * 0.25 + 400 * 0.5);
  // tool-use prompt tokens at the input price
  assert.equal(cost.geminiCost('gemini-3.1-flash-lite', toks({ prompt: 100, toolUse: 100 }), false, DEC).micros, 50);
});

test('gemini: dated price change on 2027-01-01 and grounding per request', () => {
  var t = toks({ prompt: 1000, output: 1000 });
  assert.equal(cost.geminiCost('models/gemini-3.8-flash', t, false, DEC).micros, 750 + 3750);
  assert.equal(cost.geminiCost('gemini-3.8-flash', t, false, JAN).micros, 1500 + 7500);
  assert.equal(cost.geminiCost('gemini-3.8-flash', t, true, DEC).micros, 750 + 3750 + 14000);
  assert.equal(cost.geminiCost('gemini-2.5-flash-lite', toks({}), true, DEC).micros, 35000);
  assert.equal(cost.geminiCost('gemini-2.5-flash-lite', toks({}), true, DEC).sku, 'gemini:gemini-2.5-flash-lite+search');
});

test('gemini: usageMetadata and interaction usage read the same way', () => {
  var a = cost.fromUsageMetadata({ promptTokenCount: 120, cachedContentTokenCount: 20, candidatesTokenCount: 30, thoughtsTokenCount: 5, toolUsePromptTokenCount: 7,
    promptTokensDetails: [{ modality: 'TEXT', tokenCount: 100 }, { modality: 'AUDIO', tokenCount: 20 }] });
  assert.deepEqual(a, { prompt: 120, cached: 20, toolUse: 7, audio: 20, output: 30, thoughts: 5 });
  var b = cost.fromInteractionUsage({ total_input_tokens: 120, total_cached_tokens: 20, total_output_tokens: 30, total_thought_tokens: 5, total_tool_use_tokens: 7,
    input_tokens_by_modality: [{ modality: 'audio', tokens: 20 }] });
  assert.deepEqual(b, a);
  assert.deepEqual(cost.fromUsageMetadata(null), toks({}));
  assert.equal(cost.chunkGrounded({ candidates: [{ groundingMetadata: { webSearchQueries: ['x'] } }] }), true);
  assert.equal(cost.chunkGrounded({ candidates: [{ groundingMetadata: {} }] }), false);
  assert.equal(cost.interactionGrounded({ usage: { grounding_tool_count: [{ type: 'google_search', count: 1 }] } }), true);
  assert.equal(cost.interactionGrounded({ usage: { grounding_tool_count: [{ type: 'google_search', count: 0 }] } }), false);
});

test('gemini: only priced models are offered', () => {
  assert.ok(cost.geminiOffered('gemini-3.8-flash'));
  assert.ok(cost.geminiOffered('models/gemini-3.1-flash-lite'));
  assert.ok(!cost.geminiOffered('gemini-3.1-pro-preview'));
  assert.ok(!cost.geminiOffered('__proto__'));
  assert.ok(!cost.geminiOffered(undefined));
});

test('places: the highest SKU any field in the mask can trigger', () => {
  // AdaptiveInfo's place lookup (rating -> Enterprise)
  assert.equal(cost.placesSku('text', 'places.displayName,places.rating,places.userRatingCount,places.location,places.photos,places.googleMapsUri'), 'places.text.enterprise');
  // Pebble Maps place info (reviews, editorialSummary -> Atmosphere)
  assert.equal(cost.placesSku('details', 'id,displayName,formattedAddress,shortFormattedAddress,location,primaryType,primaryTypeDisplayName,rating,userRatingCount,priceLevel,currentOpeningHours,regularOpeningHours,nationalPhoneNumber,websiteUri,editorialSummary,reviews,photos,businessStatus'), 'places.details.atmosphere');
  // Pebble Maps search results
  assert.equal(cost.placesSku('nearby', 'places.id,places.displayName,places.formattedAddress,places.shortFormattedAddress,places.location,places.primaryTypeDisplayName'), 'places.nearby.pro');
  assert.equal(cost.placesSku('nearby', 'places.id,places.currentOpeningHours.openNow'), 'places.nearby.enterprise');
  assert.equal(cost.placesSku('text', 'places.id,nextPageToken'), 'places.text.ids');
  assert.equal(cost.placesSku('text', 'places.formattedAddress'), 'places.text.pro');
  assert.equal(cost.placesSku('details', 'id,photos'), 'places.details.ids');
  assert.equal(cost.placesSku('details', 'location'), 'places.details.essentials');
  assert.equal(cost.placesSku('details', 'displayName'), 'places.details.pro');
  assert.equal(cost.placesSku('nearby', 'places.id'), 'places.nearby.pro');
  // wildcards, unknown fields and no mask: the top tier
  assert.equal(cost.placesSku('text', '*'), 'places.text.atmosphere');
  assert.equal(cost.placesSku('text', 'places.*'), 'places.text.atmosphere');
  assert.equal(cost.placesSku('details', 'id,someNewField'), 'places.details.atmosphere');
  assert.equal(cost.placesSku('details', ''), 'places.details.atmosphere');
  assert.equal(cost.mapsCost('places.text.ids').micros, 0);
  assert.equal(cost.mapsCost('places.details.atmosphere').micros, 25000);
});

test('routes: Enterprise for traffic on polylines or tolls (mask or options), Pro for traffic-aware and modifiers', () => {
  var faceMask = 'routes.duration,routes.staticDuration,routes.distanceMeters,routes.polyline.encodedPolyline,routes.travelAdvisory.speedReadingIntervals,routes.description,routes.legs.steps.navigationInstruction';
  assert.equal(cost.routesSku(faceMask, { travelMode: 'DRIVE', routingPreference: 'TRAFFIC_AWARE_OPTIMAL', extraComputations: ['TRAFFIC_ON_POLYLINE'] }), 'routes.enterprise');
  assert.equal(cost.routesSku('routes.duration', { extraComputations: ['TOLLS'] }), 'routes.enterprise');
  assert.equal(cost.routesSku('routes.duration,routes.travelAdvisory.tollInfo', {}), 'routes.enterprise');
  assert.equal(cost.routesSku('routes.travelAdvisory', {}), 'routes.enterprise');
  assert.equal(cost.routesSku('*', {}), 'routes.enterprise');
  assert.equal(cost.routesSku('routes', {}), 'routes.enterprise');
  assert.equal(cost.routesSku('routes.duration', { travelMode: 'TWO_WHEELER' }), 'routes.enterprise');
  assert.equal(cost.routesSku('routes.duration,routes.distanceMeters', { travelMode: 'DRIVE', routingPreference: 'TRAFFIC_AWARE' }), 'routes.pro');
  assert.equal(cost.routesSku('routes.duration', { intermediates: new Array(11).fill({}) }), 'routes.pro');
  assert.equal(cost.routesSku('routes.duration', { origin: { location: { latLng: {}, heading: 90 } } }), 'routes.pro');
  assert.equal(cost.routesSku('routes.duration', { optimizeWaypointOrder: true }), 'routes.pro');
  assert.equal(cost.routesSku('routes.duration,routes.legs.steps.navigationInstruction', { travelMode: 'WALK' }), 'routes.essentials');
  assert.equal(cost.mapsCost('routes.enterprise').micros, 15000);
});

test('tts: characters at the voice type price; SSML marks are free; unnamed voices at the Chirp 3: HD price', () => {
  assert.deepEqual(cost.ttsCost({ input: { text: 'Turn left' }, voice: { name: 'en-US-Standard-A' } }), { micros: 36, sku: 'tts.standard', units: 9 });
  assert.equal(cost.ttsCost({ input: { text: 'Turn left' }, voice: { name: 'en-US-Wavenet-A' } }).micros, 36);
  assert.equal(cost.ttsCost({ input: { text: 'Turn left' }, voice: { name: 'en-US-Neural2-C' } }).micros, 144);
  assert.equal(cost.ttsCost({ input: { text: 'Turn left' }, voice: { name: 'en-US-Chirp3-HD-Aoede' } }).micros, 270);
  assert.equal(cost.ttsCost({ input: { text: 'Turn left' }, voice: { name: 'en-US-Studio-O' } }).micros, 1440);
  assert.equal(cost.ttsCost({ input: { text: 'Turn left' }, voice: { languageCode: 'en-US' } }).sku, 'tts.chirp3hd');
  assert.equal(cost.ttsCost({ input: { text: 'é日本' }, voice: { name: 'x-Standard-A' } }).units, 3);
  assert.equal(cost.ttsCost({ input: { ssml: '<speak>Hi<mark name="a"/></speak>' }, voice: { name: 'x-Standard-A' } }).units, '<speak>Hi</speak>'.length);
  assert.ok(cost.ttsCost({ input: { text: 'x' }, voice: { modelName: 'gemini-2.5-flash-tts' } }).error);
  assert.ok(cost.ttsCost({ input: {} }).error);
});

test('object scanner finds whole JSON objects across chunk splits, ignoring braces in strings', () => {
  var feed = cost.objectScanner();
  var all = [];
  var text = 'data: {"a":"}{","b":{"c":1}}\n\ndata: {"d":"\\"}"}\n\n[{"e":2},{"f":[{"g":3}]}]';
  for (var i = 0; i < text.length; i += 3) all = all.concat(feed(text.slice(i, i + 3)));
  assert.deepEqual(all, [{ a: '}{', b: { c: 1 } }, { d: '"}' }, { e: 2 }, { f: [{ g: 3 }] }]);
});

test('prices: every entry has a number and every group a source URL and date', () => {
  Object.values(prices.GEMINI).forEach((m) => m.periods.forEach((p) => { assert.ok(p.input > 0 && p.output > 0 && p.cache > 0); }));
  Object.values(prices.MAPS).forEach((p) => assert.ok(p.perThousand >= 0));
  Object.values(prices.TTS).forEach((p) => assert.ok(p.perMillion > 0));
  Object.values(prices.SOURCES).forEach((s) => { assert.match(s.url, /^https:\/\/(ai\.google\.dev|developers\.google\.com|cloud\.google\.com)\//); assert.match(s.read, /^\d{4}-\d{2}-\d{2}$/); });
});
