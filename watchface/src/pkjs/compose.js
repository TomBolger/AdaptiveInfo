// Cards for a context, then packed into the watch's 2×4 grid. Pure: runs in Node tests.
// The AI agent may add cards, but never positions: the packer owns geometry.
var text = require('./text');
var life = require('./life');
var P = require('./protocol');
var packer = require('./pack');
var composer = require('./composer');
var fit = require('./fit');
var privacy = require('./privacy');
var relevance = require('./relevance');
var CTX = P.CTX, SIZE = P.SIZE, KIND = P.KIND, ICON = P.ICON, COLOR = P.COLOR;

var ID = { WEATHER: 1, NEXT: 2, AGENDA: 3, RUN: 4, MAP: 5, VENUE: 6, ORDER: 7, SKI_COND: 8, LIFTS: 9,
           STEPS: 11, TRIP: 12, TRIP_WX: 13, INSIGHT: 14, NAV: 15, AGENT: 20, FEED: 30, SIGNAL: 40, KNOW: 60 };

// ---- formatting ------------------------------------------------------------------
function clock(ms, twelve) {
  var d = new Date(ms), h = d.getHours(), m = d.getMinutes();
  var mm = (m < 10 ? '0' : '') + m;
  if (!twelve) return (h < 10 ? '0' : '') + h + ':' + mm;
  var ap = h >= 12 ? 'pm' : 'am';
  h = h % 12; if (h === 0) h = 12;
  return h + (m ? ':' + mm : '') + ap;
}

// How countdowns tick (the battery profile): 'exact', 'steps' or 'coarse'.
var countdown = 'steps';
function setCountdown(mode) { countdown = mode === 'exact' || mode === 'coarse' ? mode : 'steps'; }

var twelveNow = false;   // the clock's format, for "tomorrow 9am" (set by build)
var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function dayStart(ms) { var d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); }
// "" today, else "tomorrow" or the weekday: a countdown to another day reads as today's.
function dayWord(ms, now) {
  var n = Math.round((dayStart(ms) - dayStart(now)) / 86400000);
  return n <= 0 ? '' : n === 1 ? 'tomorrow' : DAYS[new Date(ms).getDay()];
}

function until(ms, now) {
  var min = Math.round((ms - now) / 60000);
  if (min <= 0) return 'now';
  var day = dayWord(ms, now);
  if (day) return day + ' ' + clock(ms, twelveNow);
  // Every minute only when it's close; further off, steps of 5 and then 15 minutes. Each new
  // number is a new layout for the watch to draw, so a countdown an hour away needn't tick.
  var near = countdown === 'coarse' ? 5 : 20;
  if (countdown !== 'exact' && min >= near) min = min < 60 ? Math.round(min / 5) * 5 : Math.round(min / 15) * 15;
  if (min < 60) return 'in ' + min + ' min';
  var h = Math.floor(min / 60), r = min % 60;
  return 'in ' + h + 'h' + (r ? ' ' + r + 'm' : '');
}

// The same, short enough for a half-width card's big value: "now", "45m", "2h 15".
function untilShort(ms, now) {
  var t = until(ms, now);
  if (t === 'now') return t;
  if (dayWord(ms, now)) return dayWord(ms, now) === 'tomorrow' ? 'tmrw' : dayWord(ms, now);
  return t.replace(/^in /, '').replace(' min', 'm').replace(/h (\d+)m$/, 'h $1');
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
    value: o.value == null ? -1 : o.value, prio: o.prio || 0, fallback: o.fallback || null, type: o.type || '', rate: o.rate || '',
    photo: o.photo ? 1 : 0, vz: o.vz || null, oneRow: !!o.oneRow   // values that read whole in a row, not prose
  };
}

// ---- usefulness ----------------------------------------------------------------------
// Every card carries a usefulness score, 0-10, in `prio`: the packer places the most useful first
// and gives it the most room, and on the main screen a set where nothing scores CALM_BELOW or more
// is shown as one card under a bigger clock. Fixed kinds score here; the agent scores its own
// picks (ideas.js).
//   10  the thing you are doing (a run, a drive, the place you're in)
//    9  a meeting within the hour
//  7-8  a trip to leave for; rain on its way; an event within 3 hours
//  5-7  the weather (higher when it changes your plans), the agent's good picks
//  1-4  filler: ideas that would be nice, news
var CALM_BELOW = 6;

function weatherScore(w, now) {
  if (!w) return 0;
  var s = 5.5;   // the sky at a glance: above far-off events, still a calm screen alone
  var soon = (w.hours || []).slice(1, 7);
  var wetNow = w.wx >= P.WX.LIGHT_RAIN && w.wx <= P.WX.RAIN_SNOW;
  var wetSoon = soon.some(function (h) { return (h.pop || 0) >= 50 || (h.wx >= P.WX.LIGHT_RAIN && h.wx <= P.WX.RAIN_SNOW); });
  if (wetSoon && !wetNow) s += 2;          // rain on its way: take a coat
  else if (wetNow) s += 1;
  var c = w.imperial ? (w.feels - 32) * 5 / 9 : w.feels;
  if (c >= 32 || c <= -8) s += 1;          // dangerous heat or cold
  var hr = new Date(now).getHours();
  if (hr >= 6 && hr < 10) s += 1;          // getting dressed
  var temps = soon.map(function (h) { return h.temp; }).filter(function (t) { return t != null; });
  if (temps.length && Math.max.apply(null, temps) - Math.min.apply(null, temps) >= (w.imperial ? 12 : 7)) s += 1;   // a big swing
  return Math.min(s, 8.5);
}

// An event matters as it nears: on now or within the hour, urgent; later today, less and less;
// another day, background (first thing tomorrow, in the evening, a little more).
// A shift-long block ("Work" 9 to 5) is where you are, not something coming up: background.
function block(e) { return e.end - e.start >= 4 * 3600000; }

function eventScore(e, now) {
  if (!e) return 0;
  var away = e.start - now;
  if (block(e)) return e.start <= now ? 2 : away < 3600000 ? 5 : 3;
  if (e.start <= now || away < 3600000) return 9;
  if (dayWord(e.start, now)) {
    var early = new Date(e.start).getHours() < 11 && new Date(now).getHours() >= 18;
    return early ? 4 : 2.5;
  }
  return away < 3 * 3600000 ? 7 : away < 6 * 3600000 ? 5 : 3.5;
}

function hourText(ms, twelve) {
  var h = new Date(ms).getHours();
  if (!twelve) return String(h);
  return (h % 12 || 12) + (h < 12 ? 'a' : 'p');
}

// The next hours for the hourly card: one line each, "label\ttemp condition moon" (moon: the
// moon's elongation at night, else -1).
function hourItems(w, now, twelve) {
  var hrs = (w.hours || []).filter(function (h) { return h.t > now - 1800000; });
  var out = [['Now', [w.temp, w.wx != null ? w.wx : P.WX.GENERIC, w.moon != null ? w.moon : -1].join(' ')]];
  hrs.forEach(function (h) {
    if (h.t <= now + 1200000 || out.length >= 8) return;
    out.push([hourText(h.t, twelve), [h.temp, h.wx != null ? h.wx : P.WX.GENERIC, h.moon != null ? h.moon : -1].join(' ')]);
  });
  return out;
}

// What the next hours hold worth a word: rain starting or stopping, else the high and low.
function weatherNote(w, now, twelve) {
  var wet = function (h) { return (h.pop || 0) >= 50 || (h.wx >= P.WX.LIGHT_RAIN && h.wx <= P.WX.RAIN_SNOW); };
  var hrs = (w.hours || []).filter(function (h) { return h.t > now; }).slice(0, 8);
  var nowWet = w.wx >= P.WX.LIGHT_RAIN && w.wx <= P.WX.RAIN_SNOW;
  for (var i = 0; i < hrs.length; i++) {
    if (!nowWet && wet(hrs[i])) return (hrs[i].wx >= P.WX.LIGHT_SNOW && hrs[i].wx <= P.WX.HEAVY_SNOW ? 'Snow' : 'Rain') + ' from ' + clock(hrs[i].t, twelve);
    if (nowWet && !wet(hrs[i])) return 'Dry from ' + clock(hrs[i].t, twelve);
  }
  return w.high != null ? 'H ' + w.high + '° L ' + w.low + '°' : '';
}

// The weather. Two cells wide it is the hour-by-hour forecast with the Weather app's icons (the
// moon in its phase on clear nights); in one cell, the temperature and the sky.
function weatherCard(w, size, now, twelve) {
  var c = weatherCard0(w, size, now, twelve);
  if (c) c.vz = { wx: { cond: w.wx != null ? w.wx : P.WX.GENERIC, moon: w.moon != null ? w.moon : -1 } };   // the sky, drawn
  return c;
}
function weatherCard0(w, size, now, twelve) {
  if (!w) return null;
  var score = weatherScore(w, now || Date.now());
  if (size === SIZE.Q || size === SIZE.T)
    return card({ rate: 'weather', id: ID.WEATHER, size: size, icon: w.icon, color: COLOR.cerulean, title: w.text, body: deg(w.temp), prio: score });
  var hrs = w.hours && w.hours.length >= 3 ? hourItems(w, now || Date.now(), twelve) : null;
  var note = weatherNote(w, now || Date.now(), twelve);
  if (hrs && hrs.length >= 3)
    return glanceOf(card({ rate: 'weather', id: ID.WEATHER, kind: KIND.HOURLY, size: size === SIZE.M || size === SIZE.L ? size : SIZE.S, icon: w.icon,
                  color: COLOR.cerulean, title: deg(w.temp) + ' ' + w.text, body: note, items: items(hrs), prio: score,
                  fallback: SIZE.T }), deg(w.temp), w.text);
  var extra = [];
  if (w.high != null) extra.push('H ' + w.high + '° L ' + w.low + '°');
  var pop = w.hours && w.hours[1] && w.hours[1].pop;
  if (pop != null && pop >= 20) extra.push(pop + '% rain');
  else if (w.wind) extra.push('wind ' + w.wind);
  return glanceOf(card({ rate: 'weather', id: ID.WEATHER, size: SIZE.S, icon: w.icon, color: COLOR.cerulean,
                title: deg(w.temp) + ' ' + w.text, body: extra.join(' · '), prio: score, fallback: SIZE.T }), deg(w.temp), w.text);
}

// A card's short form for a half-width cell (pack.js): a value and its label.
function glanceOf(c, value, label) { if (c && value) c.glance = { value: String(value).slice(0, 8), label: trim(label, 31) }; return c; }

function nextEventCard(events, now, twelve) {
  // The next real event, past a block you're in ("Work" all day) unless there's nothing else.
  var e = events && (events.filter(function (x) { return !block(x); })[0] || events[0]);
  if (!e) return null;
  var live = e.start <= now;
  var title = live ? 'Now · until ' + clock(e.end, twelve) : 'Next · ' + until(e.start, now);
  var c = card({ rate: 'next', id: ID.NEXT, size: SIZE.S, icon: ICON.CALENDAR, color: COLOR.folly, title: title,
                body: e.title + (text.placeName(e.location) ? ' · ' + text.placeName(e.location) : ''), prio: eventScore(e, now) });
  // "Zoe Pickup - Roosevelt Elementary" doesn't need its place said twice.
  var place = text.placeName(e.location);
  if (place && norm(e.title).indexOf(norm(place)) >= 0) c.body = e.title;
  if (c.body !== e.title) c.line = e.title;   // in one row, what it is; the place where there's room
  if (!dayWord(e.start, now)) glanceOf(c, live ? 'now' : untilShort(e.start, now), e.title);
  c.vz = eventViz(e, now);
  c.events = [e];   // the timeline it can become (foldTimed)
  return about(c, e);
}

// An event's pictures (viz.js): the margin track fills over the 3 hours before it; the ring round
// its countdown over the last 2, then drains as the event runs.
function eventViz(e, now) {
  var live = e.start <= now;
  var left = (e.start - now) / 3600000;
  return { approach: { fill: live ? 1 : 1 - Math.min(1, left / 3), live: live },
           ring: live ? Math.max(0, 1 - (now - e.start) / Math.max(1, e.end - e.start)) : 1 - Math.min(1, left / 2) };
}

// The calendar's margin: a dot per event row, and where now falls among them, in 32nds of a row
// (above the first dot while the first is still ahead, two hours being a row).
function timelineViz(list, now) {
  var pos, live = 0;
  list.forEach(function (x, i) { if (x.start <= now && x.end > now && i < 8) live |= 1 << i; });
  if (now < list[0].start) pos = -32 * Math.min(1, (list[0].start - now) / 7200000);
  else {
    var k = 0;
    while (k + 1 < list.length && list[k + 1].start <= now) k++;
    var next = list[k + 1] ? list[k + 1].start : list[k].end;
    pos = 32 * k + 32 * Math.min(1, (now - list[k].start) / Math.max(1, next - list[k].start));
  }
  return { timeline: { now: pos, live: live }, approach: eventViz(list[0], now).approach };
}

// What a card is about, so "Dismiss" takes away that one thing (this event, this item) rather than
// every card of its type, and for how long: until the event or the item is over.
function eventKey(e) { return 'event:' + String(e.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40); }
function about(c, e) {
  c.key = eventKey(e);
  c.keyUntil = e.end;
  c.name = e.title;
  c.when = e.start;
  return c;
}

// The calendar event a trip card is taking you to, so the calendar card doesn't say it again:
// the one the trip is for; else one at the trip's place starting around when you'd arrive;
// else the first one with a place that starts between leaving and half an hour after you'd get
// there (a call with no place isn't somewhere you drive to).
function tripEvent(trip, events) {
  if (!trip || !events || !events.length) return null;
  var norm = function (t) { return String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); };
  var name = function (t) { return norm(String(t || '').split(',')[0]); };
  var want = norm(trip.event), to = name(trip.to);
  var arrive = trip.arrive || trip.leave + (trip.route && trip.route.durationS ? trip.route.durationS * 1000 : 0);
  var near = function (e) { return e.start >= trip.leave - 15 * 60000 && e.start <= arrive + 30 * 60000; };
  var hit = want && events.filter(function (e) { return norm(e.title) === want; })[0];
  if (hit) return hit;
  hit = to && events.filter(function (e) {
    var at = name(e.location);
    return near(e) && at && (at.indexOf(to) >= 0 || to.indexOf(at) >= 0);
  })[0];
  return hit || events.filter(function (e) { return near(e) && e.location; })[0] || null;
}

// Your calendar at the desk, in one card: the next event alone, or, with more to come, the next
// one's countdown over the list of them all (two in two rows, up to four in three), so there's
// never a next-event card and a half-empty "later today" card side by side.
function calendarCard(events, now, twelve) {
  var list = (events || []).slice(0, 4);
  if (list.length < 2) return nextEventCard(list, now, twelve);
  var e = list[0], live = e.start <= now;
  var c = card({ rate: 'next', id: ID.NEXT, kind: KIND.LIST, size: list.length <= 2 ? SIZE.M : SIZE.L, icon: ICON.CALENDAR,
                 color: COLOR.folly, title: live ? 'Now · until ' + clock(e.end, twelve) : 'Next · ' + until(e.start, now),
                 items: items(list.map(function (x) { return [x.title, x.start <= now ? 'now' : clock(x.start, twelve)]; })),
                 prio: Math.max(eventScore(e, now), 4 + 0.5 * list.length), fallback: SIZE.M });
  c.also = ['agenda'];
  c.vz = timelineViz(list, now);
  about(c, e);
  c.keys = list.map(eventKey);
  c.name = 'the calendar';
  c.events = list;
  return c;
}

// ---- timed cards join the timeline ----------------------------------------------------------
// When the calendar is on the screen anyway, a card that is really a time today (golden hour, bed,
// a pickup your assistant knows of) becomes a row on its timeline, a line instead of a box of its
// own. Rows still earn their room: the timeline comes in forms that leave the least useful rows
// off (c.subsets, pack.js), so it only grows when they're worth it. An urgent one keeps its own
// card, and the weather is never a row.
var FOLD_BELOW = 7, MAX_ROWS = 6;
function foldTimed(cards, now, twelve) {
  var tl = cards.filter(function (c) { return c.rate === 'next' && c.events && c.events.length; })[0];
  if (!tl) return cards;
  var eod = new Date(now); eod.setHours(23, 59, 59, 999);
  var timed = cards.filter(function (c) {
    return c !== tl && c.at && c.at >= now - 10 * 60000 && c.at <= eod.getTime() && c.rate !== 'weather' && c.rate !== 'tripWeather' &&
      c.rate !== 'sig.alert' && !c.pin && c.prio < FOLD_BELOW && c.kind !== KIND.NAV && c.kind !== KIND.MAP;
  });
  if (!timed.length) return cards;
  var rows = tl.events.map(function (e) { return { title: e.title, start: e.start, end: e.end, prio: eventScore(e, now), event: e }; })
    .concat(timed.map(function (c) { return { title: c.row || c.title, start: c.at, end: c.at, prio: c.prio, card: c }; }))
    .sort(function (a, b) { return a.start - b.start; }).slice(0, MAX_ROWS);
  var folded = timed.filter(function (c) { return rows.some(function (r) { return r.card === c; }); });
  if (!folded.length) return cards;
  return cards.filter(function (x) { return x !== tl && folded.indexOf(x) < 0; }).concat([timelineCard(rows, tl, folded, now, twelve)]);
}

function timelineCard(rows, tl, folded, now, twelve) {
  var itemsOf = function (rs) {
    return items(rs.map(function (r) { return [r.title, r.event && r.start <= now ? 'now' : clock(r.start, twelve)]; }));
  };
  // The countdown in the header is the next event's; with something else first, the header is the day.
  var first = rows[0], lead = tl.events[0];
  var c = Object.assign({}, tl, {
    kind: KIND.LIST, size: rows.length <= 2 ? SIZE.M : SIZE.L, fallback: SIZE.M,
    title: first.event ? tl.title : 'Today · ' + (lead.start <= now ? 'now ' + lead.title : 'next ' + untilShort(lead.start, now)),
    items: itemsOf(rows), body: '', line: '',
    prio: Math.max(tl.prio, Math.max.apply(null, folded.map(function (x) { return x.prio; }))),
    keys: (tl.keys || [tl.key]).concat(folded.map(function (x) { return x.key || x.rate; })).filter(Boolean),
    also: (tl.also || []).concat(folded.map(function (x) { return x.rate; })),
    vz: timelineViz(rows, now), events: null, rows: rows.length
  });
  if (privacy.anyPrivate([tl].concat(folded))) c.priv = true;
  if (rows.length < 2) return c;
  // Shorter timelines: the least useful rows off, one at a time (never the event it counts down to).
  var worth = function (r) { return r.prio + 1; }, total = rows.reduce(function (s, r) { return s + worth(r); }, 0);
  var order = rows.filter(function (r) { return r.event !== lead; }).sort(function (a, b) { return a.prio - b.prio; });
  var subsets = [], keep = rows.slice();
  for (var k = 0; k < order.length && keep.length > 1; k++) {
    keep = keep.filter(function (r) { return r !== order[k]; });
    var got = keep.reduce(function (s, r) { return s + worth(r); }, 0);
    // Starting with the event again, it says the event's countdown again.
    subsets.push({ items: itemsOf(keep), vz: timelineViz(keep, now), info: 0.5 + 0.5 * got / total,
                   title: keep[0].event ? tl.title : c.title, kind: KIND.LIST });
  }
  c.subsets = subsets;
  return c;
}

function noMeetings(workEnd, now, twelve) {
  var endAt = new Date(now); endAt.setHours(workEnd || 17, 0, 0, 0);
  return card({ rate: 'free', id: ID.AGENDA, size: SIZE.S, icon: ICON.CALENDAR, color: COLOR.purple, title: 'No meetings left',
                body: endAt.getTime() > now ? 'Clear until ' + clock(endAt.getTime(), twelve) : 'Clear for today', prio: 9 });
}

function agentCards(list, color) {
  return (list || []).slice(0, 2).map(function (a, i) {
    var size = a.size === 'L' ? SIZE.L : a.size === 'S' ? SIZE.S : SIZE.M;
    var icon = ICON[(a.icon || 'SPARK').toUpperCase()] || ICON.SPARK;
    return card({ rate: 'tips', id: ID.AGENT + i, size: size, icon: icon, color: color || COLOR.yellow, title: a.title, body: a.body, prio: 4 - i, fallback: SIZE.S });
  });
}

// Ideas picked for you (ideas.js): sized to what they say; the packer may grow or shrink them. Their
// usefulness is the agent's own score, less a little elsewhere than home (`cap`). A card with a
// place the face found in Google Maps (index.js adds f.place: { rating, count, km, photo }) is a
// rich card: its photo, its stars and how far, then the agent's words; plain text otherwise.
function stars(info, imperial) {
  if (!info || info.rating == null) return null;
  var n = info.count >= 1000 ? (Math.round(info.count / 100) / 10) + 'k' : String(info.count || '');
  return [String(Math.round(info.rating * 10) / 10), (n ? '(' + n + ')' : '') + (info.km != null && info.showDistance !== false ? ' ' + dist(info.km * 1000, imperial) : '')];
}

function feedCards(list, color, cap, imperial) {
  return (list || []).map(function (f, i) {
    var n = String(f.body || '').length;
    var info = f.found || null, photo = !!(info && info.photo), rows = [];
    var st = info && (f.show || []).indexOf('stars') >= 0 ? stars(info, imperial) : null;
    if (!st && info && info.km != null && (f.show || []).indexOf('distance') >= 0) st = ['', dist(info.km * 1000, imperial)];
    if (st) rows.push(st);
    (f.items || []).forEach(function (r) { rows.push(r); });
    var size = n <= 34 && !rows.length ? SIZE.S : n <= 100 ? SIZE.M : SIZE.L;
    if (photo) size = n > 40 ? SIZE.L : SIZE.M;   // the photo, the title, the stars, and room to say why
    var score = (f.useful || 4) - i * 0.1;
    if (cap != null && score > cap) score = cap;
    var rich = photo || rows.length;
    var c = card({ id: ID.FEED + i, kind: rich ? KIND.RICH : KIND.TEXT, size: size, icon: ICON[String(f.icon || 'spark').toUpperCase()] || ICON.SPARK,
                   color: color || COLOR.yellow, title: f.title, body: f.body, prio: score, fallback: SIZE.S,
                   items: rows.length ? items(rows) : '', value: st && st[0] ? Math.round(Number(st[0]) * 10) : -1, photo: photo });
    c.type = f.type || 'other';
    c.rate = 'idea.' + c.type;
    c.seen = f.seen || null; c.asof = f.asof || null; c.missed = f.missed || 0;
    if (f.spot || f.place) { c.spot = f.spot || null; c.go = true; }
    if (photo) c.photoKey = info.photo;
    return c;
  });
}

function insightCard(ins) {
  if (!ins) return null;
  return card({ rate: 'insight', id: ID.INSIGHT, size: SIZE.S, icon: ICON[String(ins.icon).toUpperCase()] || ICON.SPARK, color: COLOR.yellow,
                title: ins.title, body: ins.body, prio: 4 });
}

function mapCard(m, size, color, prio) {
  if (!m) return null;
  return card({ id: ID.MAP, kind: KIND.MAP, size: size, icon: ICON.PIN, color: color, title: m.title || '', body: m.body || '',
                value: m.area ? -4 : m.picture ? -3 : m.overview ? -2 : m.heading == null ? -1 : Math.round(m.heading), prio: prio || 6, fallback: size === SIZE.FULL ? null : SIZE.M });
}

// Where you're going next: the whole route on a little map, with when to leave and how long it takes.
function tripCard(trip, map, now, twelve) {
  if (!trip || !trip.route || !map) return null;
  var r = trip.route, min = Math.max(1, Math.round(r.durationS / 60));
  var delay = Math.round((r.durationS - r.typicalS) / 60);
  var leave = trip.leave;
  if (trip.arrive) leave = Math.min(leave, trip.arrive - r.durationS * 1000 - 5 * 60000);
  // within the next few hours, so no am/pm: every pixel of the card's words is map taken away
  var at = clock(leave, twelve).replace(/[ap]m$/, '');
  var when = leave - now < 2 * 60000 ? 'leave now' : 'leave ' + (at.indexOf(':') < 0 ? at + ':00' : at);
  var body = min + ' min' + (!r.traffic ? '' : delay >= 2 ? ' · +' + delay + ' traffic' : ' · clear');
  // Time to go is the most useful thing on the watch: the sooner, the more so. It's a picture, so
  // it never goes below two rows and takes a third whenever one is free.
  var toGo = leave - now;
  var prio = toGo < 45 * 60000 ? 10 : toGo < 90 * 60000 ? 9.5 : 8.5;
  var c = rated('trip', mapCard({ title: text.shorten(trip.label || (trip.dest && trip.dest.name) || 'Trip', 14) + ' · ' + when, body: body, overview: true, picture: !!map.picture },
                 SIZE.M, COLOR.folly, prio));
  c.minSize = SIZE.M;
  return c;
}

function rated(key, c) { if (c) c.rate = key; return c; }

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
  return card({ rate: 'tripWeather', id: ID.TRIP_WX, kind: KIND.TEXT, size: SIZE.S, icon: h.icon, color: COLOR.cerulean,
                title: h.text + ' ' + hourLabel(trip.leave, twelve) + rain, body: parts.join(' · '), prio: 7, oneRow: true });
}

// Signals (signals.js): facts about where you are and what's coming that are worth a card when
// they matter (tides, rates abroad, rain in 20 minutes, your parked car...), each scored.
var SIGNAL_COLOR = { alert: COLOR.red, rain: COLOR.cerulean, air: COLOR.orange, sea: COLOR.picton, money: COLOR.green,
                     travel: COLOR.orange, holiday: COLOR.purple, sky: COLOR.indigo, clocks: COLOR.purple, cold: COLOR.picton,
                     wind: COLOR.cerulean, sun: COLOR.orange, car: COLOR.folly, device: COLOR.red, health: COLOR.jaeger,
                     social: COLOR.folly, sleep: COLOR.indigo, nearby: COLOR.jaeger };
var KEYS = require('./signals').KEYS;
var ratings = require('./ratings');
var history = require('./history');
var cats = require('./categories');
var knowledge = require('./knowledge');
var read = require('./read');

function signalCards(list) {
  return (list || []).map(function (x) {
    var n = String(x.body || '').length;
    var c = card({ id: ID.SIGNAL + Math.max(0, KEYS.indexOf(x.key)), size: n <= 34 ? SIZE.S : n <= 110 ? SIZE.M : SIZE.L,
                   icon: x.icon || ICON.SPARK, color: SIGNAL_COLOR[x.type] || COLOR.cerulean, title: x.title, body: x.body,
                   prio: x.score, fallback: SIZE.S });
    c.type = x.type || '';
    c.rate = 'sig.' + x.key;
    if (x.glance) glanceOf(c, x.glance.value, x.glance.label);
    if (x.about) { c.key = x.about; if (x.until) c.keyUntil = x.until; }   // which shower, which night
    if (x.vz) c.vz = x.vz;
    if (x.at) { c.at = x.at; c.row = x.row || x.title; }   // a time: a row on the timeline (fold)
    return c;
  });
}

// What your assistant knows (knowledge.js): one card per item whose window is open. An item about a
// calendar event becomes that event's card, with its countdown, instead of a second card about it.
var KNOW_ICON = { event: ICON.CALENDAR, meeting: ICON.CALENDAR, flight: ICON.FLIGHT, travel: ICON.FLIGHT, trip: ICON.CAR,
                  drive: ICON.CAR, bill: ICON.MONEY, payment: ICON.MONEY, money: ICON.MONEY, birthday: ICON.GIFT, gift: ICON.GIFT,
                  person: ICON.GIFT, weather: ICON.CLOUD, ski: ICON.MOUNTAIN, run: ICON.RUN, food: ICON.FORK, reservation: ICON.FORK,
                  mountain: ICON.LIFT, deadline: ICON.CLOCK, reminder: ICON.CLOCK, school: ICON.BRIEFCASE, work: ICON.BRIEFCASE, home: ICON.HOME, car: ICON.CAR };
var KNOW_PRIO = [0, 3, 4, 5.5, 7, 9];

function knowledgeCards(list, joined, now, twelve) {
  list = (list || []).filter(function (it) { return !text.sendsOff(it.title, it.detail); });
  return list.slice(0, 6).map(function (it, i) {
    var kind = String(it.about || '').split(':')[0], e = joined[it.about];
    var body = it.detail || it.why || '';
    if (it.detail && it.why && (it.detail + ' · ' + it.why).length <= 160) body = it.detail + ' · ' + it.why;
    var title = it.title;
    if (e) title = (e.start <= now ? 'Now · ' : until(e.start, now) + ' · ') + e.title;
    var vz = e && !dayWord(e.start, now) ? eventViz(e, now) : null;
    var n = (title + body).length;
    var c = card({ id: ID.KNOW + i, size: n <= 40 ? SIZE.S : n <= 120 ? SIZE.M : SIZE.L, icon: e ? ICON.CALENDAR : it.icon && ICON[String(it.icon).toUpperCase()] || KNOW_ICON[kind] || ICON.SPARK,
                   color: e ? COLOR.folly : COLOR.purple, title: title, body: body,
                   prio: (e && dayWord(e.start, now) ? Math.min(KNOW_PRIO[it.importance] || 5, 4.5)   // about another day
                          : Math.max(KNOW_PRIO[it.importance] || 5, e ? eventScore(e, now) : 0)) - i * 0.01 });
    // A lift on hold or a road closed up there changes the ski day more than the weather does.
    if (kind === 'mountain') c.headline = true;
    if (kind === 'mountain' && it.importance >= 5) c.prio = 9.5 - i * 0.01;
    c.type = 'know:' + it.about;
    c.rate = 'know.' + kind;
    c.about = it.about;
    c.key = 'know:' + it.about;
    c.keyUntil = Math.max(it.until, e ? e.end : 0);
    c.name = e ? e.title : it.title;
    c.seen = it.at || null; c.asof = it.asof || null; c.missed = e ? 0 : it.missed || 0;   // (your calendar has the event itself)
    c.when = e ? e.start : it.time || null;   // when it happens: of two cards about one thing, the sooner shows (pack.distinct)
    if (it.lines) c.lines = it.lines.slice();   // its words at four lengths, written by your Gemini (hosted AI fills from these)
    if (vz) c.vz = vz;
    if (!e && it.time && it.time > now) { c.at = it.time; c.row = it.title; }   // a set time: a row on the timeline
    return c;
  });
}

// Where signals may show: everywhere quiet enough for them; elsewhere only the urgent ones.
var BUSY = [CTX.RUN, CTX.DRIVE, CTX.SKI, CTX.SLEEP];

// ---- per context ---------------------------------------------------------------------
function build(d) {
  var now = d.now, twelve = d.twelveHour, imp = d.imperial;
  twelveNow = !!twelve;
  var cards = [];
  function add(c) { if (c) cards.push(c); }
  var upcoming = (d.events || []).filter(function (e) { return e.end > now; });
  // Items from your assistant about an event take that event's place in the calendar cards.
  var known = d.knowledge || [], joined = {};
  known.forEach(function (it) { var e = knowledge.eventFor(it, upcoming); if (e) { joined[it.about] = e; upcoming = upcoming.filter(function (x) { return x !== e; }); } });

  switch (d.ctx) {
    case CTX.DESK: {
      // Shift-long blocks ("Work") and tomorrow's events are background, not news.
      var eod = new Date(now); eod.setHours(23, 59, 59, 999);
      var real = upcoming.filter(function (e) { return e.end - e.start < 4 * 3600000 && e.start <= eod.getTime(); });
      var trip = tripCard(d.trip, d.map, now, twelve);
      // The trip card already shows the event it takes you to: the calendar card leaves it out.
      var going = trip && tripEvent(d.trip, real);
      if (going) tripAbout(trip, going);
      var rest = real.filter(function (e) { return e !== going; });
      if (rest.length) add(calendarCard(rest, now, twelve));
      else if (!going && !Object.keys(joined).length) add(noMeetings(d.workEnd, now, twelve));
      add(trip);
      if (d.trip) add(tripWeatherCard(d.tripWeather, d.trip, d.sunsetMs, now, twelve, imp));
      add(insightCard(d.insight));
      // The sky draws a picture, hour by hour; worth a glance between meetings (the trip's
      // weather card covers it when you're heading out).
      if (!d.trip) add(weatherCard(d.weather, SIZE.S, now, twelve));
      agentCards(d.agent, COLOR.purple).forEach(add);
      // At your desk only real ideas: "take a walk" or "go to lunch" isn't worth a glance there.
      feedCards(d.feed, COLOR.purple, 5, imp).forEach(function (c) { if (c.prio >= 3) add(c); });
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
      add(card({ rate: 'walkSteps', id: ID.STEPS, kind: KIND.METRICS, size: SIZE.S, icon: ICON.STEPS, color: COLOR.jaeger,
                 items: items([['steps today', String(d.steps || 0)], ['cadence', (d.cadence || 0) + ' spm']]), prio: 6,
                 vz: { progress: [Math.min(1, (d.steps || 0) / (d.stepGoal || 10000)), Math.min(1, (d.cadence || 0) / 120)] } }));
      add(weatherCard(d.weather, SIZE.S, now, twelve));
      add(nextEventCard(upcoming, now, twelve));
      agentCards(d.agent, COLOR.jaeger).forEach(add);
      feedCards(d.feed, COLOR.jaeger, 5, imp).forEach(add);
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
      add(card({ rate: 'skiSnow', id: ID.SKI_COND, kind: KIND.METRICS, size: SIZE.S, icon: ICON.SNOW, color: COLOR.picton,
                 items: items([[w.text || 'now', deg(w.temp)], ['new snow', newSnow]]), prio: 9 }));
      // The trail map, all of it, three rows tall and first on the screen. The row left is a lift on
      // hold or a road closed (Gather's mountain pass), else the weather and new snow.
      if (d.map && d.map.area) {
        var tm = mapCard(d.map, SIZE.L, COLOR.picton, 9.8);
        tm.minSize = SIZE.L;
        add(tm);
      }
      agentCards(d.agent, COLOR.picton).forEach(add);
      if (s.lifts && s.lifts.length)
        add(card({ rate: 'lift', id: ID.LIFTS, kind: KIND.LIST, size: SIZE.S, icon: ICON.LIFT, color: COLOR.picton, title: 'Nearest lift',
                   items: items([[s.lifts[0].name, dist(s.lifts[0].distM, imp)]]), prio: 5 }));
      break;
    }

    case CTX.VENUE: {
      var v = d.venue || {};
      var hrs = v.hoursText || (v.cuisine ? v.cuisine : v.amenity || '');
      var here = card({ rate: 'venue', id: ID.VENUE, size: SIZE.S, icon: ICON.FORK, color: COLOR.orange, title: v.name || 'Here', body: hrs, prio: 10 });
      here.key = 'venue:' + String(v.name || 'here').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);   // each place its own (life.js times it)
      add(here);
      if (d.agent && d.agent.length) {
        var a = d.agent[0];
        add(card({ rate: 'order', id: ID.ORDER, size: SIZE.L, icon: ICON.SPARK, color: COLOR.orange, title: a.title || 'What to order', body: a.body, prio: 8, fallback: SIZE.M }));
      } else {
        var info = [];
        if (v.cuisine) info.push(['cuisine', v.cuisine]);
        if (v.hours) info.push(['hours', v.hours]);
        if (v.phone) info.push(['phone', v.phone]);
        if (info.length) add(card({ rate: 'order', id: ID.ORDER, kind: KIND.LIST, size: SIZE.M, icon: ICON.FORK, color: COLOR.orange, title: 'About', items: items(info), prio: 6 }));
      }
      break;
    }

    case CTX.SLEEP:
      break;

    default: {   // idle / home: the main screen, as configured, ranked by usefulness
      var idle = d.idleCards || 'none';
      var homeTrip = tripCard(d.trip, d.map, now, twelve);
      if (homeTrip) { add(homeTrip); add(tripWeatherCard(d.tripWeather, d.trip, d.sunsetMs, now, twelve, imp)); }
      if (d.linkTrouble) { var lt = insightCard(d.linkTrouble); if (lt) { lt.prio = 6; lt.rate = ''; add(lt); } }
      var picks = feedCards(d.feed, COLOR.cerulean, null, imp);
      picks.forEach(add);
      // The weather is always worth a look next to the agent's ideas, and on its own when it will
      // change your plans.
      // The sky is always worth offering: a picture, and on its own a calm screen under the clock.
      add(weatherCard(d.weather, SIZE.S, now, twelve));
      var homeGoing = homeTrip && tripEvent(d.trip, upcoming);   // on the trip card already
      if (homeGoing) tripAbout(homeTrip, homeGoing);
      var soon = upcoming.filter(function (e) { return e !== homeGoing && e.start - now < 3 * 3600000; });
      var nx = nextEventCard(soon, now, twelve);
      if (nx && (idle === 'next' || idle === 'both' || nx.prio >= 9)) add(nx);
      break;
    }
  }
  var urgentOnly = BUSY.indexOf(d.ctx) >= 0, R = d.ratings || {};
  if (d.ctx !== CTX.SLEEP && !(d.ctx === CTX.DRIVE && d.drive))
    knowledgeCards(known.filter(function (it) { return d.ctx === CTX.SKI || !/^mountain:/.test(it.about); }), joined, now, twelve).forEach(function (c) { if (!urgentOnly || c.prio >= 8) add(c); });
  // The agent's cards where you're busy (a run, the slopes, a restaurant): only what it rates 8+.
  if (d.ctx === CTX.RUN || d.ctx === CTX.SKI || d.ctx === CTX.VENUE)
    feedCards(d.feed, P.CTX_COLOR[d.ctx], null, imp).forEach(function (c) { if (c.prio >= 8) add(c); });
  signalCards(d.signals).forEach(function (c) { if (!urgentOnly || c.prio >= 8 || ratings.pinned(R, c.rate)) add(c); });
  if (d.ctx !== CTX.SLEEP) pinnedExtras(d, cards, upcoming).forEach(add);
  // Which cards are private (privacy.js): all but the kinds made from public data. Only Watch Hub's
  // AI cares; it gets labels for these.
  privacy.mark(cards);
  // Only what still holds, matters where you are and says something (relevance.js).
  cards.forEach(function (c) { if ((c.rate === 'weather' || c.rate === 'tripWeather') && d.weather && d.weather.at) c.seen = d.weather.at; });
  cards.forEach(function (c) { if (ratings.pinned(R, c.rate)) c.keep = true; });   // you asked for these, however short
  var weighed = relevance.weigh(cards, d.me || { now: now });
  cards = weighed.cards;
  d.leftOut = weighed.out;
  cards.forEach(function (c) { c.prio = relevance.score(c, c.prio); });
  // Cards you said aren't useful right now (the shake menu, the settings chat), by type or by id.
  var hidden = d.hidden || [];
  if (hidden.length) cards = cards.filter(function (c) { return hidden.indexOf(c.rate) < 0 && hidden.indexOf('id:' + c.id) < 0 && (!c.key || hidden.indexOf(c.key) < 0); });
  // Cards you've read (dismissed, or up when you fetched new ones): a tier down while they're the
  // same news (read.js), so they only come back when little that's new is left.
  if (d.read && d.read.length) cards.forEach(function (c) { var t = read.tier(d.read, c, now, d.here); if (t > 1) c.tier = t; });
  // Your thumbs on single cards in settings (history.js): down never again, up first when it's around.
  if (d.votes && d.votes.length) {
    cards = cards.filter(function (c) { return !history.matches(d.votes, c, -1); });
    cards.forEach(function (c) { if (history.matches(d.votes, c, 1)) c.prio = Math.min(10, c.prio + 2); });
  }
  return foldTimed(dedupe(oneOfEach(mergeRelated(tiered(ratings.apply(cards, R)))), d.events || [], now), now, twelve);
}

// A read card's usefulness at its tier, after your scores: pinned or not, read is read.
function tiered(cards) {
  cards.forEach(function (c) {
    if (!(c.tier > 1)) return;
    c.pin = false;
    c.prio = read.tierPrio(Math.min(10, c.prio), c.tier);
  });
  return cards;
}

function tripAbout(c, e) {
  var name = c.title.split(' · ')[0];
  about(c, e);
  c.name = 'the trip to ' + name;
}

// ---- one card per thing --------------------------------------------------------------------
// Cards say what they're about (c.key, or c.keys for a list of events). A card that doesn't, but
// names an event coming up ("Design review at 3: bring the deck"), is about that event. Of the
// cards about one thing, the most useful stays: the calendar and an idea about the same meeting
// are one card, not two.
function norm(t) { return ' ' + String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + ' '; }
function mentions(c, e) {
  var title = norm(e.title).trim();
  if (title.length < 5) return false;
  return norm(c.title + ' ' + c.body + ' ' + c.items).indexOf(' ' + title + ' ') >= 0;
}

function dedupe(cards, events, now) {
  var soon = events.filter(function (e) { return e.end > now && e.start - now < 24 * 3600000; });
  cards.forEach(function (c) {
    if (c.key || c.keys || c.kind === KIND.NAV || c.kind === KIND.MAP) return;
    var e = soon.filter(function (x) { return mentions(c, x); })[0];
    if (e) { c.key = eventKey(e); if (!c.keyUntil) c.keyUntil = e.end; c.priv = true; }   // about your calendar now: private
  });
  var taken = {};
  return cards.slice().sort(function (a, b) { return b.prio - a.prio; }).filter(function (c) {
    var ks = c.keys || (c.key ? [c.key] : []);
    if (ks.some(function (k) { return taken[k]; })) return false;
    ks.forEach(function (k) { taken[k] = true; });
    return true;
  });
}

// ---- cards about the same thing become one ----------------------------------------------------
// A Wind Advisory and "gusts to 45 mph" are one story: one card, the alert's title, both bodies,
// more useful than either and sized for what it says.
var TOPIC_OF = { 'sig.wind': 'wind', 'sig.frost': 'cold', 'sig.snow': 'snow', 'sig.rainSoon': 'rain', 'sig.air': 'air',
                 'sig.pollen': 'air', 'sig.uv': 'heat', 'sig.tide': 'sea' };
var ALERT_TOPICS = [['fog', /\b(fog|foggy|mist|misty|haze|hazy|visibility)\b/i], ['wind', /\b(wind|windy|gusts?|gusty|gales?)\b/i],
                    ['snow', /\b(winter|snow|snowy|blizzard|ice storm|sleet)\b/i], ['cold', /\b(freez\w*|frost\w*|cold|wind ?chill)\b/i],
                    ['rain', /\b(flood\w*|rain|rainy|drizzle|showers?|thunder\w*|storms?)\b/i], ['air', /\b(air quality|smoke|smoky|dust|pollen)\b/i],
                    ['heat', /\b(heat|uv)\b/i], ['sea', /\b(coastal|surf|rip current|marine|tides?|beach)\b/i]];

// Cards that are about something else (an event, a trip, the slopes) keep their own story even
// when the weather comes into it.
var OWN_STORY = ['next', 'agenda', 'free', 'trip', 'tripWeather', 'order', 'walkSteps', 'venue', 'skiSnow', 'lift'];
function topicIn(t) {
  for (var i = 0; i < ALERT_TOPICS.length; i++) if (ALERT_TOPICS[i][1].test(t)) return ALERT_TOPICS[i][0];
  return null;
}
// Fog, wind, snow, frost, rain and heat are all the weather: one card says them all (the weather
// card when it's there, with gusts and frost as its lines), never the sky in three cards.
var SKY = { fog: 1, wind: 1, snow: 1, cold: 1, rain: 1, heat: 1 };
function topic(c) {
  var t = storyOf(c);
  if (c.rate === 'weather') return 'sky';
  return t && SKY[t] ? 'sky' : t;
}
function storyOf(c) {
  if (TOPIC_OF[c.rate]) return TOPIC_OF[c.rate];
  if (c.rate === 'sig.alert') return topicIn(c.title + ' ' + c.body);
  // The weather is the story of the sky it names: "39° Fog" and a fog advisory are one card.
  if (c.rate === 'weather') return topicIn(String(c.title || '').replace(/^[-\d]+°\s*/, ''));
  if (OWN_STORY.indexOf(c.rate) >= 0 || c.kind === KIND.NAV || c.kind === KIND.MAP || c.kind === KIND.METRICS || c.kind === KIND.LIST) return null;
  if (c.key && /^event:/.test(c.key)) return null;
  // An idea, a note or the composer's own card whose title is the weather ("Foggy morning").
  return topicIn(String(c.title || ''));
}

function mergeRelated(cards) {
  var groups = {}, out = [];
  cards.forEach(function (c) {
    var t = topic(c);
    if (!t) { out.push(c); return; }
    if (!groups[t]) { groups[t] = []; out.push(groups[t]); }
    groups[t].push(c);
  });
  return out.map(function (g) {
    if (!Array.isArray(g)) return g;
    if (g.length === 1) return g[0];
    g.sort(function (a, b) { return (b.rate === 'sig.alert') - (a.rate === 'sig.alert') || b.prio - a.prio; });
    var sky = g.filter(function (c) { return c.rate === 'weather'; })[0];
    if (sky) {
      // The weather card stays, with its picture and hours, and says the rest; an alert names it
      // ("39° Dense Fog Advisory"), its words first.
      var others = g.filter(function (c) { return c !== sky; });
      var w = Object.assign({}, sky), alert = others[0].rate === 'sig.alert' ? others[0] : null;
      if (alert) w.title = (String(sky.title).match(/^[-\d]+°/) || [''])[0] + ' ' + alert.title;
      w.title = w.title.trim();
      w.body = trim(others.map(function (c) { return c === alert ? c.body : c.title + (c.body ? ': ' + c.body : ''); })
        .concat([sky.body]).filter(Boolean).join('. ').replace(/\.\./g, '.'), 255);
      w.prio = Math.min(10, Math.max.apply(null, g.map(function (c) { return c.prio; })) + 0.5);
      if (g.some(function (c) { return c.pin; })) { w.pin = true; w.prio = Math.max(w.prio, 10.5); }
      if (g.some(function (c) { return c.planned; })) w.planned = true;
      if (privacy.anyPrivate(g)) w.priv = true;   // it now says what a private card said
      w.also = others.map(function (c) { return c.rate; });
      return w;
    }
    var lead = Object.assign({}, g[0]), rest = g.slice(1);
    var parts = [lead.body].concat(rest.map(function (c) { return c.title + (c.body ? ': ' + c.body : ''); }));
    lead.body = trim(parts.filter(Boolean).join('. ').replace(/\.\./g, '.'), 255);
    lead.prio = Math.min(10, Math.max.apply(null, g.map(function (c) { return c.prio; })) + 0.5);
    if (g.some(function (c) { return c.pin; })) { lead.pin = true; lead.prio = Math.max(lead.prio, 10.5); }
    var n = lead.body.length;
    lead.size = n <= 70 ? SIZE.M : SIZE.L;
    lead.fallback = SIZE.S;
    lead.also = rest.map(function (c) { return c.rate; });
    if (privacy.anyPrivate(g)) lead.priv = true;
    return lead;
  });
}

// Pinned types (+10 in settings) show in every context but sleep, even where this context
// wouldn't add them; the screen-filling driving view still wins.
function pinnedExtras(d, cards, upcoming) {
  var R = d.ratings || {}, now = d.now, twelve = d.twelveHour, out = [];
  function has(key) { return cards.some(function (c) { return c.rate === key; }); }
  function want(key) { return ratings.pinned(R, key) && !has(key); }
  if (want('weather')) out.push(weatherCard(d.weather, SIZE.S, now, twelve));
  if (want('next')) {
    var shown = has('trip') ? tripEvent(d.trip, upcoming) : null;
    out.push(nextEventCard(upcoming.filter(function (e) { return e !== shown; }), now, twelve));
  }
  if (want('trip')) out.push(tripCard(d.trip, d.map, now, twelve));
  if (want('tripWeather') && d.trip) out.push(tripWeatherCard(d.tripWeather, d.trip, d.sunsetMs, now, twelve, d.imperial));
  if (want('insight')) out.push(insightCard(d.insight));
  if (want('tips')) agentCards(d.agent).forEach(function (c) { out.push(c); });
  // Picked-for-you ideas of a pinned type, from the whole current set (ids after the shown picks).
  var used = cards.filter(function (c) { return c.id >= ID.FEED && c.id < ID.SIGNAL; }).length;
  (d.feedAll || []).forEach(function (f) {
    var key = 'idea.' + (f.type || 'other');
    if (!want(key) || out.some(function (c) { return c && c.rate === key; }) || used >= 10) return;
    var c = feedCards([f])[0];
    c.id = ID.FEED + used++;
    out.push(c);
  });
  return out.filter(Boolean);
}

// One card per category on the screen (categories.js): your day, the weather, your email... The
// packer places at most one card of each (card.group), the best screen it can make that way; this
// keeps the two most useful of each in the running, so when one doesn't fit the next can. Cards
// you pinned always stay and take their category's place. What you're doing right now is one
// screen, not a category among others: the restaurant and what to order there, the snow and the
// nearest lift, a run and its route; and the driving view is the screen itself.
var ACTIVITY = { venue: 1, order: 1, skiSnow: 1, lift: 1, walkSteps: 1 };
function exempt(c) { return c.kind === KIND.NAV || ACTIVITY[c.rate] || !c.rate && !c.key; }
function byCategory(cards, n) {
  var pinned = {}, count = {}, keep = {};
  cards.forEach(function (c) { if (c.pin && !exempt(c)) pinned[cats.ofCard(c)] = true; });
  cards.map(function (c, i) { return { c: c, i: i }; }).sort(function (a, b) { return b.c.prio - a.c.prio || a.i - b.i; }).forEach(function (x) {
    var c = x.c;
    if (exempt(c) || c.pin) { c.group = null; keep[x.i] = true; return; }
    var k = cats.ofCard(c);
    if (pinned[k]) return;
    c.group = k;
    count[k] = (count[k] || 0) + 1;
    if (count[k] <= (n || 1)) keep[x.i] = true;
  });
  return cards.filter(function (c, i) { return keep[i]; });
}

// Never two cards of the same type: the more useful one stays. Pinned cards always stay.
function oneOfEach(cards) {
  var best = {};
  cards.forEach(function (c) { if (c.type && !c.pin && (!best[c.type] || c.prio > best[c.type].prio)) best[c.type] = c; });
  return cards.filter(function (c) { return c.pin || !c.type || c.type === 'other' || best[c.type] === c; });
}

// The calm main screen: when nothing on it is very useful, the one most useful card, near the
// bottom at the size its content needs, under a bigger clock, with the rail's widgets showing.
function calm(cards, platform) {
  var best = cards.slice().sort(function (a, b) { return b.prio - a.prio; })[0];
  // The smallest full-width size where it reads as well as it ever will, at the bottom.
  var sizes = best.pinSize != null ? [best.pinSize] : best.kind === KIND.HOURLY ? [SIZE.M] : [SIZE.S, SIZE.M, SIZE.L];
  var at = sizes.map(function (z) { return { z: z, s: packer.shownAt(best, z, 0, 4 - UNITS[z][1], platform) }; });
  var top = at.reduce(function (m, o) { return Math.max(m, o.s); }, 0);
  best.size = at.filter(function (o) { return o.s >= top - 0.03; })[0].z;
  best.col = 0;
  best.row = 4 - UNITS[best.size][1];
  return [packer.shortForm(best, platform)];
}

// ---- packing: pack.js ------------------------------------------------------------------
var UNITS = packer.UNITS;
function pack(cards, prev, platform) { return packer.pack(cards, { prev: prev, platform: platform }); }

var MAIN = [CTX.IDLE, CTX.HOME];

function compose(d) { return arrange(d, build(d)); }

// The candidates on the screen: every one competes, by its score (the composer's, composer.js, or
// else the rules'), and the packer's rules lay out as many as fit, the best first.
function arrange(d, built) {
  var plan = d.plan && d.ctx !== CTX.DRIVE && d.ctx !== CTX.SLEEP ? d.plan : null;
  var cards = plan ? composer.apply(plan, built, card) : built;
  var hidden = d.hidden || [];
  cards = cards.filter(function (c) {
    // Hidden for now; and the composer's own card about news you've read.
    return (!c.key || hidden.indexOf(c.key) < 0) && !(c.rate === 'composer' && d.read && read.has(d.read, c, d.now, d.here));
  });
  if (plan) {
    // The AI's own cards have to say something too, and its words can't make a doubtful fact worth more.
    var kept = relevance.weigh(cards, d.me || { now: d.now });
    cards = kept.cards;
    d.leftOut = (d.leftOut || []).concat(kept.out);
    cards.forEach(function (c) { if (c.scored) c.prio = relevance.score(c, c.prio); });
    // One card per story there too: the composer's own "Foggy morning" joins the weather card.
    cards = mergeRelated(cards);
    // A read card it scored keeps its tier (the rules' scores have it already: build).
    cards = cards.map(function (c) { return c.scored && c.tier > 1 ? Object.assign({}, c, { prio: read.tierPrio(Math.min(10, c.prio), c.tier) }) : c; });
  }
  cards = byCategory(packer.distinct(cards), 2);
  cards.forEach(function (c) {
    c.temp = life.temporary(c);
    // Words your AI may write again for the room the card gets (fit.js), and those it wrote.
    if (d.fitOn && (composer.own(c) || c.rate === 'composer')) {
      c.fittable = true;
      c.fit = fit.forCard(d.fitCache, composer.ref(c), c, d.platform || 'gabbro', d.now);
    }
  });
  d.pool = cards;   // what the screen was made from: index.js updates values on the watch from it
  var rail = (plan && composer.railColor(plan)) || P.CTX_COLOR[d.ctx] || COLOR.cerulean;
  if (!cards.length) return { ctx: d.ctx, railColor: rail, calm: false, cards: [] };
  // One card alone never stretches over the screen: it shows at its own size under a big clock.
  var quiet = cards.length === 1 && cards[0].size !== SIZE.FULL && cards[0].kind !== KIND.NAV && cards[0].pinSize == null;
  var placed = quiet ? calm(cards, d.platform) : pack(cards, d.prev, d.platform).map(function (c) { return packer.shortForm(c, d.platform); });
  // Room at the top that nothing could use is the clock's: it grows into it, as on the calm screen.
  if (!quiet && placed.length && placed.every(function (c) { return c.size !== SIZE.FULL && c.row > 0; })) quiet = true;
  return { ctx: d.ctx, railColor: rail, calm: !!quiet, cards: placed, situation: plan ? plan.situation : '' };
}

module.exports = { byCategory: byCategory, mergeRelated: mergeRelated, setCountdown: setCountdown, compose: compose, arrange: arrange, card: card, build: build, tripEvent: tripEvent, pack: pack, ID: ID, tripCard: tripCard, feedCards: feedCards, weatherCard: weatherCard,
                   CALM_BELOW: CALM_BELOW, fmt: { clock: clock, until: until, dist: dist, duration: duration, pace: pace } };
