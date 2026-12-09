// Geodesy helpers and a promise wrapper around navigator.geolocation.

var R = 6371000;
function rad(d) { return d * Math.PI / 180; }

function distance(a, b) {
  if (!a || !b) return Infinity;
  var dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
          Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function bearing(a, b) {
  var y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  var x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) -
          Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

function getPosition(highAccuracy) {
  return new Promise(function (resolve, reject) {
    if (typeof navigator === 'undefined' || !navigator.geolocation) { reject(new Error('no geolocation')); return; }
    navigator.geolocation.getCurrentPosition(function (p) {
      resolve({
        lat: p.coords.latitude,
        lon: p.coords.longitude,
        acc: p.coords.accuracy,
        speed: (p.coords.speed != null && p.coords.speed >= 0) ? p.coords.speed : null,
        heading: (p.coords.heading != null && !isNaN(p.coords.heading)) ? p.coords.heading : null,
        alt: p.coords.altitude != null ? p.coords.altitude : null,
        t: Date.now()
      });
    }, function (e) { reject(new Error('location: ' + (e && e.message))); }, {
      enableHighAccuracy: !!highAccuracy, timeout: 15000, maximumAge: highAccuracy ? 0 : 60000
    });
  });
}

module.exports = { distance: distance, bearing: bearing, getPosition: getPosition };
