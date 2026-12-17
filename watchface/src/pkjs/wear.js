// Is the watch on your wrist and in use? From what the watch already reports with each heartbeat
// (the backlight coming on, shakes, steps, whether it's on the charger, and Health's minute records:
// how much it moved, how often it turned, any heart rate) and what the phone sees (the face
// opening, the shake menu, heartbeats that stop coming). No new sensors, nothing sent anywhere.
//
// Worn: everything runs as usual. Resting (on the charger, lying still off your wrist, out of touch,
// or not used for a long while): your AI is left alone: no Gather passes, no screen plans, no card
// words. The rules keep the screen current. The first sign you're wearing it again (the watch sends
// it at once) is one check-in: every Gather pass that's due, then a new screen plan.
//
// Pure: the state is passed in and handed back; index.js keeps it and acts on what changed.

var MIN = 60000;
var STILL_MIN = 20;     // lying still this long (no turn, hardly any movement, no use): off your wrist
var UNUSED_MIN = 60;    // no sign of use at all this long, and no sign it's on a wrist: unused
var LOST_MIN = 20;      // no heartbeat for this long (and three times the pace asked): out of touch
var FULL_MIN = 20;      // resting at least this long: waking is a full check-in
var TURNS_WORN = 3;     // turning this often in 20 minutes: on a wrist (a table never turns it)
var VMC_STILL = 5;      // movement per minute of record, at most, for lying still

// lastTouch: the last time you did something (backlight, shake, steps, the menu): you're awake,
// whatever Health's sleep tracking says.
function fresh(t) { return { resting: false, since: t, why: '', lastUse: t, lastTouch: 0, lastHb: t, steps: null, last: null }; }
var AWAKE_MIN = 30;
function awake(st, t) { return !!st && t - (st.lastTouch || 0) < AWAKE_MIN * MIN; }

// What one heartbeat says (p: the watch's message).
function signals(p) {
  var use = p.use | 0, turns = p.turns | 0;
  return {
    lights: use & 63, taps: (use >> 6) & 63, plugged: !!(use & (1 << 12)), hr: !!(use & (1 << 13)),
    minutes: (use >> 16) & 255, vmc: p.vmc | 0, turns: turns & 255, recentSteps: turns >>> 8, steps: p.steps | 0,
    known: p.use != null
  };
}

function rest(st, t, why) {
  if (st.resting) { st.why = why; return null; }
  st.resting = true; st.since = t; st.why = why;
  return { rest: why };
}
function wake(st, t, why, touched) {
  st.lastUse = t;
  if (touched) st.lastTouch = t;
  if (!st.resting) return null;
  var was = t - st.since;
  st.resting = false; st.since = t; st.why = why;
  return { wake: why, rested: was, full: was >= FULL_MIN * MIN };
}

// A heartbeat. opts.driving: the phone is driving (never resting then). Resolves a change or null.
function heartbeat(st, t, p, opts) {
  opts = opts || {};
  var s = signals(p), walked = st.steps != null && s.steps > st.steps;
  st.steps = s.steps;
  st.lastHb = t;
  st.last = { at: t, lights: s.lights, taps: s.taps, plugged: s.plugged, hr: s.hr, minutes: s.minutes, vmc: s.vmc, turns: s.turns, steps: s.recentSteps };
  if (!s.known) return null;   // an older watch build: it can't say, so nothing changes
  if (s.plugged) return rest(st, t, 'on the charger');
  var worn = s.hr || s.turns >= TURNS_WORN;
  var used = s.lights > 0 || s.taps > 0 || walked || s.recentSteps > 0 || opts.driving;
  if (used || (worn && st.resting)) return wake(st, t, used ? 'in use' : 'on your wrist', used && !opts.driving || s.lights > 0 || s.taps > 0 || walked);
  if (worn) { st.lastUse = t; return null; }   // on a wrist, just not looked at: still in use
  var idle = (t - st.lastUse) / MIN;
  var still = s.minutes >= 10 && s.turns <= 1 && s.vmc <= VMC_STILL * s.minutes;
  if (still && idle >= STILL_MIN) return rest(st, t, 'lying still');
  if (idle >= UNUSED_MIN) return rest(st, t, 'not in use');
  return null;
}

// Something you did on the watch or phone (the face opened, the shake menu, a dismiss, settings).
function used(st, t, what) { return wake(st, t, what || 'in use', true); }

// No heartbeat: the watch is out of touch (Bluetooth off or away, another app open). hbMin: the pace asked.
function check(st, t, hbMin) {
  var gap = Math.max(LOST_MIN, 3 * (hbMin || 1)) * MIN;
  if (!st.resting && t - st.lastHb > gap) return rest(st, t, 'out of touch');
  return null;
}

module.exports = { fresh: fresh, awake: awake, heartbeat: heartbeat, used: used, check: check, signals: signals,
                   STILL_MIN: STILL_MIN, UNUSED_MIN: UNUSED_MIN, FULL_MIN: FULL_MIN };
