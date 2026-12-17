// Rules-based context detection. Pure: no Pebble APIs, so it runs in Node tests.
// Every heartbeat: signals in -> { ctx, reason, alts } out, with hysteresis so the face
// doesn't flicker between layouts at a red light.
var P = require('./protocol');
var CTX = P.CTX;

var ACT_SLEEP = 1, ACT_RESTFUL = 2, ACT_WALK = 4, ACT_RUN = 8, ACT_WORKOUT = 16;

function newState() {
  return { ctx: CTX.IDLE, candidate: null, streak: 0, since: 0, reason: 'starting', override: null };
}

// sig: { now, act, cadence, speed, avgSpeed (over the last few fixes), carDriving, pos, home, work, workStart, workEnd, ski, venue, dwellMin, enabled, arrived }
function candidates(sig) {
  var out = [];   // [ctx, score, reason]
  var en = sig.enabled || {};
  var d = new Date(sig.now);
  var hour = d.getHours(), weekday = d.getDay() >= 1 && d.getDay() <= 5;
  var speed = sig.speed == null ? null : sig.speed;
  var cadence = sig.cadence || 0;
  var atHome = sig.distHome != null && sig.distHome < 150;
  var atWork = sig.distWork != null && sig.distWork < 200;

  if (en.sleep !== false && (sig.act & (ACT_SLEEP | ACT_RESTFUL))) out.push([CTX.SLEEP, 0.95, 'watch says you are asleep']);
  if (en.run !== false && ((sig.act & ACT_RUN) || cadence >= 140)) out.push([CTX.RUN, 0.9, (sig.act & ACT_RUN) ? 'Pebble Health detected a run' : 'running cadence']);
  // Driving: your car says it's in gear with you in it (tesla.js), or you're moving faster than
  // feet do. In town a fix often lands at a red light, so the average over the last few fixes
  // counts as well as the speed at the last one; no step cadence keeps a fast runner out.
  var avg = sig.avgSpeed == null ? null : sig.avgSpeed;
  if (en.drive !== false && sig.carDriving) out.push([CTX.DRIVE, 0.95, 'your car is in drive']);
  else if (en.drive !== false && cadence < 40 && (speed != null && speed > 8 || avg != null && avg > 6))
    out.push([CTX.DRIVE, 0.85, 'moving at ' + Math.round(Math.max(speed || 0, avg || 0) * 3.6) + ' km/h']);
  if (en.ski !== false && sig.ski && sig.ski.ski) out.push([CTX.SKI, 0.85, 'in ski area' + (sig.ski.name ? ' ' + sig.ski.name : '')]);
  if (en.venue !== false && sig.venue && sig.venue.length && sig.dwellMin >= 3 && !atHome && !atWork && (speed == null || speed < 1.5))
    out.push([CTX.VENUE, 0.7, 'stopped at ' + sig.venue[0].name]);
  if (en.desk !== false && atWork && weekday && hour >= (sig.workStart || 8) && hour < (sig.workEnd || 18)) out.push([CTX.DESK, 0.75, 'at work during work hours']);
  if (en.walk !== false && ((sig.act & ACT_WALK) || (cadence >= 70 && cadence < 140))) out.push([CTX.WALK, 0.55, 'walking']);
  if (atHome) out.push([CTX.HOME, 0.5, 'at home']);
  out.push([CTX.IDLE, 0.1, 'nothing special']);
  out.sort(function (a, b) { return b[1] - a[1]; });
  return out;
}

// How many consecutive beats a new context must win before we switch.
function needed(from, to, sig) {
  if (to === CTX.SLEEP || from === CTX.IDLE) return 1;
  if (from === CTX.SLEEP && sig && sig.awake) return 1;   // you touched the watch: up, at once
  if (to === CTX.DRIVE && sig && (sig.speed > 13 || sig.avgSpeed > 10 || sig.carDriving)) return 1;   // nearly 50 km/h, or the car says so
  if (from === CTX.DRIVE && sig && (sig.arrived || sig.noDrive)) return 1;   // you're there, or said so: straight back to cards
  if (from === CTX.DRIVE) return 3;          // red lights, traffic
  if (to === CTX.RUN || to === CTX.DRIVE) return 2;
  return 2;
}

function step(state, sig) {
  var list = candidates(sig);
  if (state.override) {
    var o = state.override;
    var moved = o.pos && sig.pos && distanceApprox(o.pos, sig.pos) > 300;
    if (sig.now < o.until && !moved) {
      return finish(state, o.ctx, 'you picked this', list);
    }
    state.override = null;
    // The override is over: go straight to what the signals say, no hysteresis.
    state.ctx = list[0][0];
    state.since = sig.now;
    state.candidate = null; state.streak = 0;
    return finish(state, state.ctx, list[0][2], list);
  }
  var best = list[0];
  if (best[0] === state.ctx) {
    state.candidate = null; state.streak = 0;
    return finish(state, state.ctx, best[2], list);
  }
  if (state.candidate === best[0]) state.streak++;
  else { state.candidate = best[0]; state.streak = 1; }
  if (state.streak >= needed(state.ctx, best[0], sig)) {
    state.ctx = best[0];
    state.since = sig.now;
    state.candidate = null; state.streak = 0;
    state.reason = best[2];
  }
  return finish(state, state.ctx, state.ctx === best[0] ? best[2] : state.reason, list);
}

function finish(state, ctx, reason, list) {
  state.reason = reason;
  var alts = list.filter(function (c) { return c[0] !== ctx && c[0] !== CTX.IDLE; }).map(function (c) { return c[0]; });
  return { ctx: ctx, reason: reason, alts: alts };
}

function distanceApprox(a, b) {
  var kx = Math.cos(a.lat * Math.PI / 180) * 111320;
  var dx = (b.lon - a.lon) * kx, dy = (b.lat - a.lat) * 110540;
  return Math.sqrt(dx * dx + dy * dy);
}

// Straight to ctx now (you asked for it from the shake menu); the signals carry on from there.
function force(state, ctx, now) {
  state.ctx = ctx;
  state.since = now;
  state.candidate = null; state.streak = 0;
  state.override = null;
}

function setOverride(state, ctx, now, pos, minutes) {
  state.override = { ctx: ctx, until: now + (minutes || 45) * 60000, pos: pos || null };
  state.ctx = ctx;
  state.since = now;
  state.candidate = null; state.streak = 0;
}

module.exports = { newState: newState, step: step, force: force, candidates: candidates, setOverride: setOverride, ACT_RUN: ACT_RUN, ACT_WALK: ACT_WALK, ACT_SLEEP: ACT_SLEEP };
