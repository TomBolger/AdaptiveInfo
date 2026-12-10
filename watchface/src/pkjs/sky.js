// The sky, worked out on the phone: the sun's times for any day and place (the sunrise equation),
// the moon's phase (weather.js), meteor showers, eclipses and clock changes. No network.
var weather = require('./weather');

function rad(d) { return d * Math.PI / 180; }
function deg(r) { return r * 180 / Math.PI; }

// When the sun crosses `h0` degrees of elevation on the day around `ms` at lat/lon (east
// positive): { rise, set } in ms, or null when it doesn't (polar day or night).
// h0: -0.833 sunrise/sunset, 6 the end of the evening golden hour's warm light, -6 civil dusk.
function sunEvent(ms, lat, lon, h0) {
  var J = ms / 86400000 + 2440587.5, lw = -lon;
  var n = Math.round(J - 2451545.0 - 0.0009 - lw / 360);
  var Js = 2451545.0 + 0.0009 + lw / 360 + n;
  var M = (357.5291 + 0.98560028 * (Js - 2451545)) % 360;
  var C = 1.9148 * Math.sin(rad(M)) + 0.02 * Math.sin(rad(2 * M)) + 0.0003 * Math.sin(rad(3 * M));
  var L = (M + 102.9372 + C + 180) % 360;
  var Jt = Js + 0.0053 * Math.sin(rad(M)) - 0.0069 * Math.sin(rad(2 * L));
  var dec = Math.asin(Math.sin(rad(L)) * Math.sin(rad(23.44)));
  var cosw = (Math.sin(rad(h0)) - Math.sin(rad(lat)) * Math.sin(dec)) / (Math.cos(rad(lat)) * Math.cos(dec));
  if (cosw < -1 || cosw > 1) return null;
  var w = deg(Math.acos(cosw));
  var toMs = function (j) { return Math.round((j - 2440587.5) * 86400000); };
  return { rise: toMs(Jt - w / 360), set: toMs(Jt + w / 360), noon: toMs(Jt) };
}

// The sun's ecliptic longitude (degrees) at `ms`: 90 at the June solstice, 270 at December's.
function sunLongitude(ms) {   // Meeus' low-precision apparent longitude, good to 0.01 degrees
  var T = (ms / 86400000 + 2440587.5 - 2451545.0) / 36525;
  var L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T * T;
  var M = 357.52911 + 35999.05029 * T - 0.0001537 * T * T;
  var C = (1.914602 - 0.004817 * T) * Math.sin(rad(M)) + (0.019993 - 0.000101 * T) * Math.sin(rad(2 * M)) + 0.000289 * Math.sin(rad(3 * M));
  var lon = L0 + C - 0.00569 - 0.00478 * Math.sin(rad(125.04 - 1934.136 * T));
  return ((lon % 360) + 360) % 360;
}

// 'june' or 'december' if a solstice falls on the local day around `ms`, else null.
function solstice(ms) {
  var a = new Date(ms); a.setHours(0, 0, 0, 0);
  var l0 = sunLongitude(a.getTime()), l1 = sunLongitude(a.getTime() + 86400000);
  if (l0 < 90 && l1 >= 90) return 'june';
  if (l0 < 270 && l1 >= 270) return 'december';
  return null;
}

function daylightMs(ms, lat, lon) {
  var e = sunEvent(ms, lat, lon, -0.833);
  return e ? e.set - e.rise : null;
}

// The moon tonight: its elongation at 11pm local, and whether that is (about) full or new.
function moonTonight(now) {
  var d = new Date(now); d.setHours(23, 0, 0, 0);
  var e = weather.moonElongation(d.getTime());
  var off = function (a, b) { var x = Math.abs(a - b) % 360; return x > 180 ? 360 - x : x; };
  return { elong: e, full: off(e, 180) < 6.2, isNew: off(e, 0) < 6.2, bright: off(e, 180) < 60 };
}

// The big annual meteor showers: peak night (month, day), rate per hour in a dark sky.
var SHOWERS = [
  { name: 'Quadrantids', m: 1, d: 3, rate: 110 },
  { name: 'Lyrids', m: 4, d: 22, rate: 18 },
  { name: 'Eta Aquariids', m: 5, d: 6, rate: 50 },
  { name: 'Perseids', m: 8, d: 12, rate: 100 },
  { name: 'Orionids', m: 10, d: 21, rate: 20 },
  { name: 'Leonids', m: 11, d: 17, rate: 15 },
  { name: 'Geminids', m: 12, d: 13, rate: 150 },
  { name: 'Ursids', m: 12, d: 22, rate: 10 }
];

// A shower peaking tonight or tomorrow night (peaks run overnight, so the evening before counts).
function shower(now) {
  var d = new Date(now), out = null;
  SHOWERS.forEach(function (s) {
    var peak = new Date(d.getFullYear(), s.m - 1, s.d, 22).getTime();
    var days = (peak - now) / 86400000;
    if (days > -0.5 && days < 1.6 && (!out || s.rate > out.rate)) out = { name: s.name, rate: s.rate, peak: peak, days: days };
  });
  return out;
}

// Eclipses worth travelling a few blocks for, 2026-2030, where they are total or annular.
var ECLIPSES = [
  { date: '2026-08-12', kind: 'Total solar eclipse', where: ['ES', 'IS'] },
  { date: '2027-08-02', kind: 'Total solar eclipse', where: ['ES', 'MA', 'DZ', 'TN', 'LY', 'EG', 'SA', 'YE'] },
  { date: '2028-07-22', kind: 'Total solar eclipse', where: ['AU', 'NZ'] },
  { date: '2028-12-31', kind: 'Total lunar eclipse', where: null },
  { date: '2029-06-26', kind: 'Total lunar eclipse', where: null }
];

// The next eclipse within `days` that is seen in country `cc` (lunar ones: anywhere the moon is up).
function eclipse(now, cc, days) {
  for (var i = 0; i < ECLIPSES.length; i++) {
    var e = ECLIPSES[i], p = e.date.split('-');
    var t = new Date(+p[0], +p[1] - 1, +p[2], 12).getTime();
    var away = (t - now) / 86400000;
    if (away < -0.6 || away > days) continue;
    if (e.where && e.where.indexOf(cc) < 0) continue;
    return { kind: e.kind, at: t, days: away, lunar: !e.where };
  }
  return null;
}

// A clock change in the next `days` days: { at (the day), dir: +1 forward / -1 back, hours }.
function clockChange(now, days) {
  var base = new Date(now).getTimezoneOffset();
  for (var k = 1; k <= days; k++) {
    var d = new Date(now + k * 86400000);
    d.setHours(12, 0, 0, 0);
    var off = d.getTimezoneOffset();
    if (off !== base) return { at: d.getTime(), dir: off < base ? 1 : -1, hours: Math.abs(off - base) / 60, days: k };
  }
  return null;
}

module.exports = { sunEvent: sunEvent, daylightMs: daylightMs, solstice: solstice, sunLongitude: sunLongitude, moonTonight: moonTonight, shower: shower, eclipse: eclipse,
                   clockChange: clockChange, SHOWERS: SHOWERS };
