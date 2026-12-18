// Driving directions for trip cards and turn-by-turn. Traffic comes from your own Google Maps
// Platform key (Routes API, BYO-API); without one we fall back to the public OSRM demo router (no
// traffic). Either way the result carries `raw`: the route in the Routes API's shape, with its
// steps, for nav.buildRoute (OSRM's steps are converted to that shape below).
var net = require('./net');
var gmaps = require('./gmaps');

// Google's encoded polyline format.
function decode(str) {
  var pts = [], i = 0, lat = 0, lon = 0;
  while (i < str.length) {
    var r = [0, 0];
    for (var k = 0; k < 2; k++) {
      var shift = 0, result = 0, b;
      do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20 && i <= str.length);
      r[k] = (result & 1) ? ~(result >> 1) : (result >> 1);
    }
    lat += r[0]; lon += r[1];
    pts.push({ lat: lat / 1e5, lon: lon / 1e5 });
  }
  return pts;
}

// Traffic level per stretch: 0 normal, 1 slow, 2 jam.
var SPEED = { NORMAL: 0, SLOW: 1, TRAFFIC_JAM: 2 };

function google(from, to, departMs, key) {
  var body = {
    origin: { location: { latLng: { latitude: from.lat, longitude: from.lon } } },
    destination: { location: { latLng: { latitude: to.lat, longitude: to.lon } } },
    travelMode: 'DRIVE',
    routingPreference: 'TRAFFIC_AWARE_OPTIMAL',
    extraComputations: ['TRAFFIC_ON_POLYLINE'],
    units: 'METRIC'
  };
  if (departMs && departMs > Date.now() + 60000) body.departureTime = new Date(departMs).toISOString();
  return gmaps.request(key, 'routes', 'POST', 'directions/v2:computeRoutes', {
    timeoutMs: 20000, retry: 1, body: JSON.stringify(body),
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-FieldMask': 'routes.duration,routes.staticDuration,routes.distanceMeters,routes.polyline.encodedPolyline,' +
                          'routes.travelAdvisory.speedReadingIntervals,routes.description,' +
                          'routes.legs.steps.navigationInstruction,routes.legs.steps.polyline.encodedPolyline,' +
                          'routes.legs.steps.distanceMeters,routes.legs.steps.staticDuration,' +
                          'routes.legs.steps.startLocation,routes.legs.steps.endLocation'
    }
  }).then(function (d) {
    var r = d.routes && d.routes[0];
    if (!r) throw new Error('no route');
    var pts = decode(r.polyline.encodedPolyline);
    var segs = [];
    var iv = (r.travelAdvisory && r.travelAdvisory.speedReadingIntervals) || [];
    if (iv.length) {
      iv.forEach(function (s) {
        var a = s.startPolylinePointIndex || 0, b = s.endPolylinePointIndex || pts.length - 1;
        segs.push({ level: SPEED[s.speed] || 0, pts: pts.slice(a, b + 1) });
      });
    } else {
      segs.push({ level: 0, pts: pts });
    }
    return {
      source: 'google', traffic: true, via: r.description || '',
      durationS: parseInt(r.duration, 10) || 0, typicalS: parseInt(r.staticDuration, 10) || 0,
      distM: r.distanceMeters || 0, pts: pts, segs: segs, raw: r
    };
  });
}

// OSRM step -> the Routes API's navigationInstruction (maneuver + English text).
var SIDE = { 'sharp right': 'TURN_SHARP_RIGHT', right: 'TURN_RIGHT', 'slight right': 'TURN_SLIGHT_RIGHT', straight: 'STRAIGHT',
             'slight left': 'TURN_SLIGHT_LEFT', left: 'TURN_LEFT', 'sharp left': 'TURN_SHARP_LEFT', uturn: 'UTURN_LEFT' };
var ORD = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];

function osrmInstruction(st) {
  var m = st.maneuver || {}, mod = m.modifier || 'straight', name = st.name || st.ref || '';
  var onto = name ? ' onto ' + name : '';
  var left = /left/.test(mod);
  switch (m.type) {
    case 'depart': {
      var dirs = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
      var d = dirs[Math.round(((m.bearing_after || 0) % 360) / 45) % 8];
      return { maneuver: 'DEPART', instructions: 'Head ' + d + (name ? ' on ' + name : '') };
    }
    case 'new name': return { maneuver: 'NAME_CHANGE', instructions: 'Continue' + onto };
    case 'merge': return { maneuver: 'MERGE', instructions: 'Merge' + onto };
    case 'on ramp': return { maneuver: left ? 'RAMP_LEFT' : 'RAMP_RIGHT', instructions: 'Take the ramp' + onto };
    case 'off ramp': return { maneuver: left ? 'RAMP_LEFT' : 'RAMP_RIGHT',
                              instructions: 'Take the exit' + (st.destinations ? ' toward ' + st.destinations : onto) };
    case 'fork': return { maneuver: left ? 'FORK_LEFT' : 'FORK_RIGHT', instructions: 'Keep ' + (left ? 'left' : 'right') + ' at the fork' + onto };
    case 'roundabout': case 'rotary': case 'roundabout turn':
      return { maneuver: 'ROUNDABOUT_RIGHT',
               instructions: 'At the roundabout, take the ' + (ORD[m.exit] || '') + ' exit' + onto };
    case 'continue':
      if (mod === 'straight') return { maneuver: 'STRAIGHT', instructions: 'Continue straight' + onto };
      // fall through: a bend that needs a turn
    default: {
      var man = SIDE[mod] || 'STRAIGHT';
      if (man === 'STRAIGHT') return { maneuver: 'STRAIGHT', instructions: 'Continue straight' + onto };
      if (man === 'UTURN_LEFT') return { maneuver: man, instructions: 'Make a U-turn' + onto };
      return { maneuver: man, instructions: 'Turn ' + mod + onto };
    }
  }
}

function osrmRaw(r) {
  var steps = [];
  (r.legs || []).forEach(function (leg) {
    (leg.steps || []).forEach(function (st) {
      if (st.maneuver && st.maneuver.type === 'arrive') return;
      steps.push({ navigationInstruction: osrmInstruction(st), polyline: { encodedPolyline: st.geometry },
                   distanceMeters: Math.round(st.distance), staticDuration: Math.round(st.duration) + 's' });
    });
  });
  return { legs: [{ steps: steps }], duration: Math.round(r.duration) + 's', staticDuration: Math.round(r.duration) + 's',
           distanceMeters: Math.round(r.distance), polyline: { encodedPolyline: r.geometry }, source: 'osrm' };
}

function osrm(from, to) {
  var url = 'https://router.project-osrm.org/route/v1/driving/' + from.lon.toFixed(5) + ',' + from.lat.toFixed(5) + ';' +
            to.lon.toFixed(5) + ',' + to.lat.toFixed(5) + '?overview=full&geometries=polyline&steps=true';
  return net.getJson(url, { timeoutMs: 15000 }).then(function (d) {
    var r = d.routes && d.routes[0];
    if (!r) throw new Error('no route');
    var pts = decode(r.geometry);
    return { source: 'osrm', traffic: false, via: '', durationS: Math.round(r.duration), typicalS: Math.round(r.duration),
             distM: r.distance, pts: pts, segs: [{ level: 0, pts: pts }], raw: osrmRaw(r) };
  });
}

function drive(from, to, departMs, key) {
  if (key) return google(from, to, departMs, key).catch(function (e) {
    console.log('[ai] routes api: ' + e.message + (e.body ? ' ' + String(e.body).slice(0, 200) : ''));
    return osrm(from, to);
  });
  return osrm(from, to);
}

module.exports = { drive: drive, decode: decode, osrmRaw: osrmRaw, osrmInstruction: osrmInstruction };
