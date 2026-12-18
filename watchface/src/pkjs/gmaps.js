// Google Maps Platform calls (Routes, Places, Geocoding, Static maps): your own key, or Watch Hub.
//
// The "Google services" setting (apiSource) picks:
//   auto - your own Maps key if you have one, else Watch Hub when Billy Companion linked it
//   hub  - Watch Hub (your own key only while Watch Hub isn't linked)
//   own  - only your own key, never Watch Hub
// access() is what callers pass around where they used to pass the key: null (no Google Maps), a
// plain key string, or {hub: true, url, token}. Never log or store it: it holds the key or token.
var net = require('./net');
var store = require('./store');
var agent = require('./agent');

var HOSTS = {
  routes: 'https://routes.googleapis.com/',
  places: 'https://places.googleapis.com/',
  maps: 'https://maps.googleapis.com/'
};

function source() {
  var v = store.get().apiSource;
  return v === 'hub' || v === 'own' ? v : 'auto';
}

function access() {
  var key = store.get().mapsKey || '', src = source(), h = src === 'own' ? null : agent.hubLink();
  if (src === 'hub' && h) return { hub: true, url: h.url, token: h.token };
  if (key) return key;
  return h ? { hub: true, url: h.url, token: h.token } : null;
}

function viaHub(acc) { return !!(acc && acc.hub); }

// Static maps, Geocoding and photo media take the key in the address; Routes and Places in a header.
function keyInQuery(service, path) { return service === 'maps' || /\/media(\?|$)/.test(path); }

// path: Google's own path and query, without a key, e.g. 'maps/api/geocode/json?address=x'.
function url(acc, service, path) {
  if (viaHub(acc)) return acc.url.replace(/\/+$/, '') + '/p/' + service + '/' + path;
  var u = HOSTS[service] + path;
  return keyInQuery(service, path) ? u + (path.indexOf('?') < 0 ? '?' : '&') + 'key=' + encodeURIComponent(acc) : u;
}

function headers(acc, service, path, extra) {
  var h = {};
  Object.keys(extra || {}).forEach(function (k) { h[k] = extra[k]; });
  if (viaHub(acc)) h.Authorization = 'Bearer ' + acc.token;
  else if (!keyInQuery(service, path)) h['X-Goog-Api-Key'] = acc;
  return h;
}

// net.request with the right address and credentials. opts as net.request (headers, body, binary...).
function request(acc, service, method, path, opts) {
  if (!acc) return Promise.reject(new Error('no Maps key'));
  var o = {};
  Object.keys(opts || {}).forEach(function (k) { o[k] = opts[k]; });
  o.headers = headers(acc, service, path, opts && opts.headers);
  return net.request(method, url(acc, service, path), o);
}

// For settings and diagnostics: where Google Maps calls go (no key or token).
function status() {
  var acc = access();
  return { source: source(), using: !acc ? 'none' : viaHub(acc) ? 'hub' : 'own', hubLinked: !!agent.hubLink(), ownKey: !!store.get().mapsKey };
}

module.exports = { access: access, source: source, viaHub: viaHub, url: url, headers: headers, request: request, status: status };
