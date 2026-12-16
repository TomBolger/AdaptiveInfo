// Battery profiles: how often the face refreshes, traded against battery (the watch's, and some of
// the phone's). Three profiles, and each knob on its own under "More options" (that's "custom").
//
//   hbStill      minutes between the watch's check-ins with the phone once you've sat still for 10
//                minutes (moving, or something coming up: every minute whatever this says)
//   scrollEvery  minutes between passes of text too long for its card (0: never)
//   countdown    'exact' every minute; 'steps' every minute under 20 minutes, then 5s and 15s;
//                'coarse' every 5 minutes under an hour, then 15s
//   mapRefresh   driving map pictures: 'often' (smaller, turned to your heading sooner),
//                'normal', 'rarely' (bigger, fewest sent)
//   puck         your position on the driving map: 'every' change, 'normal', 'saver'
//   fixStill     minutes between GPS fixes while you sit still
//   refresh      minutes between new sets of cards on the watch (the phone prepares them meanwhile;
//                arriving somewhere, something urgent, or your asking brings them sooner)

var PROFILES = {
  saver: { hbStill: 10, scrollEvery: 15, countdown: 'coarse', mapRefresh: 'rarely', puck: 'saver', fixStill: 10, refresh: 30 },
  normal: { hbStill: 3, scrollEvery: 5, countdown: 'steps', mapRefresh: 'normal', puck: 'normal', fixStill: 5, refresh: 15 },
  aggressive: { hbStill: 1, scrollEvery: 1, countdown: 'exact', mapRefresh: 'often', puck: 'every', fixStill: 2, refresh: 10 }
};

var CHOICES = {
  hbStill: [1, 2, 3, 5, 10, 15],
  scrollEvery: [1, 2, 5, 10, 15, 0],
  countdown: ['exact', 'steps', 'coarse'],
  mapRefresh: ['often', 'normal', 'rarely'],
  puck: ['every', 'normal', 'saver'],
  fixStill: [2, 5, 10, 15],
  refresh: [5, 10, 15, 30, 60]
};

// What each driving choice means to drive.js.
var MAP = {
  often: { ahead: 100, side: 36, turn: 20, lead: 12, vecSec: 4, vecM: 60 },
  normal: { ahead: 150, side: 48, turn: 30, lead: 12, vecSec: 6, vecM: 100 },
  rarely: { ahead: 200, side: 56, turn: 40, lead: 14, vecSec: 10, vecM: 160 }
};
var PUCK = {
  every: { px: 1, head: 5, sec: 2 },
  normal: { px: 3, head: 10, sec: 4 },
  saver: { px: 6, head: 15, sec: 8 }
};

// The values in force: the profile's, or (custom) yours, each checked against its choices.
function resolve(s) {
  var name = s && PROFILES[s.battery] ? s.battery : s && s.battery === 'custom' ? 'custom' : 'normal';
  var out = Object.assign({}, PROFILES[name === 'custom' ? 'normal' : name]);
  if (name === 'custom') {
    var mine = (s && s.power) || {};
    Object.keys(CHOICES).forEach(function (k) {
      var v = mine[k];
      if (typeof CHOICES[k][0] === 'number') v = Number(v);
      if (CHOICES[k].indexOf(v) >= 0) out[k] = v;
    });
  }
  out.profile = name;
  return out;
}

// Minutes between heartbeats after an hour in one place.
function hbLong(p) { return Math.min(15, Math.round(p.hbStill * 1.7)); }

function drive(p) {
  return { tune: MAP[p.mapRefresh] || MAP.normal, puck: PUCK[p.puck] || PUCK.normal };
}

module.exports = { PROFILES: PROFILES, CHOICES: CHOICES, resolve: resolve, hbLong: hbLong, drive: drive };
