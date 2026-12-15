// Where you're probably driving, and the places you drive to.
//
// A guess has to earn its route. Never the place you just left (work, the meeting you walked out
// of), never one you've already driven away from this trip, and a direction-based guess only once
// you've gone far enough for the direction to mean something. No good guess: no route, just the
// map (drive.js free-drive). drive.js drops a guess you keep driving away from.
var geo = require('./geo');
var store = require('./store');

var KEY = 'ai.habits';
var SAME = 200;          // metres: one place
var LEFT = 800;          // a candidate this close to where you set off is where you're leaving
var DIRECTION_AFTER = 1500;   // metres from where you set off before the direction counts
var CONE = 30;           // degrees either side of the way you've gone

function list() { return store.getJson(KEY, []); }

function angle(a, b) { return Math.abs(((a - b + 540) % 360) - 180); }

// You parked here at `at` (the end of a drive). name: what to call it, if known.
function record(pos, at, name) {
  if (!pos) return;
  var h = list(), d = new Date(at);
  var hit = h.filter(function (x) { return geo.distance(x, pos) < SAME; })[0];
  if (!hit) {
    hit = { lat: pos.lat, lon: pos.lon, n: 0, hours: [], days: [], name: '', last: 0 };
    h.push(hit);
  }
  hit.n++;
  hit.last = at;
  hit.hours.push(d.getHours());
  hit.days.push(d.getDay());
  if (hit.hours.length > 20) { hit.hours.shift(); hit.days.shift(); }
  if (name) hit.name = name;
  h.sort(function (a, b) { return b.n - a.n || b.last - a.last; });
  store.setJson(KEY, h.slice(0, 40));
  return hit;
}

function name(pos, label) {
  var h = list(), hit = h.filter(function (x) { return geo.distance(x, pos) < SAME; })[0];
  if (hit && label && !hit.name) { hit.name = label; store.setJson(KEY, h); }
}

// How well a habit fits now: how many of its visits were within 90 minutes of this time of day.
function timeFit(x, now) {
  var hr = new Date(now).getHours();
  return (x.hours || []).filter(function (v) { return angle(v * 15, hr * 15) <= 22.5; }).length;
}

// o: { origin, pos, now, trip: {name, pos}?, event: {name, pos}?, home, work, rejected: [pos],
//      habits: list() }. Returns { name, pos, kind: 'trip'|'event'|'direction', why } or null.
function guess(o) {
  var pos = o.pos, origin = o.origin || o.pos;
  if (!pos) return null;
  function ok(p) {
    if (!p) return false;
    if (geo.distance(p, origin) < LEFT || geo.distance(p, pos) < 500) return false;
    return !(o.rejected || []).some(function (r) { return geo.distance(r, p) < 500; });
  }
  if (o.trip && ok(o.trip.pos)) return { name: o.trip.name, pos: o.trip.pos, kind: 'trip', why: 'your plan' };
  if (o.event && ok(o.event.pos)) return { name: o.event.name, pos: o.event.pos, kind: 'event', why: 'your calendar' };

  // The way you've gone since setting off, not the way the car points at a corner.
  var gone = geo.distance(origin, pos);
  if (gone < DIRECTION_AFTER) return null;
  var way = geo.bearing(origin, pos), cands = [];
  function consider(name, p, weight, why) {
    if (!ok(p)) return;
    var start = geo.distance(origin, p), left = geo.distance(pos, p);
    if (left > start - gone * 0.5) return;   // not getting closer as fast as you're moving
    if (angle(geo.bearing(origin, p), way) > CONE) return;
    cands.push({ name: name, pos: { lat: p.lat, lon: p.lon }, kind: 'direction', score: weight, why: why });
  }
  if (o.home) consider('Home', o.home, 3, 'you\'re heading home');
  if (o.work) consider('Work', o.work, 3, 'you\'re heading to work');
  (o.habits || []).forEach(function (x) {
    if (x.n < 2) return;
    var fit = timeFit(x, o.now || Date.now());
    if (!fit) return;
    consider(x.name || (x.near ? 'Your stop near ' + x.near : 'Your usual stop'), x, x.n * fit / Math.max(1, x.hours.length) * 4 + x.n * 0.2,
             'you often drive here around now');
  });
  if (!cands.length) return null;
  cands.sort(function (a, b) { return b.score - a.score; });
  // Two places the same way and about as likely: not a guess worth a route.
  if (cands[1] && cands[1].score > cands[0].score * 0.6) return null;
  return cands[0];
}

// A stop you keep coming back to, with no name, gets the street it is on, looked up once (so the
// agents know "a stop near Elm St" rather than nothing, and don't make one up). lookup(pos)
// resolves OpenStreetMap's properties for the spot (photon reverse). One stop a call.
var LOOK_AGAIN = 30 * 86400000;
function where(p) {
  if (!p) return '';
  var poi = p.name && p.osm_key && !/^(highway|place|boundary|landuse|building)$/.test(p.osm_key) ? p.name : '';
  var street = p.street || (p.osm_key === 'highway' ? p.name : '');
  var area = p.district || p.locality || p.city || '';
  return [poi || street, area].filter(Boolean).join(', ').slice(0, 60);
}
function nameStops(lookup, now) {
  var h = list();
  var x = h.filter(function (s) { return !s.name && s.n >= 2 && (!s.lookedAt || now - s.lookedAt > LOOK_AGAIN); })[0];
  if (!x) return Promise.resolve(false);
  x.lookedAt = now;
  store.setJson(KEY, h);
  return lookup({ lat: x.lat, lon: x.lon }).then(function (props) {
    var near = where(props);
    if (!near) return false;
    var again = list(), hit = again.filter(function (s) { return geo.distance(s, x) < 1; })[0];
    if (!hit) return false;
    hit.near = near;
    store.setJson(KEY, again);
    return true;
  }, function () { return false; });
}
function label(x) { return x.name || (x.near ? 'a stop near ' + x.near : 'unnamed stop'); }

// Places worth asking about, for the agent: your habits and saved places, nearest the way you're
// going first.
function candidates(o) {
  var pos = o.pos, origin = o.origin || pos, out = [];
  if (!pos) return out;
  var way = geo.distance(origin, pos) > 300 ? geo.bearing(origin, pos) : o.heading;
  function add(name, p, extra) {
    if (!p || geo.distance(p, origin) < LEFT) return;
    var b = geo.bearing(pos, p);
    out.push(Object.assign({ name: name, lat: p.lat, lon: p.lon, km: Math.round(geo.distance(pos, p) / 100) / 10,
                             ahead: way == null ? null : angle(b, way) < 45 }, extra || {}));
  }
  if (o.home) add('Home', o.home);
  if (o.work) add('Work', o.work);
  (o.places || []).forEach(function (p) { if (p.pos) add(p.name, p.pos); });
  list().slice(0, 12).forEach(function (x) {
    add(label(x), x, { visits: x.n, nearNow: timeFit(x, o.now || Date.now()) > 0 });
  });
  out.sort(function (a, b) { return (b.ahead ? 1 : 0) - (a.ahead ? 1 : 0) || a.km - b.km; });
  return out.slice(0, 10);
}

module.exports = { nameStops: nameStops, where: where, label: label, list: list, record: record, name: name, guess: guess, candidates: candidates };
