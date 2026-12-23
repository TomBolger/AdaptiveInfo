// Signals: small facts worth a card when they matter, each with how useful it is right now (the
// same 0-10 scale as every card, see compose.js). Pure: everything comes in `st`, so the face
// thinks of these by itself instead of you having to.
//
// st: { now, ctx, pos, imperial, twelve, weather, events (next 36h), steps, stepGoal, watchBatt,
//       here / home (countries.info + offsetMin), abroadSince, awayKm, settled (at home or work),
//       car { pos, at } (where it is, if anyone knows: relevance.whereCar),
//       net(name) -> what fetchers.js knows }
var P = require('./protocol');
var geo = require('./geo');
var sky = require('./sky');
var CTX = P.CTX, ICON = P.ICON;

// Fixed order: a signal's card id is ID.SIGNAL + its place here, so it keeps its place on the
// face (and its animation) from one minute to the next.
var KEYS = ['alert', 'quake', 'rainSoon', 'air', 'tide', 'fx', 'abroad', 'holiday', 'aurora', 'meteors', 'eclipse', 'moon',
            'golden', 'daylight', 'clocks', 'frost', 'wind', 'snow', 'uv', 'parked', 'battery', 'steps', 'birthday', 'trip',
            'bedtime', 'nearby', 'pollen'];

function clock(ms, twelve) {
  var d = new Date(ms), h = d.getHours(), m = d.getMinutes(), mm = (m < 10 ? '0' : '') + m;
  if (!twelve) return (h < 10 ? '0' : '') + h + ':' + mm;
  return (h % 12 || 12) + (m ? ':' + mm : '') + (h >= 12 ? 'pm' : 'am');
}
function dir8(b) { return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((b % 360) + 360) % 360 / 45) % 8]; }
function km(m, imp) {
  if (imp) { var mi = m / 1609.34; return mi < 0.2 ? Math.round(m * 3.281 / 10) * 10 + ' ft' : (Math.round(mi * 10) / 10) + ' mi'; }
  return m < 1000 ? Math.round(m / 10) * 10 + ' m' : (Math.round(m / 100) / 10) + ' km';
}
function ago(ms, now) { var m = Math.round((now - ms) / 60000); return m < 1 ? 'just now' : m + ' min ago'; }
function hour(now) { return new Date(now).getHours() + new Date(now).getMinutes() / 60; }
function dayName(ms) { return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(ms).getDay()]; }
function ymd(ms) { var d = new Date(ms); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
function celsius(t, imp) { return imp ? (t - 32) * 5 / 9 : t; }
var OUT = [CTX.WALK, CTX.RUN, CTX.SKI, CTX.VENUE];
function outside(st) { return OUT.indexOf(st.ctx) >= 0 || (st.awayKm || 0) > 1; }

// Cloud cover (%) forecast around `t`, or null.
function cloudAt(w, t) {
  var best = null;
  ((w && w.detail) || []).forEach(function (h) { if (Math.abs(h.t - t) < 5400000 && (best == null || Math.abs(h.t - t) < best.d)) best = { d: Math.abs(h.t - t), c: h.cloud }; });
  return best ? best.c : null;
}

var S = {};

S.alert = function (st) {
  var a = st.net('alerts');
  if (!a) return null;
  var score = { Extreme: 10, Severe: 9, Moderate: 7, Minor: 5 }[a.severity] || 5;
  return { title: a.event, body: a.ends ? 'Until ' + clock(a.ends, st.twelve) + ' ' + dayName(a.ends) : (a.headline || ''), icon: ICON.ALERT,
           type: 'alert', score: score };
};

S.quake = function (st) {
  var q = st.net('quakes');
  if (!q) return null;
  return { title: 'M' + q.mag.toFixed(1) + ' earthquake', body: km(q.km * 1000, st.imperial) + ' ' + dir8(q.dir) + ' · ' + ago(q.at, st.now),
           icon: ICON.ALERT, type: 'alert', score: q.mag >= 4.5 ? 9 : 8 };
};

S.rainSoon = function (st) {
  var r = st.weather && st.weather.rainSoon;
  if (!r) return null;
  var min = Math.max(0, Math.round((r.at - st.now) / 60000 / 5) * 5);
  if (min > 120) return null;
  var heavy = r.mm >= (st.imperial ? 0.04 : 1);
  return { title: min <= 5 ? 'Rain starting' : 'Rain in ' + min + ' min', body: (heavy ? 'Heavy' : 'Light') + ' rain from ' + clock(r.at, st.twelve),
           icon: ICON.RAIN, type: 'rain', score: outside(st) ? 8 : st.ctx === CTX.HOME ? 6 : 7 };
};

S.air = function (st) {
  var a = st.net('air');
  if (!a || a.aqi == null) return null;
  var worst = Math.max(a.aqi, a.peak || 0);
  if (worst < 101) return null;
  var word = worst >= 201 ? 'Very unhealthy' : worst >= 151 ? 'Unhealthy' : 'Unhealthy for some';
  var body = 'AQI ' + a.aqi + ' now' + (a.peak > a.aqi && a.peakAt ? ', ' + a.peak + ' at ' + clock(a.peakAt, st.twelve) : '') +
             (worst >= 151 ? '. Keep runs short.' : '. Sensitive? Take it easy.');
  return { title: 'Air: ' + word, body: body, icon: ICON.WIND, type: 'air', score: worst >= 201 ? 9 : worst >= 151 ? 8 : 6 };
};

S.pollen = function (st) {
  var a = st.net('air'), p = a && a.pollen;
  var high = p && ((p.kind === 'grass' && p.v >= 50) || (p.kind === 'birch' && p.v >= 100) || (p.kind === 'ragweed' && p.v >= 50) || (p.kind === 'alder' && p.v >= 100));
  if (!high) return null;
  return { title: 'Pollen high: ' + p.kind, body: Math.round(p.v) + ' grains/m³ at its peak today', icon: ICON.WIND, type: 'air',
           score: outside(st) ? 6 : 5 };
};

S.tide = function (st) {
  var m = st.net('marine');
  if (!m || !m.coastal || !m.tides || !m.tides.length) return null;
  var t0 = m.tides[0], t1 = m.tides[1];
  var bits = [];
  if (t1) bits.push((t1.high ? 'High ' : 'Low ') + clock(t1.at, st.twelve));
  if (m.seaTemp != null) bits.push('water ' + Math.round(st.imperial ? m.seaTemp * 9 / 5 + 32 : m.seaTemp) + '°');
  if (m.waves != null && m.waves >= 0.3) bits.push('waves ' + (st.imperial ? Math.round(m.waves * 3.281) + ' ft' : (Math.round(m.waves * 10) / 10) + ' m'));
  var h = hour(st.now);
  var daytime = h >= 7 && h < 20;
  return { title: (t0.high ? 'High tide ' : 'Low tide ') + clock(t0.at, st.twelve), body: bits.join(' · '), icon: ICON.TIDE, type: 'sea',
           score: !daytime ? 2 : outside(st) ? 6 : st.ctx === CTX.HOME ? 4 : 5 };
};

function money(v) {
  var a = Math.abs(v);
  if (a >= 1000) return String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (a >= 100) return String(Math.round(v));
  if (a >= 10) return (Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, '');
  return (Math.round(v * 100) / 100).toFixed(2);
}

S.fx = function (st) {
  var f = st.net('fx');
  if (!f || !f.rate) return null;
  // Prices are in the local currency: what a round local amount costs at home.
  var per = 1 / f.rate;                  // home per 1 local
  var unit = 1;
  while (per * unit < 1) unit *= 10;     // e.g. 1000 JPY
  var a = unit, b = unit * (unit === 1 ? 20 : 5);
  var fresh = st.abroadSince && st.now - st.abroadSince < 2 * 86400000;
  return { title: a + ' ' + f.to + ' = ' + money(a * per) + ' ' + f.from, body: money(b) + ' ' + f.to + ' ≈ ' + money(b * per) + ' ' + f.from,
           icon: ICON.MONEY, type: 'money', score: fresh ? 6 : 5 };
};

S.abroad = function (st) {
  var h = st.here, home = st.home;
  if (!h || !home || !home.cc || h.cc === home.cc) return null;
  var bits = [];
  var off = new Date(st.now).getTimezoneOffset();
  if (home.offsetMin != null && home.offsetMin !== off) {
    var diff = (home.offsetMin - off) / 60;   // hours you are ahead of home
    bits.push('home ' + clock(st.now + (off - home.offsetMin) * 60000, st.twelve) + ' (' + Math.abs(diff) + 'h ' + (diff > 0 ? 'behind' : 'ahead') + ')');
  }
  bits.push('emergency ' + h.emergency);
  if (h.plugs !== (home.plugs || '')) bits.push('plugs ' + h.plugs);
  bits.push('tip: ' + h.tipping);
  if (h.left !== !!home.left) bits.push('they drive on the ' + (h.left ? 'left' : 'right'));
  bits.push('"' + h.thanks + '"');
  var fresh = st.abroadSince && st.now - st.abroadSince < 86400000;
  return { title: 'In ' + h.name, body: bits.join(' · '), icon: ICON.PIN, type: 'travel', score: fresh ? 7 : 3 };
};

S.holiday = function (st) {
  var list = st.net('holidays');
  if (!list || !list.length || !st.here) return null;
  var today = ymd(st.now), tomorrow = ymd(st.now + 86400000);
  var t = list.filter(function (x) { return x.date === today; })[0];
  if (t) return { title: t.name, body: 'Public holiday in ' + st.here.name + ': shops and banks may be closed', icon: ICON.CALENDAR, type: 'holiday', score: 6 };
  var n = list.filter(function (x) { return x.date === tomorrow; })[0];
  if (n && hour(st.now) >= 12) return { title: 'Tomorrow: ' + n.name, body: 'Public holiday: shops and banks may be closed', icon: ICON.CALENDAR, type: 'holiday', score: 5 };
  // A long weekend coming up: a Friday or Monday off within the week.
  for (var k = 2; k <= 6; k++) {
    var dms = st.now + k * 86400000, wd = new Date(dms).getDay();
    var hit = list.filter(function (x) { return x.date === ymd(dms); })[0];
    if (hit && (wd === 1 || wd === 5)) return { title: 'Long weekend', body: dayName(dms) + ' is ' + hit.name, icon: ICON.CALENDAR, type: 'holiday', score: 3 };
  }
  return null;
};

function darkClear(st, t) {
  var c = cloudAt(st.weather, t);
  return c == null ? null : c < 40;
}

S.aurora = function (st) {
  var k = st.net('aurora');
  if (!k || !st.pos) return null;
  // Rough geomagnetic latitude: the magnetic pole sits toward North America.
  var mlat = Math.abs(st.pos.lat) + (st.pos.lon < -50 && st.pos.lon > -170 && st.pos.lat > 0 ? 9 : 0);
  var need = Math.max(1, (66.5 - mlat) / 2.2);
  if (k.kp < need) return null;
  var dusk = st.pos ? sky.sunEvent(st.now, st.pos.lat, st.pos.lon, -12) : null;
  var night = dusk ? dusk.set : st.now;
  var clear = darkClear(st, Math.max(night, st.now));
  if (clear === false) return null;
  return { title: 'Aurora possible tonight', body: 'Kp ' + Math.round(k.kp) + ' forecast. Look north after ' + clock(night, st.twelve) + ', away from lights',
           icon: ICON.SPARK, type: 'sky', score: k.kp >= need + 1.5 ? 8 : 7, about: 'sky:aurora:' + dayKey(night), until: night + 8 * 3600000 };
};

S.meteors = function (st) {
  var s = sky.shower(st.now);
  if (!s || s.rate < 15) return null;
  var tonight = s.days < 0.9;
  var moon = sky.moonTonight(st.now);
  var clear = darkClear(st, s.peak);
  if (clear === false && tonight) return null;
  var body = 'Up to ' + s.rate + ' an hour, best after 10pm' + (moon.bright ? '; the moon hides the faint ones' : '; dark skies');
  var score = (s.rate >= 50 ? 6 : 4) - (moon.bright ? 1 : 0) - (tonight ? 0 : 2);
  return { title: s.name + (tonight ? ' peak tonight' : ' peak tomorrow night'), body: body, icon: ICON.MOON, type: 'sky', score: score, vz: { moon: moon.elong },
           about: 'sky:meteors:' + s.name.toLowerCase() + ':' + new Date(s.peak).getFullYear(), until: s.peak + 12 * 3600000 };
};

S.eclipse = function (st) {
  var e = sky.eclipse(st.now, st.here && st.here.cc, 14);
  if (!e) return null;
  var d = Math.round(e.days);
  return { title: e.kind + (d <= 0 ? ' today' : d === 1 ? ' tomorrow' : ' in ' + d + ' days'),
           body: e.lunar ? 'Wherever the moon is up. ' + dayName(e.at) : 'Seen from here, ' + dayName(e.at) + '. Eye protection for the sun',
           icon: ICON.MOON, type: 'sky', score: d <= 0 ? 8 : d <= 2 ? 6 : 4, about: 'sky:eclipse:' + dayKey(e.at), until: e.at + 12 * 3600000,
           at: e.at, row: e.kind };
};

S.moon = function (st) {
  var m = sky.moonTonight(st.now), h = hour(st.now);
  if ((!m.full && !m.isNew) || h < 15) return null;
  var night = new Date(st.now); night.setHours(22, 0, 0, 0);
  var clear = darkClear(st, night.getTime());
  if (clear === false) return null;
  var which = { about: 'sky:moon:' + dayKey(st.now), until: night.getTime() + 8 * 3600000, vz: { moon: m.elong } };
  if (m.full) return Object.assign({ title: 'Full moon tonight', body: 'Rising in the east around sunset', icon: ICON.MOON, type: 'sky', score: clear ? 4 : 3 }, which);
  return Object.assign({ title: 'New moon: dark skies', body: 'A good night for stars, away from the lights', icon: ICON.MOON, type: 'sky', score: clear ? 4 : 2 }, which);
};

S.golden = function (st) {
  if (!st.pos) return null;
  var sun = sky.sunEvent(st.now, st.pos.lat, st.pos.lon, -0.833), gold = sky.sunEvent(st.now, st.pos.lat, st.pos.lon, 6);
  if (!sun || !gold) return null;
  var lead = gold.set - st.now;
  if (lead > 2 * 3600000 || st.now > sun.set - 10 * 60000) return null;
  var clear = darkClear(st, sun.set);
  if (clear === false) return null;
  return { title: 'Golden hour ' + clock(Math.max(gold.set, st.now), st.twelve), body: 'Sunset ' + clock(sun.set, st.twelve) + (clear ? ', clear skies' : ''),
           icon: ICON.SUNSET, type: 'sky', score: outside(st) ? 5 : 3, vz: { sun: sunHeight(sun, st.now) },
           at: gold.set, row: 'Golden hour' };   // a time: a row on the calendar's timeline when it's there
};

S.daylight = function (st) {
  if (!st.pos) return null;
  var h = hour(st.now);
  if (h < 6 || h >= 12) return null;
  var day = function (k) { return sky.daylightMs(st.now + k * 86400000, st.pos.lat, st.pos.lon); };
  var y = day(-1), t = day(0), n = day(1);
  if (y == null || t == null || n == null) return null;
  var hm = function (ms) { return Math.floor(ms / 3600000) + 'h ' + Math.round(ms % 3600000 / 60000) + 'm'; };
  var sol = sky.solstice(st.now);
  if (sol) {
    var shortest = (sol === 'december') === (st.pos.lat >= 0);
    return { title: (shortest ? 'Shortest' : 'Longest') + ' day of the year', body: hm(t) + ' of daylight' + (shortest ? '. Longer from tomorrow' : ''),
             icon: ICON.SUNRISE, type: 'sky', score: 5 };
  }
  var d = Math.round((t - y) / 1000), mm = Math.floor(Math.abs(d) / 60), ss = Math.abs(d) % 60;
  return { title: hm(t) + ' of daylight', body: (d >= 0 ? '+' : '-') + (mm ? mm + 'm ' : '') + ss + 's on yesterday', icon: ICON.SUNRISE, type: 'sky',
           score: d > 0 ? 2 : 1 };
};

S.clocks = function (st) {
  var c = sky.clockChange(st.now, 7);
  if (!c) return null;
  var when = c.days <= 1 ? 'tonight' : dayName(c.at);
  return { title: 'Clocks go ' + (c.dir > 0 ? 'forward ' : 'back ') + when, body: c.hours + ' hour' + (c.hours === 1 ? '' : 's') +
           (c.dir > 0 ? ': an hour less sleep' : ': an extra hour of sleep'), icon: ICON.CLOCK, type: 'clocks', score: c.days <= 1 ? 6 : c.days <= 3 ? 4 : 2 };
};

S.frost = function (st) {
  var w = st.weather, h = hour(st.now);
  if (!w || w.lowTomorrow == null || h < 16) return null;
  if (celsius(w.lowTomorrow, st.imperial) > 0) return null;
  if (celsius(w.low, st.imperial) <= -3 && celsius(w.lowTomorrow, st.imperial) > -8) return null;   // nothing new where it's always below
  return { title: 'Frost tonight', body: 'Down to ' + w.lowTomorrow + '°: scrape the car in the morning, bring plants in', icon: ICON.SNOW,
           type: 'cold', score: 5 };
};

S.wind = function (st) {
  var g = st.weather && st.weather.gustPeak;
  if (!g || g.v < (st.imperial ? 37 : 60)) return null;
  return { title: 'Gusts to ' + g.v + (st.imperial ? ' mph' : ' km/h'), body: 'Strongest around ' + clock(g.at, st.twelve), icon: ICON.WIND, type: 'wind',
           score: g.v >= (st.imperial ? 50 : 80) ? 7 : 6 };
};

S.snow = function (st) {
  var w = st.weather, h = hour(st.now);
  if (!w || w.snowTomorrow == null || h < 15) return null;
  var amt = w.snowTomorrow;   // inches with imperial units, else cm
  if (amt < (st.imperial ? 2 : 5)) return null;
  return { title: 'Snow tomorrow', body: (Math.round(amt * 10) / 10) + (st.imperial ? ' in' : ' cm') + ' expected', icon: ICON.SNOW, type: 'cold', score: 6 };
};

S.uv = function (st) {
  var w = st.weather, h = hour(st.now);
  if (!w || w.uv == null || w.uv < 6 || h < 9 || h >= 16) return null;
  return { title: 'UV ' + w.uv + ' today', body: 'Sunscreen if you\'re out; strongest 11 to 3', icon: ICON.SUN, type: 'sun', score: outside(st) ? 6 : 4 };
};

S.parked = function (st) {
  // The way back to it, for when you've walked off from it: at home or at work you're not looking for it.
  var p = st.car;
  if (!p || !st.pos || st.settled || st.ctx === CTX.HOME || st.ctx === CTX.DESK || st.now - p.at > 12 * 3600000 || st.ctx === CTX.DRIVE) return null;
  var d = geo.distance(st.pos, p.pos);
  if (d < 120 || d > 3000) return null;
  return { title: 'Your car', body: km(d, st.imperial) + ' ' + dir8(geo.bearing(st.pos, p.pos)) + ' · ' + Math.max(1, Math.round(d / 80)) + ' min walk',
           icon: ICON.CAR, type: 'car', score: st.ctx === CTX.WALK ? 6 : 4 };
};

S.battery = function (st) {
  var b = st.watchBatt, h = hour(st.now);
  if (b == null) return null;
  if (b <= 10) return { title: 'Watch battery ' + b + '%', body: 'Charge it soon', icon: ICON.BATTERY, type: 'device', score: 7 };
  if (b <= 25 && h >= 19) return { title: 'Charge your watch', body: b + '% left: it may not last the night', icon: ICON.BATTERY, type: 'device', score: 6 };
  return null;
};

S.steps = function (st) {
  var goal = st.stepGoal || 8000, h = hour(st.now);
  if (!st.steps || h < 18 || h >= 21 || st.steps >= goal * 0.8) return null;
  var left = goal - st.steps;
  return { title: String(left).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + ' steps to ' + Math.round(goal / 1000) + 'k',
           body: 'About ' + Math.max(5, Math.round(left / 110 / 5) * 5) + ' min of walking', icon: ICON.STEPS, type: 'health', score: 4 };
};

S.birthday = function (st) {
  var today = ymd(st.now);
  var e = (st.events || []).filter(function (x) { return /birthday|\bbday\b/i.test(x.title) && ymd(x.start) === today; })[0];
  if (!e) return null;
  return { title: e.title.replace(/\s*\(.*\)$/, ''), body: 'Today', icon: ICON.GIFT, type: 'social', score: 7 };
};

// A flight in the calendar: the word, the plane, or a flight number (UA123, or BA 117 to ...).
function isFlight(t) { return /✈|\b(flight|flying|fly to)\b/i.test(t) || /\b[A-Z]{2}\d{2,4}\b|\b[A-Z]{2} \d{2,4}\b.*(\bto\b|→)/.test(t); }
S.trip = function (st) {
  var e = (st.events || []).filter(function (x) { return isFlight(x.title) && x.start > st.now && x.start - st.now < 72 * 3600000; })[0];
  if (!e) return null;
  var hrs = (e.start - st.now) / 3600000;
  var code = (/\b([A-Z]{2})\s?(\d{2,4})\b/.exec(e.title) || [])[0];
  if (hrs <= 24) return { title: 'Check in' + (code ? ': ' + code : ''), body: e.title + ' · ' + dayName(e.start).slice(0, 3) + ' ' + clock(e.start, st.twelve),
                          icon: ICON.FLIGHT, type: 'travel', score: hrs <= 5 ? 8 : 7 };
  return { title: 'Flight in ' + Math.round(hrs / 24) + ' days', body: e.title + ' · ' + dayName(e.start) + ' ' + clock(e.start, st.twelve),
           icon: ICON.FLIGHT, type: 'travel', score: 4 };
};

S.bedtime = function (st) {
  var h = hour(st.now);
  if (h < 20.5 || h >= 23.75) return null;
  var tomorrow = new Date(st.now); tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(4, 0, 0, 0);
  var e = (st.events || []).filter(function (x) {
    return x.start >= tomorrow.getTime() && new Date(x.start).getHours() < 10 && x.end - x.start < 12 * 3600000;
  }).sort(function (a, b) { return a.start - b.start; })[0];
  if (!e) return null;
  var bed = e.start - 3600000 - 8 * 3600000;
  if (bed < st.now - 30 * 60000) return null;
  // A time, really: small on the screen ("10:50pm" / "Bedtime"), the reason one line under it.
  return { title: 'Bed by ' + clock(bed, st.twelve), body: '8 h before ' + e.title + ' at ' + clock(e.start, st.twelve),
           glance: { value: clock(bed, st.twelve), label: 'Bedtime' },
           icon: ICON.SLEEP, type: 'sleep', score: bed - st.now < 3600000 ? 5 : 4, at: bed, row: 'Bed',
           vz: { ring: 1 - Math.min(1, Math.max(0, bed - st.now) / (2 * 3600000)), approach: { fill: 1 - Math.min(1, Math.max(0, bed - st.now) / (3 * 3600000)) } } };
};

S.nearby = function (st) {
  var list = st.net('nearby');
  var p = list && list.filter(function (x) { return x.m <= 350; })[0];
  if (!p) return null;
  var text = p.text.length > 110 ? p.text.slice(0, 107).replace(/\s+\S*$/, '') + '…' : p.text;
  return { title: p.title, body: text + ' · ' + km(p.m, st.imperial) + ' ' + dir8(p.dir), icon: ICON.PIN, type: 'nearby',
           score: st.here && st.home && st.here.cc !== st.home.cc ? 6 : 5 };
};

// All signals that have something to say now, as { key, title, body, icon, type, score }.
// How high the sun is, 0 (on the horizon) to 1 (noon), for the sun card's margin.
function sunHeight(sun, now) {
  var f = (now - sun.rise) / Math.max(1, sun.set - sun.rise);
  return f <= 0 || f >= 1 ? 0 : Math.sin(Math.PI * f);
}

// A calendar day, for saying which night a sky card is about.
function dayKey(t) { var d = new Date(t); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }

function collect(st) {
  var out = [];
  KEYS.forEach(function (k) {
    var c = null;
    try { c = S[k](st); } catch (e) { c = null; }
    if (c && c.title) { c.key = k; out.push(c); }
  });
  return out;
}

module.exports = { collect: collect, KEYS: KEYS, dir8: dir8, isFlight: isFlight, _S: S };
