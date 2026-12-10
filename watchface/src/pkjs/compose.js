// Cards for a context, then packed into the watch's 2×4 grid. Pure: runs in Node tests.
// The AI agent may add cards, but never positions: the packer owns geometry.
var text = require('./text');
var P = require('./protocol');
var CTX = P.CTX, SIZE = P.SIZE, KIND = P.KIND, ICON = P.ICON, COLOR = P.COLOR;

var ID = { WEATHER: 1, NEXT: 2, AGENDA: 3, RUN: 4, MAP: 5, VENUE: 6, ORDER: 7, SKI_COND: 8, LIFTS: 9,
           STEPS: 11, TRIP: 12, TRIP_WX: 13, INSIGHT: 14, NAV: 15, AGENT: 20, FEED: 30 };

// ---- formatting ------------------------------------------------------------------
function clock(ms, twelve) {
  var d = new Date(ms), h = d.getHours(), m = d.getMinutes();
  var mm = (m < 10 ? '0' : '') + m;
  if (!twelve) return (h < 10 ? '0' : '') + h + ':' + mm;
  var ap = h >= 12 ? 'pm' : 'am';
  h = h % 12; if (h === 0) h = 12;
  return h + (m ? ':' + mm : '') + ap;
}

function until(ms, now) {
  var min = Math.round((ms - now) / 60000);
  if (min <= 0) return 'now';
  if (min < 60) return 'in ' + min + ' min';
  var h = Math.floor(min / 60), r = min % 60;
  return 'in ' + h + 'h' + (r ? ' ' + r + 'm' : '');
}

function dist(m, imperial) {
  if (imperial) { var mi = m / 1609.34; return (mi < 10 ? mi.toFixed(2) : mi.toFixed(1)) + ' mi'; }
  return m < 1000 ? Math.round(m) + ' m' : (m / 1000).toFixed(2) + ' km';
}

function duration(ms) {
  var s = Math.max(0, Math.round(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  return h ? h + ':' + pad(m) + ':' + pad(sec) : m + ':' + pad(sec);
}

function pace(distM, ms, imperial) {
  if (!distM || distM < 50) return '--';
  var unit = imperial ? 1609.34 : 1000;
  var secPer = ms / 1000 / (distM / unit);
  if (!isFinite(secPer) || secPer > 3600) return '--';
  var m = Math.floor(secPer / 60), s = Math.round(secPer % 60);
  if (s === 60) { m++; s = 0; }
  return m + ':' + (s < 10 ? '0' : '') + s;
}

function speedText(ms, imperial) {
  if (ms == null) return '';
  return imperial ? Math.round(ms * 2.23694) + ' mph' : Math.round(ms * 3.6) + ' km/h';
}

function deg(t) { return t == null ? '--' : t + '°'; }

function trim(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

function items(pairs) {
  return pairs.map(function (p) { return trim(p[0], 30) + '\t' + trim(p[1], 30); }).join('\n');
}

// ---- cards -----------------------------------------------------------------------
// No street addresses on the watch (text.js): the place's name is enough.
function card(o) {
  return {
    id: o.id, kind: o.kind || KIND.TEXT, size: o.size, icon: o.icon || 0, color: o.color || COLOR.cerulean,
    title: trim(text.noAddress(o.title), 31), body: trim(text.noAddress(o.body), 255), items: trim(o.items || '', 199),
    value: o.value == null ? -1 : o.value, prio: o.prio || 0, fallback: o.fallback || null
  };
}

function weatherCard(w, size) {
  if (!w) return null;
  var extra = [];
  if (w.high != null) extra.push('H ' + w.high + '° L ' + w.low + '°');
  var pop = w.hours && w.hours[1] && w.hours[1].pop;
  if (pop != null && pop >= 20) extra.push(pop + '% rain');
  else if (w.wind) extra.push('wind ' + w.wind);
  if (size === SIZE.Q || size === SIZE.T)
    return card({ id: ID.WEATHER, size: size, icon: w.icon, color: COLOR.cerulean, title: w.text, body: deg(w.temp), prio: 3 });
  return card({ id: ID.WEATHER, size: SIZE.S, icon: w.icon, color: COLOR.cerulean,
                title: deg(w.temp) + ' ' + w.text, body: extra.join(' · '), prio: 3, fallback: SIZE.T });
}

function nextEventCard(events, now, twelve) {
  var e = events && events[0];
  if (!e) return null;
  var live = e.start <= now;
  var title = live ? 'Now · until ' + clock(e.end, twelve) : 'Next · ' + until(e.start, now);
  return card({ id: ID.NEXT, size: SIZE.S, icon: ICON.CALENDAR, color: COLOR.folly, title: title,
                body: e.title + (text.placeName(e.location) ? ' · ' + text.placeName(e.location) : ''), prio: 9 });
}

function agendaCard(events, now, twelve) {
  var list = (events || []).slice(0, 5);
  if (!list.length) return card({ id: ID.AGENDA, size: SIZE.S, icon: ICON.CALENDAR, color: COLOR.purple, title: 'Today', body: 'No more meetings', prio: 5 });
  return card({ id: ID.AGENDA, kind: KIND.LIST, size: SIZE.L, icon: ICON.CALENDAR, color: COLOR.purple, title: 'Later today',
                items: items(list.map(function (e) { return [e.title, clock(e.start, twelve)]; })), prio: 7, fallback: SIZE.M });
}

function noMeetings(workEnd, now, twelve) {
  var endAt = new Date(now); endAt.setHours(workEnd || 17, 0, 0, 0);
  return card({ id: ID.AGENDA, size: SIZE.S, icon: ICON.CALENDAR, color: COLOR.purple, title: 'No meetings left',
                body: endAt.getTime() > now ? 'Clear until ' + clock(endAt.getTime(), twelve) : 'Clear for today', prio: 9 });
}

function agentCards(list, color) {
  return (list || []).slice(0, 2).map(function (a, i) {
    var size = a.size === 'L' ? SIZE.L : a.size === 'S' ? SIZE.S : SIZE.M;
    var icon = ICON[(a.icon || 'SPARK').toUpperCase()] || ICON.SPARK;
    return card({ id: ID.AGENT + i, size: size, icon: icon, color: color || COLOR.yellow, title: a.title, body: a.body, prio: 4 - i, fallback: SIZE.S });
  });
}

// Picked-for-you cards (feed.js): sized to what they say; the packer may grow or shrink them.
function feedCards(list, color, prio) {
  return (list || []).map(function (f, i) {
    var n = String(f.body || '').length;
    var size = n <= 34 ? SIZE.S : n <= 100 ? SIZE.M : SIZE.L;
    return card({ id: ID.FEED + i, size: size, icon: ICON[String(f.icon || 'spark').toUpperCase()] || ICON.SPARK,
                  color: color || COLOR.yellow, title: f.title, body: f.body, prio: (prio || 4) - i * 0.5, fallback: SIZE.S });
  });
}

function insightCard(ins) {
  if (!ins) return null;
  return card({ id: ID.INSIGHT, size: SIZE.S, icon: ICON[String(ins.icon).toUpperCase()] || ICON.SPARK, color: COLOR.yellow,
                title: ins.title, body: ins.body, prio: 4 });
}

function mapCard(m, size, color, prio) {
  if (!m) return null;
  return card({ id: ID.MAP, kind: KIND.MAP, size: size, icon: ICON.PIN, color: color, title: m.title || '', body: m.body || '',
                value: m.picture ? -3 : m.overview ? -2 : m.heading == null ? -1 : Math.round(m.heading), prio: prio || 6, fallback: size === SIZE.FULL ? null : SIZE.M });
}

// Where you're going next: the whole route on a little map, with when to leave and how long it takes.
function tripCard(trip, map, now, twelve) {
  if (!trip || !trip.route || !map) return null;
  var r = trip.route, min = Math.max(1, Math.round(r.durationS / 60));
  var delay = Math.round((r.durationS - r.typicalS) / 60);
  var leave = trip.leave;
  if (trip.arrive) leave = Math.min(leave, trip.arrive - r.durationS * 1000 - 5 * 60000);
  var when = leave - now < 2 * 60000 ? 'leave now' : 'leave ' + clock(leave, twelve);
  var body = min + ' min' + (!r.traffic ? '' : delay >= 2 ? ' · +' + delay + ' traffic' : ' · clear');
  return mapCard({ title: trim(trip.label || (trip.dest && trip.dest.name) || 'Trip', 14) + ' · ' + when, body: body, overview: true, picture: !!map.picture },
                 SIZE.M, COLOR.folly, 8);
}

function hourLabel(ms, twelve) {
  var d = new Date(ms + 30 * 60000);   // the hour you'll mostly be out in
  d.setMinutes(0, 0, 0);
  return clock(d.getTime(), twelve);
}

// What it will be like at the hour you're out.
function tripWeatherCard(h, trip, sunsetMs, now, twelve, imp) {
  if (!h) return null;
  var parts = [deg(h.temp) + (h.feels != null && h.feels !== h.temp ? ', feels ' + h.feels + '°' : '')];
  var rain = h.pop != null && h.pop >= 10 ? ' · ' + h.pop + '%' : '';
  if (h.wind != null && h.wind >= (imp ? 8 : 12)) parts.push(h.wind + (imp ? 'mph' : 'km/h'));
  var back = trip.leave + ((trip.route && trip.route.durationS) || 1800) * 2000 + 15 * 60000;
  if (sunsetMs && sunsetMs > trip.leave - 3600000 && sunsetMs < back) parts.push('dark ' + clock(sunsetMs, twelve));
  return card({ id: ID.TRIP_WX, kind: KIND.TEXT, size: SIZE.S, icon: h.icon, color: COLOR.cerulean,
                title: h.text + ' ' + hourLabel(trip.leave, twelve) + rain, body: parts.join(' · '), prio: 7 });
}

// ---- per context ---------------------------------------------------------------------
function build(d) {
  var now = d.now, twelve = d.twelveHour, imp = d.imperial;
  var cards = [];
  function add(c) { if (c) cards.push(c); }
  var upcoming = (d.events || []).filter(function (e) { return e.end > now; });

  switch (d.ctx) {
    case CTX.DESK: {
      // Shift-long blocks ("Work") and tomorrow's events are background, not news.
      var eod = new Date(now); eod.setHours(23, 59, 59, 999);
      var real = upcoming.filter(function (e) { return e.end - e.start < 4 * 3600000 && e.start <= eod.getTime(); });
      var trip = tripCard(d.trip, d.map, now, twelve);
      if (real.length) add(nextEventCard(real, now, twelve));
      if (!trip) add(real.length ? agendaCard(real.slice(1), now, twelve) : noMeetings(d.workEnd, now, twelve));
      else if (!real.length) add(noMeetings(d.workEnd, now, twelve));
      add(trip);
      if (d.trip) add(tripWeatherCard(d.tripWeather, d.trip, d.sunsetMs, now, twelve, imp));
      add(insightCard(d.insight));
      agentCards(d.agent, COLOR.purple).forEach(add);
      feedCards(d.feed, COLOR.purple, 3).forEach(add);
      break;
    }

    case CTX.RUN: {
      var r = d.run || {};
      var el = r.startedAt ? now - r.startedAt : 0;
      add(card({ id: ID.RUN, kind: KIND.METRICS, size: SIZE.M, icon: ICON.RUN, color: COLOR.green, title: 'Run',
                 items: items([['time', duration(el)], ['distance', dist(r.distM || 0, imp)],
                               ['pace /' + (imp ? 'mi' : 'km'), pace(r.distM, el, imp)], ['cadence', (d.cadence || 0) + ' spm']]),
                 prio: 10, fallback: SIZE.S }));
      add(mapCard(d.map, SIZE.M, COLOR.green, 8));
      break;
    }

    case CTX.WALK:
      add(card({ id: ID.STEPS, kind: KIND.METRICS, size: SIZE.S, icon: ICON.STEPS, color: COLOR.jaeger,
                 items: items([['steps today', String(d.steps || 0)], ['cadence', (d.cadence || 0) + ' spm']]), prio: 6 }));
      add(weatherCard(d.weather, SIZE.S));
      add(nextEventCard(upcoming, now, twelve));
      agentCards(d.agent, COLOR.jaeger).forEach(add);
      feedCards(d.feed, COLOR.jaeger, 3).forEach(add);
      break;

    case CTX.DRIVE: {
      // The driving view: turn-by-turn and the moving map arrive as NAV messages (drive.js);
      // this card only says where you're going.
      if (d.drive) {
        add(card({ id: ID.NAV, kind: KIND.NAV, size: SIZE.FULL, icon: ICON.CAR, color: P.CTX_COLOR[CTX.DRIVE],
                   title: d.drive.to || '', prio: 10 }));
        break;
      }
      var m = d.map ? Object.assign({}, d.map) : { title: 'Driving' };
      if (!m.body) m.body = speedText(d.speed, imp);
      add(mapCard(m, SIZE.FULL, P.CTX_COLOR[CTX.DRIVE], 10));
      break;
    }

    case CTX.SKI: {
      var s = d.ski || {}, w = d.weather || {};
      var snowUnit = imp ? '"' : ' cm';
      var newSnow = w.snow24 != null ? (Math.round(w.snow24 * 10) / 10) + snowUnit : '--';
      add(card({ id: ID.SKI_COND, kind: KIND.METRICS, size: SIZE.S, icon: ICON.SNOW, color: COLOR.picton,
                 items: items([[w.text || 'now', deg(w.temp)], ['new snow', newSnow]]), prio: 9 }));
      var moving = d.speed != null && d.speed > 2;
      if (moving || !d.agent || !d.agent.length) {
        add(mapCard(d.map || { title: s.name || 'Trail map' }, SIZE.L, COLOR.picton, 8));
      } else {
        agentCards(d.agent, COLOR.picton).forEach(add);
        if (s.lifts && s.lifts.length)
          add(card({ id: ID.LIFTS, kind: KIND.LIST, size: SIZE.S, icon: ICON.LIFT, color: COLOR.picton, title: 'Nearest lift',
                     items: items([[s.lifts[0].name, dist(s.lifts[0].distM, imp)]]), prio: 5 }));
      }
      break;
    }

    case CTX.VENUE: {
      var v = d.venue || {};
      var hrs = v.hoursText || (v.cuisine ? v.cuisine : v.amenity || '');
      add(card({ id: ID.VENUE, size: SIZE.S, icon: ICON.FORK, color: COLOR.orange, title: v.name || 'Here', body: hrs, prio: 10 }));
      if (d.agent && d.agent.length) {
        var a = d.agent[0];
        add(card({ id: ID.ORDER, size: SIZE.L, icon: ICON.SPARK, color: COLOR.orange, title: a.title || 'What to order', body: a.body, prio: 8, fallback: SIZE.M }));
      } else {
        var info = [];
        if (v.cuisine) info.push(['cuisine', v.cuisine]);
        if (v.hours) info.push(['hours', v.hours]);
        if (v.phone) info.push(['phone', v.phone]);
        if (info.length) add(card({ id: ID.ORDER, kind: KIND.LIST, size: SIZE.M, icon: ICON.FORK, color: COLOR.orange, title: 'About', items: items(info), prio: 6 }));
      }
      break;
    }

    case CTX.SLEEP:
      break;

    default: {   // idle / home: the main screen, as configured
      var idle = d.idleCards || 'none';
      var homeTrip = tripCard(d.trip, d.map, now, twelve);
      if (homeTrip) { add(homeTrip); add(tripWeatherCard(d.tripWeather, d.trip, d.sunsetMs, now, twelve, imp)); }
      if (d.linkTrouble) add(insightCard(d.linkTrouble));
      feedCards(d.feed, COLOR.cerulean, 5).forEach(add);
      if (idle === 'weather' || idle === 'both') add(weatherCard(d.weather, SIZE.S));
      if (idle === 'next' || idle === 'both') add(nextEventCard(upcoming.filter(function (e) { return e.start - now < 3 * 3600000; }), now, twelve));
      break;
    }
  }
  return cards;
}

// ---- packing -------------------------------------------------------------------------
var UNITS = {};
UNITS[SIZE.T] = [1, 1]; UNITS[SIZE.Q] = [1, 2]; UNITS[SIZE.S] = [2, 1]; UNITS[SIZE.M] = [2, 2];
UNITS[SIZE.L] = [2, 3]; UNITS[SIZE.V3] = [1, 3]; UNITS[SIZE.V4] = [1, 4];
var SHRINK = {};
SHRINK[SIZE.L] = [SIZE.M, SIZE.S]; SHRINK[SIZE.M] = [SIZE.S]; SHRINK[SIZE.V4] = [SIZE.V3, SIZE.Q, SIZE.T];
SHRINK[SIZE.V3] = [SIZE.Q, SIZE.T]; SHRINK[SIZE.Q] = [SIZE.T]; SHRINK[SIZE.S] = [SIZE.T];

function pack(cards) {
  var sorted = cards.slice().sort(function (a, b) { return b.prio - a.prio; });
  var full = sorted.filter(function (c) { return c.size === SIZE.FULL; })[0];
  if (full) { full.col = 0; full.row = 0; return [full]; }
  var grid = [[0, 0], [0, 0], [0, 0], [0, 0]];
  function fits(cols, rows, c, r) {
    if (c + cols > 2 || r + rows > 4) return false;
    for (var y = r; y < r + rows; y++) for (var x = c; x < c + cols; x++) if (grid[y][x]) return false;
    return true;
  }
  function take(cols, rows, c, r) { for (var y = r; y < r + rows; y++) for (var x = c; x < c + cols; x++) grid[y][x] = 1; }
  var placed = [];
  sorted.forEach(function (c) {
    var sizes = [c.size].concat(SHRINK[c.size] || []);
    for (var i = 0; i < sizes.length; i++) {
      var u = UNITS[sizes[i]];
      for (var r = 0; r < 4; r++) for (var col = 0; col < 2; col++) {
        if (fits(u[0], u[1], col, r)) {
          take(u[0], u[1], col, r);
          c.size = sizes[i]; c.col = col; c.row = r;
          placed.push(c);
          return;
        }
      }
    }
  });
  grow(placed, grid);
  // Show in reading order (top to bottom), which is also the rail icon order.
  placed.sort(function (a, b) { return a.row - b.row || a.col - b.col; });
  return placed;
}

// About how many characters of body each size shows (Gothic 18 on the round face's mandorla).
var ROOM = {};
ROOM[SIZE.T] = 10; ROOM[SIZE.Q] = 30; ROOM[SIZE.S] = 24; ROOM[SIZE.M] = 75; ROOM[SIZE.L] = 150; ROOM[SIZE.V3] = 50; ROOM[SIZE.V4] = 70;

function demand(c) {
  if (c.kind === KIND.MAP || c.kind === KIND.METRICS) return 0;
  var n = String(c.body || '').length + String(c.items || '').length;
  return n / (ROOM[c.size] || 24);
}

// Bigger shapes a card can take, and which way: [size, cols, rows, dCol, dRow] (d: where it starts).
var GROW = {};
GROW[SIZE.S] = [[SIZE.M, 2, 2, 0, 0], [SIZE.M, 2, 2, 0, -1]];
GROW[SIZE.M] = [[SIZE.L, 2, 3, 0, 0], [SIZE.L, 2, 3, 0, -1]];
GROW[SIZE.T] = [[SIZE.Q, 1, 2, 0, 0], [SIZE.Q, 1, 2, 0, -1], [SIZE.S, 2, 1, 0, 0], [SIZE.S, 2, 1, -1, 0]];
GROW[SIZE.Q] = [[SIZE.M, 2, 2, 0, 0], [SIZE.M, 2, 2, -1, 0], [SIZE.V3, 1, 3, 0, 0], [SIZE.V3, 1, 3, 0, -1]];
GROW[SIZE.V3] = [[SIZE.L, 2, 3, 0, 0], [SIZE.L, 2, 3, -1, 0], [SIZE.V4, 1, 4, 0, -1], [SIZE.V4, 1, 4, 0, 0]];

// Fill blank space: cards that have more to say than fits take the empty cells next to them, the
// most cut-off first. Cards that already fit stay as they are (a big empty card helps no one).
function grow(placed, grid) {
  function cellsFree(c0, r0, cols, rows, self) {
    if (c0 < 0 || r0 < 0 || c0 + cols > 2 || r0 + rows > 4) return false;
    for (var y = r0; y < r0 + rows; y++) for (var x = c0; x < c0 + cols; x++) {
      var mine = x >= self.col && x < self.col + UNITS[self.size][0] && y >= self.row && y < self.row + UNITS[self.size][1];
      if (grid[y][x] && !mine) return false;
    }
    return true;
  }
  function set(c, v) { var u = UNITS[c.size]; for (var y = c.row; y < c.row + u[1]; y++) for (var x = c.col; x < c.col + u[0]; x++) grid[y][x] = v; }
  for (var round = 0; round < 6; round++) {
    var order = placed.slice().sort(function (a, b) { return demand(b) - demand(a) || b.prio - a.prio; });
    var grew = false;
    for (var i = 0; i < order.length && !grew; i++) {
      var c = order[i], opts = demand(c) > 1 ? GROW[c.size] || [] : [];
      for (var k = 0; k < opts.length; k++) {
        var o = opts[k], col = c.col + o[3], row = c.row + o[4];
        if (!cellsFree(col, row, o[1], o[2], c)) continue;
        set(c, 0);
        c.size = o[0]; c.col = col; c.row = row;
        set(c, 1);
        grew = true;
        break;
      }
    }
    if (!grew) break;
  }
}

function compose(d) {
  var cards = pack(build(d));
  return { ctx: d.ctx, railColor: P.CTX_COLOR[d.ctx] || COLOR.cerulean, cards: cards };
}

module.exports = { compose: compose, build: build, pack: pack, ID: ID, tripCard: tripCard, feedCards: feedCards, fmt: { clock: clock, until: until, dist: dist, duration: duration, pace: pace } };
