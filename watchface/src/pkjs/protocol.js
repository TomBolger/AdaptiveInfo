// Protocol constants shared with the watch (keep in sync with src/c/common.h).

var CMD = { BEGIN: 1, CARD: 2, COMMIT: 3, MAP: 4, CFG: 5, RAIL: 6, ALTS: 7, IMG: 8, NAV: 9, BUSY: 10, ASK: 11 };
var EVT = { REFRESH: 1, DISMISS: 2, RESTORE: 3, PICK: 4, NONE: 5, MENU: 6, ASK: 7, ANSWER: 8, HELLO: 9, NODEST: 10, VOICE: 11, CANCEL: 12, AREA: 13, DRIVE_OFF: 14, DRIVE_ON: 15, DISMISS_ONE: 16, DEMOTE: 17 };
var KIND = { TEXT: 0, METRICS: 1, LIST: 2, MAP: 3, NAV: 4, HOURLY: 5, RICH: 6 };

// Conditions with the Weather app's icons (keep in sync with src/c/common.h)
var WX = { SUN: 0, PARTLY: 1, CLOUDY: 2, LIGHT_RAIN: 3, HEAVY_RAIN: 4, LIGHT_SNOW: 5, HEAVY_SNOW: 6, RAIN_SNOW: 7, GENERIC: 8 };
var SIZE = { T: 0, Q: 1, S: 2, M: 3, L: 4, V3: 5, V4: 6, FULL: 7 };
var CTX = { IDLE: 0, HOME: 1, DESK: 2, RUN: 3, WALK: 4, DRIVE: 5, SKI: 6, VENUE: 7, SLEEP: 8, TRAVEL: 9 };
var CTX_NAMES = ['idle', 'home', 'desk', 'run', 'walk', 'drive', 'ski', 'venue', 'sleep', 'travel'];

var ICON = {
  NONE: 0, CALENDAR: 1, SUN: 2, CLOUD: 3, RAIN: 4, SNOW: 5, RUN: 6, WALK: 7, CAR: 8, MOUNTAIN: 9,
  FORK: 10, BRIEFCASE: 11, HOME: 12, MOON: 13, PIN: 14, STEPS: 15, ALERT: 16, REFRESH: 17,
  DISMISS: 18, SHUFFLE: 19, LIFT: 20, SPARK: 21, CLOCK: 22, BATTERY: 23, PARTLY: 24, WIND: 25, BOLT: 26,
  SLEEP: 27, SUNRISE: 28, SUNSET: 29, DISTANCE: 30, DISCONNECTED: 31,
  TIDE: 32, MONEY: 33, FLIGHT: 34, GIFT: 35
};

// Rail widgets with no cards (keep in sync with src/c/common.h)
var WIDGET = { none: 0, weather: 1, forecast: 2, battery: 3, date: 4, steps: 5, sleep: 6, week: 7, world: 8, sun: 9, precip: 10, uv: 11, distance: 12 };

// Map polyline styles
var MS = {
  ROAD_MINOR: 0, ROAD_MAJOR: 1, HIGHWAY: 2, PATH: 3, PISTE_EASY: 4, PISTE_MID: 5, PISTE_HARD: 6,
  PISTE_EXPERT: 7, LIFT: 8, ROUTE: 9, TRAIL: 10, WATER: 11, TRAFFIC_OK: 12, TRAFFIC_SLOW: 13, TRAFFIC_JAM: 14, HERE: 15
};

// Turn-by-turn (as in the author's PebbleMaps; keep in sync with src/c/common.h)
var MAN = {
  STRAIGHT: 0, SLIGHT_LEFT: 1, LEFT: 2, SHARP_LEFT: 3, UTURN_LEFT: 4,
  SLIGHT_RIGHT: 5, RIGHT: 6, SHARP_RIGHT: 7, UTURN_RIGHT: 8,
  RAMP_LEFT: 9, RAMP_RIGHT: 10, MERGE: 11, FORK_LEFT: 12, FORK_RIGHT: 13,
  FERRY: 14, ROUNDABOUT_LEFT: 15, ROUNDABOUT_RIGHT: 16, DEPART: 17, ARRIVE: 18, NONE: 255
};
var NAV_FLAG = { ALERT_SOON: 1, ALERT_NOW: 2, ARRIVED: 4, REROUTING: 8, FREE: 16, NO_GPS: 32, NEAR: 128 };

// Pebble 64-colour palette: 2 bits per channel.
function rgb(r, g, b) { return 0xC0 | (r << 4) | (g << 2) | b; }

// '#RRGGBB' (channels 00/55/AA/FF) to GColor8; '' or junk to 0.
function hex(s) {
  var m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(s || '');
  if (!m) return 0;
  function c(h) { return Math.round(parseInt(h, 16) / 85); }
  return rgb(c(m[1]), c(m[2]), c(m[3]));
}

var COLOR = {
  blue: rgb(0, 1, 3),        // blue moon
  cerulean: rgb(0, 2, 3),    // vivid cerulean
  picton: rgb(1, 2, 3),
  green: rgb(0, 2, 0),       // islamic green
  jaeger: rgb(0, 2, 1),
  purple: rgb(2, 0, 2),
  indigo: rgb(1, 0, 2),
  orange: rgb(3, 1, 0),
  red: rgb(3, 0, 0),
  folly: rgb(3, 0, 1),
  yellow: rgb(3, 2, 0),
  teal: rgb(0, 2, 2),
  gray: rgb(1, 1, 1)
};

var CTX_COLOR = {};
CTX_COLOR[CTX.IDLE] = COLOR.cerulean;
CTX_COLOR[CTX.HOME] = COLOR.cerulean;
CTX_COLOR[CTX.DESK] = COLOR.purple;
CTX_COLOR[CTX.RUN] = COLOR.green;
CTX_COLOR[CTX.WALK] = COLOR.jaeger;
CTX_COLOR[CTX.DRIVE] = COLOR.blue;
CTX_COLOR[CTX.SKI] = COLOR.picton;
CTX_COLOR[CTX.VENUE] = COLOR.orange;
CTX_COLOR[CTX.SLEEP] = COLOR.indigo;
CTX_COLOR[CTX.TRAVEL] = COLOR.folly;

module.exports = {
  CMD: CMD, EVT: EVT, KIND: KIND, SIZE: SIZE, CTX: CTX, CTX_NAMES: CTX_NAMES, ICON: ICON, MS: MS,
  COLOR: COLOR, CTX_COLOR: CTX_COLOR, MAN: MAN, NAV_FLAG: NAV_FLAG, rgb: rgb, hex: hex, WIDGET: WIDGET, WX: WX
};
