// Suggested running loops from GraphHopper's round-trip routing (your own free key).
var net = require('./net');

function loop(pos, km, key, seed) {
  if (!key) return Promise.reject(new Error('no GraphHopper key'));
  var url = 'https://graphhopper.com/api/1/route?point=' + pos.lat.toFixed(5) + ',' + pos.lon.toFixed(5) +
    '&profile=foot&algorithm=round_trip&round_trip.distance=' + Math.round(km * 1000) +
    '&round_trip.seed=' + (seed || 0) + '&points_encoded=false&instructions=false&key=' + encodeURIComponent(key);
  return net.getJson(url, { timeoutMs: 20000 }).then(function (d) {
    var path = d.paths && d.paths[0];
    if (!path) throw new Error('no route');
    return {
      distance: path.distance,
      pts: path.points.coordinates.map(function (c) { return { lat: c[1], lon: c[0] }; })
    };
  });
}

module.exports = { loop: loop };
