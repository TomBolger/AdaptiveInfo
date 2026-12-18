// Google services setting (apiSource): Google Maps and Gemini through Watch Hub, or your own keys.
global.localStorage = { _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
const test = require('node:test');
const assert = require('node:assert');

// Every request: method, address, headers, body. Answers with what `reply` says.
const sent = [];
let reply = () => ({ status: 200, text: '{}' });
global.XMLHttpRequest = function () {
  const h = {};
  let method = '', url = '';
  this.open = (m, u) => { method = m; url = u; };
  this.setRequestHeader = (k, v) => { h[k] = v; };
  this.send = (body) => {
    sent.push({ method, url, headers: h, body: body == null ? '' : String(body) });
    const r = reply(url);
    setImmediate(() => {
      this.status = r.status; this.responseText = r.text; this.response = r.bytes ? r.bytes.buffer : null;
      this.getAllResponseHeaders = () => '';
      this.onload && this.onload();
    });
  };
};

const store = require('../src/pkjs/store');
const agent = require('../src/pkjs/agent');
const gmaps = require('../src/pkjs/gmaps');
const directions = require('../src/pkjs/directions');
const gplaces = require('../src/pkjs/gplaces');
const places = require('../src/pkjs/places');
const navmap = require('../src/pkjs/navmap');
const staticmap = require('../src/pkjs/staticmap');

const HUB = 'https://hub.example';
const TOKEN = 'hd_tok123';
function setup(o) {
  localStorage._d = {};
  store.set({ apiSource: o.src || 'auto', mapsKey: o.key || '', geminiKey: o.gemini || '', agentProvider: o.want || 'auto' });
  agent.setHub(o.hub ? { url: HUB, token: TOKEN } : null);
  sent.length = 0;
}

test('access: auto prefers your key, hub prefers Watch Hub, own never uses it', () => {
  setup({ src: 'auto', key: 'MKEY', hub: true });
  assert.equal(gmaps.access(), 'MKEY');
  setup({ src: 'auto', hub: true });
  assert.deepEqual(gmaps.access(), { hub: true, url: HUB, token: TOKEN });
  setup({ src: 'hub', key: 'MKEY', hub: true });
  assert.equal(gmaps.access().hub, true);
  setup({ src: 'hub', key: 'MKEY' });                 // not linked: your key keeps maps working
  assert.equal(gmaps.access(), 'MKEY');
  setup({ src: 'own', hub: true });
  assert.equal(gmaps.access(), null);
  setup({});
  assert.equal(gmaps.access(), null);
  setup({ src: 'nonsense', hub: true });
  assert.equal(gmaps.source(), 'auto');
  assert.deepEqual(gmaps.status(), { source: 'auto', using: 'hub', hubLinked: true, ownKey: false });
});

test('the AI follows the same setting', () => {
  setup({ src: 'auto', gemini: 'GKEY', hub: true });
  assert.equal(agent.provider(), 'gemini');
  setup({ src: 'hub', gemini: 'GKEY', hub: true });
  assert.equal(agent.provider(), 'hub');
  setup({ src: 'hub', gemini: 'GKEY', hub: true, want: 'gemini' });
  assert.equal(agent.provider(), 'hub');
  setup({ src: 'hub', gemini: 'GKEY' });              // not linked: your key
  assert.equal(agent.provider(), 'gemini');
  setup({ src: 'own', hub: true });
  assert.equal(agent.provider(), null);
  setup({ src: 'own', hub: true, want: 'hub' });
  assert.equal(agent.provider(), null);
  setup({ src: 'auto', hub: true });
  assert.equal(agent.provider(), 'hub');
  localStorage._d = {}; store.set({ apiSource: 'hub', claudeKey: 'CK', agentProvider: 'claude', geminiKey: '' }); agent.setHub({ url: HUB, token: TOKEN });
  assert.equal(agent.provider(), 'claude');           // a Claude you picked by name still answers
});

test('own key: same addresses and key placement as before', () => {
  assert.equal(gmaps.url('K', 'maps', 'maps/api/geocode/json?address=x'), 'https://maps.googleapis.com/maps/api/geocode/json?address=x&key=K');
  assert.equal(gmaps.url('K', 'routes', 'directions/v2:computeRoutes'), 'https://routes.googleapis.com/directions/v2:computeRoutes');
  assert.deepEqual(gmaps.headers('K', 'routes', 'directions/v2:computeRoutes', { a: 1 }), { a: 1, 'X-Goog-Api-Key': 'K' });
  assert.deepEqual(gmaps.headers('K', 'maps', 'maps/api/staticmap'), {});
  assert.match(gmaps.url('K', 'places', 'v1/places/p1/photos/f1/media?maxWidthPx=2'), /media\?maxWidthPx=2&key=K$/);
});

test('Watch Hub: /p/<service>/ addresses, the token in a header, never a key', () => {
  const acc = { hub: true, url: HUB + '/', token: TOKEN };
  assert.equal(gmaps.url(acc, 'maps', 'maps/api/staticmap?zoom=3'), HUB + '/p/maps/maps/api/staticmap?zoom=3');
  assert.deepEqual(gmaps.headers(acc, 'places', 'v1/places:searchText', { 'X-Goog-FieldMask': 'f' }), { 'X-Goog-FieldMask': 'f', Authorization: 'Bearer ' + TOKEN });
});

test('directions, places, geocode and map pictures go through Watch Hub when it is chosen', async () => {
  setup({ src: 'hub', key: 'MKEY', hub: true });
  const acc = gmaps.access();
  reply = (url) => {
    if (/computeRoutes/.test(url)) return { status: 200, text: JSON.stringify({ routes: [{ duration: '600s', staticDuration: '500s', distanceMeters: 5000, polyline: { encodedPolyline: '_p~iF~ps|U_ulLnnqC' }, legs: [] }] }) };
    if (/searchText/.test(url)) return { status: 200, text: JSON.stringify({ places: [{ displayName: { text: 'Cafe' }, location: { latitude: 1, longitude: 2 } }] }) };
    if (/geocode/.test(url)) return { status: 200, text: JSON.stringify({ results: [{ geometry: { location: { lat: 3, lng: 4 } } }] }) };
    return { status: 500, text: '' };
  };
  await directions.drive({ lat: 38.5, lon: -120.2 }, { lat: 40.7, lon: -120.95 }, 0, acc);
  await gplaces.find('Cafe near me');
  await places.geocode('Somewhere odd');
  const t = staticmap.tripUrl({ area: { x: 0, y: 0, w: 100, h: 60, W: 260, H: 260 }, style: 'light', key: acc, pts: [{ lat: 1, lon: 1 }, { lat: 1.1, lon: 1.1 }] });
  const tile = navmap.tileUrl({ zoom: 15, style: 'light', mapsKey: acc, route: [], slow: [] }, [1000, 1000]);
  assert.deepEqual(sent.map((r) => r.url.split('?')[0]), [
    HUB + '/p/routes/directions/v2:computeRoutes', HUB + '/p/places/v1/places:searchText', HUB + '/p/maps/maps/api/geocode/json']);
  assert.ok(t.url.indexOf(HUB + '/p/maps/maps/api/staticmap?') === 0 && tile.indexOf(HUB + '/p/maps/maps/api/staticmap?') === 0);
  sent.forEach((r) => {
    assert.equal(r.headers.Authorization, 'Bearer ' + TOKEN);
    assert.ok(!/MKEY/.test(r.url + JSON.stringify(r.headers) + r.body), 'your key never goes to Watch Hub');
  });
  assert.ok(!/key=|MKEY/.test(t.url + tile));
  assert.equal(sent[0].headers['X-Goog-FieldMask'].indexOf('routes.duration'), 0);
  assert.equal(JSON.parse(sent[0].body).travelMode, 'DRIVE');
});
