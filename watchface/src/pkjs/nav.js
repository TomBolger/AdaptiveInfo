// Turn-by-turn for driving. Ported from the author's PebbleMaps (src/pkjs/nav.js): the route
// model (buildRoute), snapping to the route, the step you're on, time left, the "then" chip,
// off-route rerouting after 3 bad fixes and arrival. Only the driving parts: no transit, walking
// or voice. Positions are [lat, lng] arrays, as there.
var P = require('./protocol');
var geo = require('./mgeo');
var fmt = require('./navfmt');
var brief = require('./brief');

var MAN_MAP = {
  TURN_SLIGHT_LEFT: P.MAN.SLIGHT_LEFT, TURN_SHARP_LEFT: P.MAN.SHARP_LEFT, UTURN_LEFT: P.MAN.UTURN_LEFT,
  TURN_LEFT: P.MAN.LEFT, TURN_SLIGHT_RIGHT: P.MAN.SLIGHT_RIGHT, TURN_SHARP_RIGHT: P.MAN.SHARP_RIGHT,
  UTURN_RIGHT: P.MAN.UTURN_RIGHT, TURN_RIGHT: P.MAN.RIGHT, STRAIGHT: P.MAN.STRAIGHT,
  RAMP_LEFT: P.MAN.RAMP_LEFT, RAMP_RIGHT: P.MAN.RAMP_RIGHT, MERGE: P.MAN.MERGE,
  FORK_LEFT: P.MAN.FORK_LEFT, FORK_RIGHT: P.MAN.FORK_RIGHT, FERRY: P.MAN.FERRY,
  FERRY_TRAIN: P.MAN.FERRY, ROUNDABOUT_LEFT: P.MAN.ROUNDABOUT_LEFT,
  ROUNDABOUT_RIGHT: P.MAN.ROUNDABOUT_RIGHT, DEPART: P.MAN.DEPART, NAME_CHANGE: P.MAN.STRAIGHT
};

// A Routes API route (or OSRM's, converted to the same shape in directions.js) -> our model.
// dest: { name, lat, lng }
function buildRoute(r, dest) {
  var points = [];
  var steps = [];
  (r.legs || []).forEach(function (leg) {
    (leg.steps || []).forEach(function (st) {
      var pts = geo.decodePolyline(st.polyline && st.polyline.encodedPolyline);
      if (!pts.length && st.startLocation && st.endLocation) {
        pts = [[st.startLocation.latLng.latitude, st.startLocation.latLng.longitude],
               [st.endLocation.latLng.latitude, st.endLocation.latLng.longitude]];
      }
      var startIdx = points.length ? points.length - 1 : 0;
      for (var i = 0; i < pts.length; i++) {
        if (points.length && i === 0) {
          var last = points[points.length - 1];
          if (Math.abs(last[0] - pts[0][0]) < 1e-6 && Math.abs(last[1] - pts[0][1]) < 1e-6) continue;
        }
        points.push(pts[i]);
      }
      var ni = st.navigationInstruction || {};
      var instr = ni.instructions || '';
      steps.push({
        instruction: instr || 'Continue',
        short: brief.brief(instr, ni.maneuver),
        man: MAN_MAP[ni.maneuver] !== undefined ? MAN_MAP[ni.maneuver] : P.MAN.STRAIGHT,
        startIdx: startIdx,
        endIdx: points.length - 1,
        meters: st.distanceMeters || 0,
        seconds: fmt.seconds(st.staticDuration)
      });
    });
  });
  if (!points.length && r.polyline) points = geo.decodePolyline(r.polyline.encodedPolyline);
  var cum = [0];
  for (var i = 1; i < points.length; i++) cum.push(cum[i - 1] + geo.haversine(points[i - 1], points[i]));
  steps.forEach(function (s) {
    s.startDist = cum[s.startIdx] || 0;
    s.endDist = cum[s.endIdx] || 0;
  });
  var staticSum = steps.reduce(function (a, s) { return a + s.seconds; }, 0);
  var dur = fmt.seconds(r.duration);
  return {
    dest: dest,
    points: points,
    cum: cum,
    steps: steps,
    segs: r.segs || null,          // traffic stretches [{level, from, to}] by point index
    total: cum[cum.length - 1] || r.distanceMeters || 0,
    duration: dur,
    staticDuration: fmt.seconds(r.staticDuration) || staticSum,
    factor: staticSum > 0 && dur > 0 ? dur / staticSum : 1,
    description: r.description || '',
    source: r.source || 'google'
  };
}

// Distances for driving (PebbleMaps' THRESH[DRIVE])
var TH = { soon: 450, now: 80, off: 60 };

function Navigator(opts) {
  this.route = opts.route;
  this.imperial = !!opts.imperial;
  this.send = opts.send;             // function(state)
  this.reroute = opts.reroute;       // function(position, cb(err, route))
  this.onArrive = opts.onArrive;
  this.lastIdx = 0;
  this.offCount = 0;
  this.alerts = [];   // turns already buzzed for: {at, man, soon, now}; kept across new routes
  this.lastSent = 0;
  this.lastKey = '';
  this.rerouting = false;
  this.lastReroute = 0;
  this.arrived = false;
  this.lastFix = 0;
  this.heading = null;
  this.pos = null;
}

Navigator.prototype.setRoute = function (route) {
  this.route = route;
  this.lastIdx = 0;
  this.offCount = 0;
  this.rerouting = false;
  this.replaced = true;   // the start of a new route is where you already are: no "depart" buzz
};

// Snap position (lat,lng) to the route. Returns {idx, t, s, off}
Navigator.prototype.snap = function (pos) {
  var pts = this.route.points;
  if (pts.length < 2) return { idx: 0, t: 0, s: 0, off: 0 };
  var best = null;
  var self = this;
  function scan(from, to) {
    for (var i = Math.max(0, from); i < Math.min(pts.length - 1, to); i++) {
      var a = geo.toLocal(pos, pts[i]);
      var b = geo.toLocal(pos, pts[i + 1]);
      var dx = b[0] - a[0], dy = b[1] - a[1];
      var len2 = dx * dx + dy * dy;
      var t = len2 > 0 ? Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / len2)) : 0;
      var px = a[0] + t * dx, py = a[1] + t * dy;
      var d = Math.sqrt(px * px + py * py);
      var penalty = i < self.lastIdx ? (self.lastIdx - i) * 2 : 0;   // stay near where you were
      if (!best || d + penalty < best.score) best = { idx: i, t: t, off: d, score: d + penalty };
    }
  }
  scan(this.lastIdx - 8, this.lastIdx + 80);
  if (!best || best.off > 80) scan(0, pts.length);
  var segLen = this.route.cum[best.idx + 1] - this.route.cum[best.idx];
  best.s = this.route.cum[best.idx] + best.t * segLen;
  return best;
};

Navigator.prototype.stepAt = function (s) {
  var steps = this.route.steps;
  for (var k = 0; k < steps.length; k++) if (steps[k].endDist > s + 3) return k;
  return steps.length - 1;
};

Navigator.prototype.remainingSeconds = function (k, s) {
  var steps = this.route.steps;
  var sec = 0;
  for (var i = k + 1; i < steps.length; i++) sec += steps[i].seconds;
  var st = steps[k];
  if (st) {
    var len = Math.max(1, st.endDist - st.startDist);
    sec += st.seconds * Math.max(0, Math.min(1, (st.endDist - s) / len));
  }
  if (!steps.length) sec = this.route.duration * Math.max(0, (this.route.total - s) / Math.max(1, this.route.total));
  return sec * (this.route.factor || 1);
};

// Smoothed direction of travel along the route (degrees, 0 = north)
Navigator.prototype.updateHeading = function (snap) {
  var r = this.route;
  var origin = this.snappedPoint(snap);
  var aheadIdx = snap.idx + 1;
  while (aheadIdx < r.points.length - 1 && r.cum[aheadIdx] - snap.s < 15) aheadIdx++;
  var target = r.points[Math.min(aheadIdx, r.points.length - 1)];
  var hdg = geo.bearing(origin, target);
  if (this.heading === null) this.heading = hdg;
  else {
    var diff = ((hdg - this.heading + 540) % 360) - 180;
    this.heading = (this.heading + diff * 0.6 + 360) % 360;
  }
  this.pos = origin;
};

Navigator.prototype.snappedPoint = function (snap) {
  var a = this.route.points[snap.idx], b = this.route.points[Math.min(snap.idx + 1, this.route.points.length - 1)];
  return [a[0] + (b[0] - a[0]) * snap.t, a[1] + (b[1] - a[1]) * snap.t];
};

// state: { text, dist, remain, eta (epoch s), man, then, flags }
Navigator.prototype.update = function (pos, accuracy, timestamp) {
  if (this.arrived) return;
  var now = Date.now();
  var r = this.route;
  var fixTime = timestamp === undefined ? now : timestamp;
  if (!isFinite(accuracy) || accuracy <= 0) accuracy = 50;
  if (accuracy > 250 || now - fixTime > 20000 || fixTime > now + 5000 || fixTime < this.lastFix) {
    this.offCount = 0;
    this.noGps('GPS signal weak…');
    return;
  }
  this.lastFix = fixTime;
  var snap = this.snap(pos);
  var k = this.stepAt(snap.s);
  var step = r.steps[k];
  var flags = 0;
  var self = this;

  // off route?
  var offLimit = TH.off + Math.min(50, accuracy || 20) * 0.6;
  if (snap.off > offLimit) this.offCount++;
  else this.offCount = 0;
  if (this.offCount >= 3 && !this.rerouting && now - this.lastReroute > 15000) {
    this.rerouting = true;
    this.lastReroute = now;
    this.reroute(pos, function (err, route) {
      self.rerouting = false;
      if (!err && route) self.setRoute(route);
    });
  }
  if (this.rerouting) flags |= P.NAV_FLAG.REROUTING;
  if (snap.off < offLimit) this.lastIdx = snap.idx;

  // arrived?
  var toEnd = r.total - snap.s;
  var destDist = r.dest ? geo.haversine(pos, [r.dest.lat, r.dest.lng]) : toEnd;
  if (accuracy <= 75 && ((toEnd < 35 && snap.off < 60) || destDist < 30)) {
    this.arrived = true;
    this.send({ text: (r.dest && r.dest.name) || 'Destination', dist: '', remain: '', eta: Math.round(now / 1000),
                man: P.MAN.ARRIVE, then: P.MAN.NONE, flags: P.NAV_FLAG.ARRIVED });
    if (this.onArrive) this.onArrive();
    return;
  }

  // what to show
  var text, man, distM, alertKey;
  var next = r.steps[k + 1];
  if (k === 0 && snap.s < 25 && step) {
    distM = step.endDist - snap.s;
    man = P.MAN.DEPART;
    text = step.short || step.instruction;
    alertKey = 'start';
  } else if (next) {
    distM = step.endDist - snap.s;
    man = next.man;
    text = next.short || next.instruction;
    alertKey = 'step' + (k + 1);
  } else {
    distM = toEnd;
    man = P.MAN.ARRIVE;
    text = 'Arrive at ' + ((r.dest && r.dest.name) || 'destination');
    alertKey = 'arrive';
  }
  distM = Math.max(0, distM);

  // "Then" chip: the next maneuver comes quickly after this one
  var thenMan = P.MAN.NONE;
  if (next) {
    var after = r.steps[k + 2];
    if (next.endDist - next.startDist < 200) thenMan = after ? after.man : P.MAN.ARRIVE;
  }

  // buzzes: once when the turn is coming up, once when it's here. A turn is known by where it is,
  // so a new route (a reroute, or the planned route swapped for a fresh one) doesn't buzz again.
  var pts = r.points;
  var turnAt = alertKey === 'arrive' ? pts[pts.length - 1] : alertKey === 'start' ? pts[0] : pts[step.endIdx];
  var al = this.alertFor(turnAt, man);
  if (alertKey === 'start' && this.replaced) al.soon = al.now = true;
  if (distM <= TH.now && !al.now) {
    al.now = al.soon = true;
    flags |= P.NAV_FLAG.ALERT_NOW;
  } else if (distM <= TH.soon && !al.soon && (step ? step.endDist - step.startDist : 0) > TH.soon * 1.3) {
    al.soon = true;
    flags |= P.NAV_FLAG.ALERT_SOON;
  }
  if (distM <= TH.soon * 1.15) flags |= P.NAV_FLAG.NEAR;
  var remain = this.remainingSeconds(k, snap.s);
  this.updateHeading(snap);

  var state = {
    text: fmt.clip(text, 80),
    dist: fmt.distance(distM, this.imperial, true),
    remain: fmt.duration(remain) + ' · ' + fmt.distance(toEnd, this.imperial),
    eta: Math.round((now + remain * 1000) / 1000),
    man: man,
    then: thenMan,
    flags: flags,
    distM: distM,
    toEnd: toEnd,
    step: k
  };
  this.last = state;
  var key = [k, man, state.dist, flags].join('|');
  var important = (flags & (P.NAV_FLAG.ALERT_NOW | P.NAV_FLAG.ALERT_SOON)) || key.split('|')[0] !== this.lastKey.split('|')[0];
  if (important || now - this.lastSent > 1200) {
    this.lastSent = now;
    this.lastKey = key;
    this.send(state);
  }
};

Navigator.prototype.alertFor = function (at, man) {
  for (var i = 0; i < this.alerts.length; i++) {
    var a = this.alerts[i];
    if (a.man === man && geo.haversine(a.at, at) < 60) return a;
  }
  var fresh = { at: at, man: man, soon: false, now: false };
  this.alerts.push(fresh);
  if (this.alerts.length > 40) this.alerts.shift();
  return fresh;
};

Navigator.prototype.noGps = function (text) {
  this.send({ text: text || 'Waiting for GPS…', dist: '', remain: '', eta: 0, man: P.MAN.DEPART, then: P.MAN.NONE,
              flags: P.NAV_FLAG.NO_GPS });
};

module.exports = { buildRoute: buildRoute, Navigator: Navigator, MAN_MAP: MAN_MAP };
