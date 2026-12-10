// Your named places ("School: 123 Oak St, Springfield"), typed once in settings, and turning a
// name or an address into coordinates. Google Geocoding with your own Maps key, else Photon (OSM).
var net = require('./net');
var store = require('./store');
var geo = require('./geo');

var CACHE = 'ai.geocode';

// "Name: address" or "Name | address", one per line.
function parse(text) {
  return String(text || '').split(/\n/).map(function (l) {
    var m = /^\s*([^:|]+?)\s*[:|]\s*(.+?)\s*$/.exec(l);
    return m ? { name: m[1], address: m[2] } : null;
  }).filter(Boolean);
}

function list() { return parse(store.get().places); }

// A planner's destination may be a saved place's name or a free address.
function resolveName(dest) {
  var d = String(dest || '').toLowerCase().trim();
  var hit = list().filter(function (p) { return p.name.toLowerCase() === d; })[0] ||
            list().filter(function (p) { return d.indexOf(p.name.toLowerCase()) >= 0 || p.name.toLowerCase().indexOf(d) >= 0; })[0];
  return hit ? { name: hit.name, address: hit.address } : { name: dest, address: dest };
}

function geocode(query, near) {
  var cache = store.getJson(CACHE, {});
  var k = query.toLowerCase();
  if (cache[k]) return Promise.resolve(cache[k]);
  var key = store.get().mapsKey;
  var p;
  if (key) {
    p = net.getJson('https://maps.googleapis.com/maps/api/geocode/json?address=' + encodeURIComponent(query) +
                    '&key=' + encodeURIComponent(key), { timeoutMs: 15000 }).then(function (d) {
      var r = d.results && d.results[0];
      if (!r) throw new Error('not found: ' + query);
      return { lat: r.geometry.location.lat, lon: r.geometry.location.lng };
    });
  } else {
    var bias = near ? '&lat=' + near.lat.toFixed(3) + '&lon=' + near.lon.toFixed(3) : '';
    p = net.getJson('https://photon.komoot.io/api/?limit=1&q=' + encodeURIComponent(query) + bias, { timeoutMs: 15000 }).then(function (d) {
      var f = d.features && d.features[0];
      if (!f) throw new Error('not found: ' + query);
      return { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] };
    });
  }
  return p.then(function (pos) {
    // A match hundreds of km away is a different town with the same street name.
    if (near && geo.distance(near, pos) > 300000) throw new Error('too far: ' + query);
    cache = store.getJson(CACHE, {});
    cache[k] = pos;
    store.setJson(CACHE, cache);
    return pos;
  });
}

module.exports = { parse: parse, list: list, resolveName: resolveName, geocode: geocode };
