// A place the agent names on a card ("Luigi's Trattoria, Springfield"), looked up in Google Maps
// with your own Maps key (Places API (New)): its rating, how many reviews, where it is, and a photo
// for the watch. The answer (not the photo) is kept for a week; the photo stays in memory.
var net = require('./net');
var store = require('./store');
var mapimage = require('./mapimage');
var photo = require('./photo');

var CACHE = 'ai.placeinfo';
var KEEP_MS = 7 * 86400000;
var FIELDS = 'places.displayName,places.rating,places.userRatingCount,places.location,places.photos,places.googleMapsUri';

function cache() { return store.getJson(CACHE, {}) || {}; }

function find(query, near) {
  var key = store.get().mapsKey, k = String(query).toLowerCase().trim(), all = cache();
  if (all[k] && Date.now() - all[k].at < KEEP_MS) return Promise.resolve(all[k]);
  if (!key) return Promise.reject(new Error('no Maps key'));
  var body = { textQuery: query, maxResultCount: 1 };
  if (near) body.locationBias = { circle: { center: { latitude: near.lat, longitude: near.lon }, radius: 30000 } };
  return net.request('POST', 'https://places.googleapis.com/v1/places:searchText', {
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': FIELDS },
    body: JSON.stringify(body), timeoutMs: 15000
  }).then(function (r) {
    var p = r.places && r.places[0];
    if (!p) throw new Error('not in Google Maps: ' + query);
    var info = {
      at: Date.now(), name: p.displayName && p.displayName.text || query,
      rating: p.rating == null ? null : p.rating, count: p.userRatingCount || 0,
      lat: p.location ? p.location.latitude : null, lon: p.location ? p.location.longitude : null,
      photo: p.photos && p.photos[0] ? p.photos[0].name : null
    };
    all = cache();
    var keys = Object.keys(all);
    if (keys.length > 60) keys.sort(function (a, b) { return all[a].at - all[b].at; }).slice(0, keys.length - 60).forEach(function (x) { delete all[x]; });
    all[k] = info;
    store.setJson(CACHE, all);
    return info;
  });
}

// Google's photo servers resize, crop and convert on request: ask for a PNG the watch's size, which
// the face can decode (mapimage.decodePNG) with no JPEG decoder.
function sized(uri, w, h) {
  var base = String(uri).replace(/=[^=\/?]*$/, '');
  return base + '=w' + w + '-h' + h + '-c-rp';
}

var pictures = {};   // photo name -> packed 4-bit picture (in memory only)

// The place's photo as a packed picture of w x h for the watch.
function picture(photoName, w, h) {
  var key = store.get().mapsKey;
  if (pictures[photoName]) return Promise.resolve(pictures[photoName]);
  if (!key) return Promise.reject(new Error('no Maps key'));
  return net.getJson('https://places.googleapis.com/v1/' + photoName + '/media?maxWidthPx=' + (w * 2) +
                     '&skipHttpRedirect=true&key=' + encodeURIComponent(key), { timeoutMs: 15000 }).then(function (r) {
    if (!r.photoUri) throw new Error('no photo');
    return net.request('GET', sized(r.photoUri, w * 2, h * 2), { binary: true, timeoutMs: 20000 });
  }).then(function (bytes) {
    var pic = photo.toWatch(mapimage.decodePNG(bytes), w, h);
    pictures[photoName] = pic;
    return pic;
  });
}

function have(photoName) { return pictures[photoName] || null; }

module.exports = { find: find, picture: picture, have: have, sized: sized, _pictures: pictures };
