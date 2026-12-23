// A place the agent names on a card ("Luigi's Trattoria, Springfield"), looked up in Google Maps
// with your own Maps key (Places API (New)): its rating, how many reviews, where it is, and a photo
// for the watch. The answer (not the photo) is kept for a week; the photo stays in memory.
var net = require('./net');
var store = require('./store');
var gmaps = require('./gmaps');
var mapimage = require('./mapimage');
var photo = require('./photo');

var CACHE = 'ai.placeinfo';
var KEEP_MS = 7 * 86400000;
var FIELDS = 'places.displayName,places.rating,places.userRatingCount,places.location,places.photos,places.googleMapsUri';

// The words of a name that tell it from others ("Trattoria Lucia, Springfield": trattoria, lucia).
var PLAIN = {};
('the a an at of and in on my our your his her their near nearby some any this that local ' +
 'home house apartment room kitchen garage garden yard living bedroom basement office work workplace desk school gym store shop ' +
 'mall downtown town city neighborhood neighbourhood outside outdoors indoors online internet web anywhere everywhere here there ' +
 'phone computer laptop tv couch sofa bed car studio workshop').split(' ').forEach(function (w) { PLAIN[w] = 1; });
function nameWords(t) {
  return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').split(/[^a-z0-9\u00c0-\uffff]+/)
    .filter(function (w) { return w.length > 1 && !PLAIN[w]; });
}
// Is this the name of one particular place? "Home", "my workshop" and "online" aren't: a search for
// them finds some business that happens to match.
function named(place) { return nameWords(String(place || '').split(',')[0]).length > 0; }
// Is what a search found the place that was asked for? Half the words of the shorter name are in the other.
function sameName(asked, found) {
  var a = nameWords(String(asked || '').split(',')[0]), b = nameWords(found);
  if (!a.length || !b.length) return false;
  var hits = a.filter(function (w) { return b.indexOf(w) >= 0; }).length;
  return hits > 0 && hits >= Math.min(a.length, b.length) / 2;
}
// Does a card say the place's name? Stars and a distance under words that don't would be about nothing you can see.
function mentions(words, place) {
  var w = nameWords(words);
  return nameWords(String(place || '').split(',')[0]).some(function (x) { return w.indexOf(x) >= 0; });
}

function cache() { return store.getJson(CACHE, {}) || {}; }

function find(query, near) {
  var key = gmaps.access(), k = String(query).toLowerCase().trim(), all = cache();
  if (!named(query)) return Promise.reject(new Error('not a place\'s name'));
  if (all[k] && Date.now() - all[k].at < KEEP_MS)
    return sameName(query, all[k].name) ? Promise.resolve(all[k]) : Promise.reject(new Error('Google Maps found something else'));
  if (!key) return Promise.reject(new Error('no Maps key'));
  var body = { textQuery: query, maxResultCount: 1 };
  if (near) body.locationBias = { circle: { center: { latitude: near.lat, longitude: near.lon }, radius: 30000 } };
  return gmaps.request(key, 'places', 'POST', 'v1/places:searchText', {
    headers: { 'Content-Type': 'application/json', 'X-Goog-FieldMask': FIELDS },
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
    store.setJson(CACHE, all);   // a wrong find too: asking again wouldn't change it
    if (!sameName(query, info.name)) throw new Error('Google Maps found something else');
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
  var key = gmaps.access();
  if (pictures[photoName]) return Promise.resolve(pictures[photoName]);
  if (!key) return Promise.reject(new Error('no Maps key'));
  return gmaps.request(key, 'places', 'GET', 'v1/' + photoName + '/media?maxWidthPx=' + (w * 2) + '&skipHttpRedirect=true',
                       { timeoutMs: 15000 }).then(function (r) {
    if (!r.photoUri) throw new Error('no photo');
    return net.request('GET', sized(r.photoUri, w * 2, h * 2), { binary: true, timeoutMs: 20000 });
  }).then(function (bytes) {
    var pic = photo.toWatch(mapimage.decodePNG(bytes), w, h);
    pictures[photoName] = pic;
    return pic;
  });
}

function have(photoName) { return pictures[photoName] || null; }

module.exports = { named: named, sameName: sameName, mentions: mentions, find: find, picture: picture, have: have, sized: sized, _pictures: pictures };
