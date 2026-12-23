// AdaptiveInfo phone side. Runs inside the Pebble app (PebbleKit JS) on iOS and Android.
//
// The watch sends a heartbeat every minute; that is the scheduler (iOS suspends timers here).
// Each beat: maybe get a GPS fix -> refresh what's stale -> rules pick a context -> compose
// cards -> send only what changed. The AI agent is called on context changes, not every beat.
var P = require('./protocol');
var store = require('./store');
var geo = require('./geo');
var weather = require('./weather');
var calendar = require('./calendar');
var units = require('./units');
var osm = require('./osm');
var maps = require('./maps');
var context = require('./context');
var composer = require('./compose');
var screenPlan = require('./composer');
var packer = require('./pack');
var agent = require('./agent');
var gmaps = require('./gmaps');
var fit = require('./fit');
var route = require('./route');
var directions = require('./directions');
var places = require('./places');
var mygemini = require('./mygemini');
var companion = require('./companion');
var remotesettings = require('./remotesettings');
var google = require('./google');
var ratings = require('./ratings');
var history = require('./history');
var cats = require('./categories');
var staticmap = require('./staticmap');
var nettest = require('./nettest');
var net = require('./net');
var drive = require('./drive');
var ideas = require('./ideas');
var demo = require('./demo');
var sender = require('./sender');
var busy = require('./busy');
var stats = require('./stats');
var rules = require('./rules');
var fetchers = require('./fetchers');
var signals = require('./signals');
var relevance = require('./relevance');
var countries = require('./countries');
var trips = require('./trips');
var chats = require('./chats');
var notes = require('./notes');
var talk = require('./talk');
var privacy = require('./privacy');
var gplaces = require('./gplaces');
var power = require('./power');
var text = require('./text');
var knowledge = require('./knowledge');
var tesla = require('./tesla');
var read = require('./read');
var viz = require('./viz');
var life = require('./life');
var wear = require('./wear');

var CTX = P.CTX;

var S = {
  ctxState: context.newState(),
  decision: { ctx: CTX.IDLE, reason: 'starting', alts: [] },
  beat: 0, steps: 0, cadence: 0, act: 0, watchBatt: null,
  pos: null, fixes: [], speed: null, heading: null,
  dwell: null,
  weather: null,
  ski: null, skiMap: null, roads: null,
  venues: [], venueCheckPos: null,
  run: null, route: null, routeTried: false,
  agentError: null,
  wear: null,   // wear.js: on your wrist and in use, or resting (kept across restarts)
  trip: null,
  lastLayout: '', lastHb: 0, lastMap: '', lastAlts: '', lastRail: '', lastImg: '', picError: null,
  dismissed: null,          // { ctx, ids }: cards you dismissed stay away until there's a new reason
  nextDest: null,           // { name, lat, lon, until } or { none: true, until }: what you said about your next drive
  showAll: null,            // the context in which you asked "Show cards?"
  working: false,
  demoTimer: null, demoIndex: 0,
  trace: []
};

function log(s) { console.log('[ai] ' + s); }
function now() { return Date.now(); }
function settings() { return store.get(); }

// ---- sending -----------------------------------------------------------------------------
function sendCfg() {
  var s = settings();
  var fonts = { leco: 0, sans: 1, serif: 2 };
  var msg = {
    cmd: P.CMD.CFG, anim: s.anim ? 1 : 0, vibe: s.vibe ? 1 : 0,
    dbl: s.dbl === 'always' ? 1 : s.dbl === 'never' ? 2 : 0,
    font: fonts[s.clockFont] || 0, hBold: s.hoursBold ? 1 : 0, mBold: s.minutesBold ? 1 : 0,
    lead: s.leadingZero ? 1 : 0, h24: s.hourFormat === '24' ? 2 : s.hourFormat === '12' ? 1 : 0,
    ampm: s.ampm ? 1 : 0, align: s.clockAlign === 'center' ? 1 : 0, hColor: P.hex(s.hourColor), mColor: P.hex(s.minuteColor),
    bg: P.hex(s.bgColor) || P.rgb(3, 3, 3), railFixed: P.hex(s.railColor),
    status: s.statusIcons ? 1 : 0, btVibe: s.btVibe ? 1 : 0,
    hourly: s.hourlyVibe === 'hour' ? 1 : s.hourlyVibe === 'half' ? 2 : 0,
    restful: s.restfulSleep ? 1 : 0, metric: units.imperial() ? 0 : 1, voiceOn: s.voiceOn ? 1 : 0, menuOn: s.shakeMenu === false ? 0 : 1,
    scrollEvery: power.resolve(s).scrollEvery
  };
  var keys = require('message_keys');
  for (var i = 0; i < 3; i++) msg[keys.widget + i] = P.WIDGET[(s.widgets || [])[i]] || 0;
  sender.send(msg, 'cfg');
}

// Minutes from UTC at a zone right now, from the phone's own time zone data; null if unknown.
function zoneOffset(zone) {
  if (!zone) return null;
  try {
    var d = new Date();
    var parts = {};
    new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
      .formatToParts(d).forEach(function (p) { parts[p.type] = Number(p.value); });
    var there = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour % 24, parts.minute);
    var here = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes());
    return Math.round((there - here) / 60000);
  } catch (e) { return null; }
}

function sendRail(force) {
  var w = S.weather;
  var st = settings();
  var off = zoneOffset(st.worldZone);
  if (off == null) off = Math.round(Number(st.worldOffset || 0) * 60);
  var msg = {
    cmd: P.CMD.RAIL, wxIcon: w ? w.icon : 0, wxText: w ? w.temp + '°' : '',
    wxHiLo: w && w.high != null ? w.high + '/' + w.low : '',
    wxPrecip: w && w.precip != null ? w.precip : -1, wxUv: w && w.uv != null ? w.uv : -1,
    sunrise: w && w.sunrise != null ? w.sunrise : -1, sunset: w && w.sunset != null ? w.sunset : -1,
    altName: (st.worldName || '').slice(0, 7), altOffset: off,
    railColor: P.CTX_COLOR[CTX.IDLE]
  };
  var key = JSON.stringify(msg);
  if (!force && key === S.lastRail) return;
  S.lastRail = key;
  sender.send(msg, 'rail');
}

function sendLayout(layout, force) {
  var key = JSON.stringify(layout);
  if (!force && key === S.lastLayout) return;
  S.lastLayout = key;
  var msgs = [{ cmd: P.CMD.BEGIN, ctx: layout.ctx, count: layout.cards.length, railColor: layout.railColor, calm: layout.calm ? 1 : 0,
               driveOff: layout.driveOff ? 1 : 0 }];
  layout.cards.forEach(function (c) {
    msgs.push({ cmd: P.CMD.CARD, cid: c.id, kind: c.kind, size: c.size, col: c.col, row: c.row, icon: c.icon,
                color: c.color, value: c.value, title: text.fitBytes(c.title, 31), body: text.fitBytes(c.body, 255),
                items: text.itemBytes(c.items, 199), photo: c.photo || 0 });
    var vb = viz.bytes(c);
    if (vb) msgs[msgs.length - 1].viz = vb;
  });
  msgs.push({ cmd: P.CMD.COMMIT });
  sender.sendAll(msgs, 'layout', null, retryLater('lastLayout', key));
  log('layout ' + P.CTX_NAMES[layout.ctx] + ': ' + layout.cards.map(function (c) { return c.id + '@' + c.size; }).join(' '));
}

function sendMap(bytes, force) {
  var key = bytes.join(',');
  if (!force && key === S.lastMap) return;
  S.lastMap = key;
  var parts = maps.chunks(bytes, 900);
  sender.sendAll(parts.map(function (p, i) {
    return { cmd: P.CMD.MAP, mapSeq: i, mapTotal: parts.length, mapData: p };
  }), 'map', null, retryLater('lastMap', key));
}

// A send that didn't get through whole: forget it was sent, and try again in a few seconds.
// (A newer send of the same kind replacing it is not a failure: S[field] has moved on.)
function retryLater(field, key) {
  return function () {
    if (S[field] !== key) return;
    S[field] = null;
    setTimeout(function () {
      if (S[field]) return;
      if (field === 'lastLayout') S.refreshAsk = S.refreshAsk || 'retry';   // pictures go again by themselves
      render();
    }, 5000);
  };
}

// The watch's bouncing dots while the agent is working on cards.
function sendBusy() { sender.send({ cmd: P.CMD.BUSY, busy: busy.busy() ? 1 : 0 }, 'busy'); }
busy.onChange(sendBusy);

function sendAlts(names, force) {
  var s = names.slice(0, 8).map(function (n) { return String(n).replace(/\t/g, ' ').slice(0, 30); }).join('\t');
  if (!force && s === S.lastAlts) return;
  S.lastAlts = s;
  sender.send({ cmd: P.CMD.ALTS, alts: s }, 'alts');
}

// How often the watch should send its heartbeat, in minutes. Every minute whenever something could
// change soon: on the move, a trip or an event coming up, just arrived somewhere. Sitting still for a
// while, every few minutes (the battery profile says how many; more after an hour in one place);
// asleep, every 10. Steps on the watch
// bring it back to every minute by themselves, so walking off is never missed.
function hbEvery() {
  if (wearNow().resting && !settings().demo) return 15;   // the watch itself says the moment you pick it up
  if (settings().demo || moving() || drive.active() || S.cadence > 20 || leavingSoon()) return 1;
  if (S.trip && S.trip.leave && S.trip.leave - now() < 45 * 60000 && now() - S.trip.leave < 30 * 60000) return 1;
  if (calendar.upcoming(now(), 30 * 60000).some(function (e) { return e.start > now() - 5 * 60000; })) return 1;
  if (S.arrived) return 1;
  var still = dwellMin();
  if (!S.dwell || still < 10) return 1;
  var p = power.resolve(settings());
  if (S.decision.ctx === CTX.SLEEP) return Math.max(10, p.hbStill);
  return still < 60 ? p.hbStill : power.hbLong(p);
}

function sendHb(force) {
  var v = hbEvery(), r = wearNow().resting ? 1 : 0;
  if (!force && v === S.lastHb && r === S.lastRest) return;
  S.lastHb = v;
  S.lastRest = r;
  sender.send({ cmd: 0, hbEvery: v, rest: r }, 'hb');
}

// ---- wearing it (wear.js) ------------------------------------------------------------------
// Resting (on the charger, off your wrist, out of touch, unused): your AI is left alone. Back on your
// wrist after a while: one check-in (every Gather pass that's due), then a new screen plan, up at once.
var WEAR = 'ai.wear', WEAR_LOG = 'ai.wear.log';
function wearNow() { return S.wear || (S.wear = store.getJson(WEAR, null) || wear.fresh(now())); }
function wearLog(entry) {
  var l = store.getJson(WEAR_LOG, []) || [];
  l.push(entry);
  store.setJson(WEAR_LOG, l.slice(-80));
}
function onWear(ch, from) {
  store.setJson(WEAR, wearNow());
  if (!ch) return;
  var w = wearNow();
  if (ch.rest) {
    log('wear: resting (' + ch.rest + '): your AI rests too');
    wearLog({ at: now(), rest: ch.rest, sig: w.last });
    sendHb(true);
    return;
  }
  log('wear: ' + ch.wake + ' after ' + Math.round(ch.rested / 60000) + ' min' + (ch.full ? ': one check-in and new cards' : ''));
  wearLog({ at: now(), wake: ch.wake, rested: ch.rested, full: ch.full, sig: from === 'hb' ? w.last : null });
  sendHb(true);
  if (!ch.full) return;
  S.wakeFull = true;
  if (from !== 'hello') beat(from === 'hb' ? true : 'quick');   // the face opening beats by itself
}
function resting() { return !settings().demo && wearNow().resting; }

// ---- signals -----------------------------------------------------------------------------
function moving() {
  return (S.speed != null && S.speed > 1.5) || avgSpeed() > 1.5 || S.cadence > 60 ||
    [CTX.RUN, CTX.DRIVE, CTX.SKI, CTX.WALK].indexOf(S.decision.ctx) >= 0;
}

function updatePosition(fix) {
  if (!fix) return;
  var prev = S.pos;
  if (fix.speed != null) S.speed = fix.speed;
  else if (prev && fix.t - prev.t > 15000) S.speed = geo.distance(prev, fix) / ((fix.t - prev.t) / 1000);
  var moved = prev ? geo.distance(prev, fix) : 0;
  if (fix.heading != null && S.speed > 1) S.heading = fix.heading;
  else if (prev && moved > 15) S.heading = geo.bearing(prev, fix);
  if (!S.dwell || geo.distance(S.dwell.pos, fix) > 50) S.dwell = { pos: fix, since: fix.t };
  if (S.run && prev && moved < 400 && (fix.acc == null || fix.acc < 60)) {
    S.run.distM += moved;
    S.run.trail.push({ lat: fix.lat, lon: fix.lon });
    if (S.run.trail.length > 300) S.run.trail.shift();
  }
  // Going faster than feet do: whatever you had with you (your car) isn't where it was.
  var took = prev ? (fix.t - prev.t) / 1000 : 0, pace = took > 0 ? moved / took : 0;
  if ([CTX.RUN, CTX.SKI].indexOf(S.decision.ctx) < 0 && (S.speed > 7 || took > 45 && moved > 400 && pace > 3) && fix.t - (rodeAt() || 0) > 30000) store.setJson(RODE, fix.t);
  S.pos = fix;
  S.fixes = (S.fixes || []).filter(function (f) { return fix.t - f.t <= 3 * 60000 && f.t < fix.t; }).concat([fix]).slice(-8);
  // Where you were before you set off: a drive never guesses its way back here.
  if (S.decision.ctx !== CTX.DRIVE && (S.speed == null || S.speed < 3)) S.lastStill = { lat: fix.lat, lon: fix.lon, t: fix.t };
}

// A planned trip is due: keep the position fresh so the driving view comes up as you set off.
function leavingSoon() {
  return !!(S.trip && S.trip.leave && S.trip.leave - now() < 20 * 60000 && now() - S.trip.leave < 30 * 60000) ||
    tesla.routeSet(S.pos, now());   // a route set in your parked car
}

// How fast you've been going over the last few fixes (m/s), or null. In town the fix often lands
// at a red light; the way you've come since the oldest of them says you're driving all the same.
function avgSpeed() {
  var f = S.fixes || [], a = f[0], b = f[f.length - 1];
  if (!a || !b || now() - b.t > 2 * 60000 || b.t - a.t < 45000) return null;
  return geo.distance(a, b) / ((b.t - a.t) / 1000);
}

function dwellMin() { return S.dwell ? (now() - S.dwell.since) / 60000 : 0; }

function stale(at, minutes) { return !at || now() - at > minutes * 60000; }

// Don't hammer a service that just failed: wait `minutes` before trying the same job again.
var attempts = {};
function mayTry(key, minutes) {
  if (attempts[key] && now() - attempts[key] < minutes * 60000) return false;
  attempts[key] = now();
  return true;
}
function succeeded(key) { delete attempts[key]; }

function refreshCommon() {
  var jobs = [];
  var s = settings();
  if (S.pos && (!S.weather || stale(S.weather.at, 20) || geo.distance(S.weather.pos, S.pos) > 3000 || S.weather.imperial !== units.imperial()) && mayTry('weather', 5)) {
    jobs.push(weather.fetchWeather(S.pos, units.imperial()).then(function (w) { S.weather = w; succeeded('weather'); sendRail(); })
      .catch(function (e) { log('weather: ' + e.message); }));
  }
  if (S.pos && s.contexts.ski && (!S.ski || stale(S.ski.at, 30) || geo.distance(S.ski.pos, S.pos) > 1000) && mayTry('ski', 10)) {
    jobs.push(osm.skiCheck(S.pos).then(function (r) { S.ski = r; succeeded('ski'); }).catch(function (e) { log('ski check: ' + e.message); }));
  }
  var home = s.home, work = s.work;
  var atKnown = (home && geo.distance(home, S.pos) < 150) || (work && geo.distance(work, S.pos) < 200);
  if (S.pos && s.contexts.venue && !atKnown && dwellMin() >= 2 && (S.speed == null || S.speed < 1.5) &&
      (!S.venueCheckPos || geo.distance(S.venueCheckPos, S.dwell.pos) > 40)) {
    S.venueCheckPos = S.dwell.pos;
    jobs.push(osm.venues(S.dwell.pos, 60).then(function (list) { S.venues = applyCorrections(list); })
      .catch(function (e) { log('venues: ' + e.message); }));
  }
  return Promise.all(jobs);
}

// ---- corrections memory -------------------------------------------------------------------
var CORR_KEY = 'ai.corrections';
function corrections() { return store.getJson(CORR_KEY, []); }
function remember(entry) {
  var list = corrections();
  list.push(entry);
  if (list.length > 60) list = list.slice(list.length - 60);
  store.setJson(CORR_KEY, list);
}
function applyCorrections(list) {
  var here = S.dwell ? S.dwell.pos : S.pos;
  var c = corrections().filter(function (x) { return here && geo.distance(x, here) < 80; });
  var rejected = c.filter(function (x) { return x.type === 'notVenue'; }).map(function (x) { return x.id; });
  var preferred = c.filter(function (x) { return x.type === 'venue'; }).map(function (x) { return x.id; });
  var out = list.filter(function (v) { return rejected.indexOf(v.id) < 0; });
  out.sort(function (a, b) { return (preferred.indexOf(b.id) >= 0) - (preferred.indexOf(a.id) >= 0) || a.dist - b.dist; });
  return out;
}

// ---- context ---------------------------------------------------------------------------------
function decide() {
  var s = settings();
  var sig = {
    now: now(), act: S.act, cadence: S.cadence, speed: S.speed, pos: S.pos,
    distHome: s.home && S.pos ? geo.distance(s.home, S.pos) : null,
    distWork: s.work && S.pos ? geo.distance(s.work, S.pos) : null,
    workStart: s.workStart, workEnd: s.workEnd,
    ski: S.ski, venue: S.venues, dwellMin: dwellMin(), enabled: Object.assign({}, s.contexts, { drive: true }),
    avgSpeed: avgSpeed(), carDriving: tesla.inDrive(S.pos, now())
  };
  // Health's sleep tracking guesses from stillness at night. You've touched the watch in the last
  // half hour (the backlight, a shake, steps, the menu): you're awake, and the cards stay.
  if (wear.awake(wearNow(), now())) {
    sig.act = (sig.act || 0) & ~(context.ACT_SLEEP | 2);
    sig.awake = true;
  }
  // Just arrived where the driving view was taking you: no driving view while you park and get
  // out, until you've moved off (300 m) or a quarter of an hour has gone.
  var hold = S.arrived;
  if (hold && (now() > hold.until || (S.pos && geo.distance(hold.pos, S.pos) > 300))) hold = S.arrived = null;
  if (hold) {
    sig.enabled = Object.assign({}, sig.enabled, { drive: false });
    sig.arrived = true;
  }
  // "Exit driving mode?": no driving view for the rest of this trip, unless you ask for it again
  // ("Driving mode?", offered while it looks like you're driving). The trip is over once you've
  // stayed put for a quarter of an hour.
  if (S.driveOff && dwellMin() >= 15 && !(S.speed > 1)) S.driveOff = null;
  S.driveWanted = false;
  if (s.driveMode === false) {   // never (settings): your cards stay, and where you park is still noted
    ride(sig);
    S.driveOff = null;
    sig.enabled = Object.assign({}, sig.enabled, { drive: false });
    sig.noDrive = true;
  } else S.riding = null;
  if (S.driveOff) {
    S.driveWanted = context.candidates(sig).some(function (c) { return c[0] === CTX.DRIVE; });
    sig.enabled = Object.assign({}, sig.enabled, { drive: false });
    sig.noDrive = true;
  }
  var before = S.decision.ctx;
  S.decision = context.step(S.ctxState, sig);
  if (S.decision.ctx !== before) onContextChange(before, S.decision.ctx);
  trace(sig);
}

function onContextChange(from, to) {
  log('context ' + P.CTX_NAMES[from] + ' -> ' + P.CTX_NAMES[to] + ' (' + S.decision.reason + ')');
  if (to === CTX.DRIVE) startDrive();
  else if (drive.active()) { drive.stop(); S.lastImg = ''; S.lastMap = ''; }
  if (to === CTX.RUN && !S.run) S.run = { startedAt: now(), distM: 0, trail: S.pos ? [{ lat: S.pos.lat, lon: S.pos.lon }] : [], startSteps: S.steps };
  if (to !== CTX.RUN && from === CTX.RUN) { S.run = null; S.route = null; S.routeTried = false; }
  // Parked (not: you left driving mode on the way, or turned it off in settings while driving).
  if (from === CTX.DRIVE && to !== CTX.DRIVE && S.pos && !S.driveOff && settings().driveMode !== false) parkedAt(S.pos, S.steps);
}

function parkedAt(pos, steps) {
  store.setJson(PARKED, { pos: { lat: pos.lat, lon: pos.lon }, at: now(), steps: steps });
  var arrivedAt = S.driveTo && geo.distance(S.driveTo, pos) < 300 ? S.driveTo.name : '';
  trips.record({ lat: pos.lat, lon: pos.lon }, now(), arrivedAt);   // learn where you drive to
}

// Driving with driving mode turned off: nothing shows, but where you stop is still where the car is,
// and a trip to learn from. S.riding: on the way; its stop: where you first stood still since.
function ride(sig) {
  if (context.candidates(sig).some(function (c) { return c[0] === CTX.DRIVE; })) {
    // One odd fix isn't a drive: two in a row, or clearly fast, or the car says so.
    var n = (S.riding && !S.riding.stop && S.riding.n || 0) + 1;
    S.riding = { n: n, sure: !!(S.riding && S.riding.sure) || n > 1 || sig.speed > 13 || sig.avgSpeed > 10 || !!sig.carDriving };
    return;
  }
  var r = S.riding;
  if (!r || !S.pos) return;
  if (!r.sure) { S.riding = null; return; }
  if (!r.stop) r.stop = { lat: S.pos.lat, lon: S.pos.lon, steps: S.steps, at: now() };
  // Not a red light: on foot, or here for a few minutes.
  if ((sig.cadence || 0) < 60 && now() - r.stop.at < 3 * 60000) return;
  S.riding = null;
  parkedAt(r.stop, r.stop.steps);
}

// ---- Signals: where you are and what's coming (signals.js, fetchers.js) ----------------------
var PARKED = 'ai.parked', RODE = 'ai.rode', HOME = 'ai.homeCountry', ABROAD = 'ai.abroad';

function rodeAt() { return store.getJson(RODE, 0) || 0; }

// How things stand, for judging whether a card still holds and matters here (relevance.js).
function standing() {
  var s = settings();
  return { now: now(), pos: S.pos, posAt: S.pos && S.pos.t || 0, familiar: function (spot) {
    return [s.home, s.work].some(function (p) { return p && p.lat != null && geo.distance(p, spot) < 2500; }) ||
      trips.list().some(function (h) { return h.n >= 3 && geo.distance(h, spot) < 300; });
  } };
}

// The state signals and their fetchers look at. Home is the country your Home place is in (or the
// phone's locale until we know), with its clock offset as last seen there; abroad since when.
function signalState() {
  var s = settings(), t = now(), ctx = S.decision.ctx;
  var country = fetchers.get('country', { now: t, pos: S.pos });
  var cc = country && country.cc || null;
  var homePos = s.home && s.home.lat != null ? s.home : null;
  var awayKm = homePos && S.pos ? geo.distance(homePos, S.pos) / 1000 : null;
  var saved = store.getJson(HOME, null) || {};
  var homeCC = saved.cc || countries.fromLocale(typeof navigator !== 'undefined' && navigator.language);
  if (cc && ((awayKm != null && awayKm < 1) || (!saved.cc && cc === homeCC))) homeCC = cc;
  if (cc && cc === homeCC) {
    var off = new Date(t).getTimezoneOffset();
    if (saved.cc !== cc || saved.offsetMin !== off) store.setJson(HOME, { cc: cc, offsetMin: off });
    saved = { cc: cc, offsetMin: off };
  }
  var abroad = store.getJson(ABROAD, null);
  if (cc && homeCC && cc !== homeCC) {
    if (!abroad || abroad.cc !== cc) { abroad = { cc: cc, since: t }; store.setJson(ABROAD, abroad); }
  } else if (cc && abroad) { store.setJson(ABROAD, null); abroad = null; }
  var here = countries.info(cc), home = countries.info(homeCC);
  if (home) home.offsetMin = saved.cc === homeCC ? saved.offsetMin : null;
  var isAbroad = !!(here && home && here.cc !== home.cc);
  var st = {
    now: t, ctx: ctx, pos: S.pos, imperial: units.imperial(), twelveHour: units.imperial(), twelve: units.imperial(),
    weather: S.weather, events: calendar.upcoming(t, 36 * 3600000), steps: S.steps, stepGoal: s.stepGoal || 8000,
    watchBatt: S.watchBatt, cc: cc, here: here, home: home, abroadSince: abroad && abroad.since, awayKm: awayKm,
    settled: !!placeNow(),
    car: relevance.whereCar({ now: t, pos: S.pos, steps: S.steps, parked: store.getJson(PARKED, null), reading: tesla.whereabouts(), rodeAt: rodeAt() }),
    exploring: !!S.pos && ((ctx === CTX.WALK && (isAbroad || (awayKm != null && awayKm > 3))) ||
                           ((ctx === CTX.IDLE || ctx === CTX.VENUE) && (isAbroad || (awayKm != null && awayKm > 30))))
  };
  st.net = function (name) { return fetchers.get(name, st); };
  return st;
}

function refreshSignals() {
  if (!S.pos || settings().signals === false) return Promise.resolve();
  return fetchers.refresh(signalState(), 3).catch(function (e) { log('signals: ' + e.message); });
}

function trace(sig) {
  S.trace.push({ t: sig.now, ctx: S.decision.ctx, why: S.decision.reason, sp: S.speed, cad: S.cadence, act: S.act,
                 pos: S.pos ? [+S.pos.lat.toFixed(4), +S.pos.lon.toFixed(4)] : null, dwell: Math.round(sig.dwellMin) });
  if (S.trace.length > 120) S.trace.shift();
}

// What OpenStreetMap has at a spot (photon, as the country lookup uses): street, area, a named place.
function streetAt(p) {
  return net.getJson('https://photon.komoot.io/reverse?limit=1&lat=' + p.lat.toFixed(4) + '&lon=' + p.lon.toFixed(4), { timeoutMs: 15000 })
    .then(function (d) { return d.features && d.features[0] && d.features[0].properties || null; });
}

// ---- context data (maps, agent) -----------------------------------------------------------------
function contextData() {
  var ctx = S.decision.ctx, s = settings(), jobs = [];
  if (!S.pos) return Promise.resolve();
  if (ctx === CTX.DRIVE || ctx === CTX.RUN) {
    var foot = ctx === CTX.RUN;
    if ((!S.roads || S.roads.foot !== foot || geo.distance(S.roads.center, S.pos) > S.roads.radius * 0.5) && mayTry('roads', 2)) {
      jobs.push(osm.roads(S.pos, foot ? 1200 : 1800, foot).then(function (r) { S.roads = r; }).catch(function (e) { log('roads: ' + e.message); }));
    }
  }
  if (ctx === CTX.RUN && s.graphhopperKey && !S.route && !S.routeTried) {
    S.routeTried = true;
    jobs.push(route.loop(S.pos, s.runLoopKm || 5, s.graphhopperKey, new Date().getDate()).then(function (r) { S.route = r; })
      .catch(function (e) { log('route: ' + e.message); }));
  }
  if (ctx === CTX.SKI && (!S.skiMap || geo.distance(S.skiMap.center, S.pos) > 1500) && mayTry('skimap', 3)) {
    jobs.push(osm.skiMap(S.pos, 2500).then(function (m) { S.skiMap = m; }).catch(function (e) { log('ski map: ' + e.message); }));
  }
  jobs.push(planTrip());
  if (ctx === CTX.DRIVE) jobs.push(pickDriveDest());
  if (ctx !== CTX.DRIVE) trips.nameStops(streetAt, now());
  return Promise.all(jobs);
}

// ---- ideas picked for you (Gather's life pass: knowledge.js, ideas.js) -------------------------
// How many ideas each context has room for. Where you're busy only the 8+ ones show (compose.js).
var FEED_CTX = {};
FEED_CTX[CTX.IDLE] = 3; FEED_CTX[CTX.HOME] = 3; FEED_CTX[CTX.DESK] = 2; FEED_CTX[CTX.WALK] = 2;
FEED_CTX[CTX.RUN] = 1; FEED_CTX[CTX.SKI] = 1; FEED_CTX[CTX.VENUE] = 1;

function placeNow() {
  var s = settings();
  if (!S.pos) return '';
  if (s.home && geo.distance(s.home, S.pos) < 150) return 'home';
  if (s.work && geo.distance(s.work, S.pos) < 200) return 'work';
  return '';
}

// The ideas Gather saved that are open now, as idea cards (none when you turned ideas off).
function ideaList(split) {
  if (settings().feed === false) return [];
  var list = ideas.fromItems(split.ideas, now());
  lookUpPlaces(list);
  return list;
}

// An idea that names a place gets what Google Maps knows about it (rating, reviews, how far, a photo)
// when you have a Maps key. The AI chose the place; this only fetches it.
S.found = {};
function lookUpPlaces(cards) {
  if (!gmaps.access()) return;
  (cards || []).forEach(function (c) {
    if (!c.place || S.found[c.place] !== undefined) return;
    S.found[c.place] = null;
    gplaces.find(c.place, S.pos).then(function (info) {
      S.found[c.place] = info;
      render();
    }).catch(function (e) { log('place ' + c.place + ': ' + e.message); });
  });
}

// The ideas for now, with what Google Maps found for their places.
function feedNow(list, ctx, n, R) {
  var me = standing();
  var here = list.map(function (c) {
    var info = c.place && S.found[c.place];
    if (!info) return c;
    var km = S.pos && info.lat != null ? geo.distance(S.pos, { lat: info.lat, lon: info.lon }) / 1000 : null;
    var wants = c.show || [];
    return Object.assign({}, c, { spot: info.lat != null ? { lat: info.lat, lon: info.lon } : null, found: { rating: info.rating, count: info.count, km: km,
                                           photo: wants.indexOf('photo') >= 0 && info.photo ? info.photo : null } });
  }).filter(function (c) {   // somewhere you are, or know well, gives its place to the next idea
    return !relevance.moot({ rate: 'idea.' + c.type, body: c.body, spot: c.spot, go: true }, me);
  });
  return ideas.pick(here, now(), n, R, P.CTX_NAMES[ctx]);
}

// Once you've linked your Gemini account, a broken link is shown, not hidden.
function gemTrouble() {
  var st = mygemini.status();
  if (st.state !== 'needs_attention' && st.state !== 'not_signed_in') return null;
  return { title: 'Gemini link needs you', body: st.lastError || 'Paste fresh cookies in settings.', icon: 'alert' };
}

// ---- trips: where you're going next ------------------------------------------------------------
// Gather's trips pass asks your Gemini account (with Google Maps and your calendar) where you need to
// go and when to leave; this code fetches the real route, traffic and map for it, and keeps the
// traffic fresh as the time nears. Without such a trip, the next event with a place is one.
var TRIP_CTX = [CTX.DESK, CTX.HOME, CTX.IDLE];

// Events worth thinking about: today and tomorrow, without all-day items or shift-long blocks.
function planEvents() {
  return calendar.upcoming(now(), 30 * 3600000).filter(function (e) { return e.end - e.start < 4 * 3600000; }).slice(0, 8);
}

// The next event within 3 hours that has a location.
function ruleTrip(events) {
  var e = events.filter(function (x) { return x.location && x.start > now() && x.start - now() < 3 * 3600000; })[0];
  return e ? { to: e.location, label: text.shorten(e.title, 14), leave: e.start - 20 * 60000, arrive: e.start, why: e.title, event: e.title } : null;
}

// The trip Gather found: leaving within 3 hours, or left under 20 minutes ago.
function gatherTrip(events) {
  var t = now();
  var it = (knowledge.kb().items || []).filter(function (x) {
    return /^trip:/.test(x.about) && x.leave && x.place && x.leave - t < 3 * 3600000 && t - x.leave < 20 * 60000;
  }).sort(function (a, b) { return a.leave - b.leave; })[0];
  if (!it) return null;
  var e = knowledge.eventFor(it, events);
  // A place from the relay can be an exact spot (Billy pins it on Google Maps): no geocoding then.
  var pl = it.place, exact = pl && typeof pl === 'object' && isFinite(pl.lat) && isFinite(pl.lon);
  return { to: pl && typeof pl === 'object' ? String(pl.name || it.title) : pl, pos: exact ? { lat: pl.lat, lon: pl.lon } : null,
           label: text.shorten(it.title, 14), leave: it.leave, arrive: it.time || (e ? e.start : null), why: it.detail || it.title,
           event: e ? e.title : '', about: it.about };
}

function destination(trip) {
  var s = settings(), to = String(trip.to || '').toLowerCase();
  if (trip.pos) return Promise.resolve({ name: String(trip.to || 'Destination').slice(0, 40), pos: trip.pos });
  if (to === 'home' && s.home) return Promise.resolve({ name: 'Home', pos: s.home });
  if (to === 'work' && s.work) return Promise.resolve({ name: 'Work', pos: s.work });
  var p = places.resolveName(trip.to);
  return places.geocode(p.address, S.pos).then(function (pos) { return { name: p.name, pos: pos }; });
}

function planTrip() {
  var s = settings();
  if (S.decision.ctx === CTX.DRIVE) return Promise.resolve();   // the trip you're on stays
  if (TRIP_CTX.indexOf(S.decision.ctx) < 0 || !S.pos) { S.trip = null; return Promise.resolve(); }
  var events = planEvents();
  return Promise.resolve(gatherTrip(events) || ruleTrip(events)).then(function (t) {
    if (!t || now() > t.leave + 20 * 60000) { S.trip = null; return; }
    var same = S.trip && S.trip.to === t.to && S.trip.leave === t.leave;
    var soon = t.leave - now() < 40 * 60000;
    if (same && S.trip.route && !stale(S.trip.at, soon ? 5 : 15)) return;
    if (!mayTry('trip', 3)) return;
    return destination(t).then(function (dest) {
      if (geo.distance(dest.pos, S.pos) < 800) { S.trip = null; return; }   // already there (a campus, a car park)
      return directions.drive(S.pos, dest.pos, t.leave, gmaps.access()).then(function (r) {
        succeeded('trip');
        var same = S.trip && S.trip.to === t.to;
        // A trip home is called that, whatever the note it came from was about ("Work ends / head home").
        var home = s.home && s.home.lat != null && geo.distance(s.home, dest.pos) < 200;
        S.trip = { to: t.to, label: home ? 'Home' : t.label, leave: t.leave, arrive: t.arrive, why: t.why, event: t.event, about: t.about || '', dest: dest, route: r, at: now(),
                   pic: same ? S.trip.pic : null, pics: same ? S.trip.pics : null };
        log('trip to ' + dest.name + ': ' + Math.round(r.durationS / 60) + ' min (' + r.source + ')');
        return tripPicture(S.trip);
      });
    }).catch(function (e) { log('trip: ' + e.message); });
  });
}

// With your Maps key, the trip card shows Google's map under the route (as PebbleMaps does), cut to
// the room the watch found for the route on the card (EVT_AREA), which it keeps for next time.
var AREA = 'trip.area';
function tripArea() { return S.area || (S.area = store.getJson(AREA, null)); }

function darkFace() {
  var m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(settings().bgColor || '#FFFFFF');
  if (!m) return false;
  var c = function (h) { return Math.round(parseInt(h, 16) / 85); };
  return 2 * c(m[1]) + 3 * c(m[2]) + c(m[3]) < 9;
}

// The same road on the map: a re-plan for traffic brings a new route, mostly along the same way,
// and its picture (a dozen messages to the watch) is still right.
function routeSig(r) {
  var p = r && r.pts || [];
  if (!p.length) return '';
  var at = function (i) { var q = p[Math.min(p.length - 1, i)]; return q ? (+q.lat || +q[0] || 0).toFixed(3) + ',' + (+q.lon || +q[1] || 0).toFixed(3) : ''; };
  return [0, p.length >> 2, p.length >> 1, (3 * p.length) >> 2, p.length - 1].map(at).join(' ');
}
function sameRoad(a, b) { return a === b || !!a && !!b && routeSig(a) !== '' && routeSig(a) === routeSig(b); }

function tripPicture(trip) {
  var key = gmaps.access();
  if (!key) { trip.pic = null; return; }
  var area = tripArea();
  if (!area) return;   // the watch says where, the first time it shows the card
  var id = staticmap.areaKey(area);
  if (trip.pic && trip.pic.id === id && sameRoad(trip.pic.route, trip.route)) return;
  // The card went back to a size it had (a card dismissed, then new ones): that picture's here.
  var kept = (trip.pics || {})[id];
  if (kept && sameRoad(kept.route, trip.route)) { trip.pic = kept; return Promise.resolve(); }
  var job = trip.picJob;
  if (job && job.id === id && sameRoad(job.route, trip.route)) return job.p;   // already on its way
  job = trip.picJob = { id: id, route: trip.route };
  job.p = staticmap.picture({ area: area, style: darkFace() ? 'dark' : 'light', key: key, pts: trip.route.pts })
    .then(function (p) {
      if (trip.picJob !== job) return;   // the card moved meanwhile: a newer one is coming
      p.at = now(); p.route = trip.route; trip.pic = p; S.picError = null;
      trip.pics = trip.pics || {};
      trip.pics[id] = p;
      var ids = Object.keys(trip.pics);
      if (ids.length > 3) delete trip.pics[ids[0]];   // a few sizes' worth, not every one ever
    }, function (e) { S.picError = e.message; log('map picture: ' + e.message); });
  return job.p;
}

function sendImg(pic, force) {
  var key = pic ? pic.width + 'x' + pic.height + ':' + pic.data.length + ':' + (pic.at || 0) + ':' + (pic.id || 0) : 'none';
  if (!force && key === S.lastImg) return;
  S.lastImg = key;
  if (!pic) { sender.send({ cmd: P.CMD.IMG, imgSeq: 0, imgTotal: 0 }, 'img'); return; }
  var CH = 1000, n = Math.ceil(pic.data.length / CH), msgs = [];
  for (var i = 0; i < n; i++) {
    var m = { cmd: P.CMD.IMG, imgSeq: i, imgTotal: n, imgData: Array.prototype.slice.call(pic.data.subarray(i * CH, (i + 1) * CH)) };
    if (i === 0) { m.imgW = pic.width; m.imgH = pic.height; m.imgPal = pic.palette; if (pic.id) m.imgId = pic.id; }
    msgs.push(m);
  }
  sender.sendAll(msgs, 'img', null, retryLater('lastImg', key));   // only a whole picture counts as sent
}

// A card the agent built with a photo: the photo goes to the watch's second picture slot, cut to
// the banner across the card's top (ui_banner_h in ui.c, plus the outline). One photo at a time.
var BANNER_H = {};
BANNER_H[P.SIZE.M] = 40; BANNER_H[P.SIZE.FULL] = 84;
function sendPhoto(layout, force) {
  var c = layout.cards.filter(function (x) { return x.photo && x.photoKey && x.size !== P.SIZE.T && x.size !== P.SIZE.S; })[0];
  var w = platform() === 'emery' ? 160 : 200, h = c ? (BANNER_H[c.size] || 62) + 2 : 0;
  var key = c ? c.photoKey + ':' + w + 'x' + h + ':' + c.id : 'none';
  if (!force && key === S.lastPhoto) return;
  if (!c) {
    if (S.lastPhoto && S.lastPhoto !== 'none') sender.send({ cmd: P.CMD.IMG, imgSlot: 1, imgSeq: 0, imgTotal: 0 }, 'photo');
    S.lastPhoto = 'none';
    return;
  }
  S.lastPhoto = key;
  (c.photoKey === 'demo' ? Promise.resolve(demo.photo(w, h)) : gplaces.picture(c.photoKey, w, h)).then(function (pic) {
    if (S.lastPhoto !== key) return;
    var CH = 1000, n = Math.ceil(pic.data.length / CH), msgs = [];
    for (var i = 0; i < n; i++) {
      var m = { cmd: P.CMD.IMG, imgSlot: 1, imgSeq: i, imgTotal: n, imgData: Array.prototype.slice.call(pic.data.subarray(i * CH, (i + 1) * CH)) };
      if (i === 0) { m.imgW = pic.width; m.imgH = pic.height; m.imgPal = pic.palette; m.imgId = c.id; }
      msgs.push(m);
    }
    sender.sendAll(msgs, 'photo', null, retryLater('lastPhoto', key));
  }).catch(function (e) {
    log('photo: ' + e.message);
    setTimeout(function () { if (S.lastPhoto === key) S.lastPhoto = null; }, 10 * 60000);   // try again in a while
  });
}

// ---- driving ------------------------------------------------------------------------------------
// The kinds of card for settings, each with the shapes it can take and the pictures of them
// (lab/cardshots.js draws them; the AI's own topics and your assistant's items share their family's).
var SHAPES_BY = require('./cardshapes.json');
function cardTypes() {
  var have = SHAPES_BY[platform()] || SHAPES_BY.gabbro || {};
  return ratings.list().map(function (t) {
    var pic = have[t.key] ? t.key : /^idea\./.test(t.key) && have.idea ? 'idea' : /^know\./.test(t.key) && have.know ? 'know' : null;
    return Object.assign({}, t, { pic: pic, shapes: pic ? have[pic] : ['2x1', '2x2', '1x2', '2x3'] });
  });
}

// The categories for settings (categories.js), each with the kinds of card in it and the scores you
// gave single kinds before there were categories (settings shows them, to clear).
function cardCats() {
  var R = settings().ratings || {}, kinds = cardTypes();
  return cats.CATS.map(function (c) {
    var mine = kinds.filter(function (t) { return cats.of(t.key) === c.id; });
    var old = Object.keys(R).filter(function (k) { return R[k] && !/^cat\./.test(k) && cats.of(k.split('@')[0]) === c.id; }).map(function (k) {
      var base = k.split('@')[0];
      return { key: k, label: (ratings.labelOf(base) || base) + (k === base ? '' : ' as ' + k.slice(base.length + 1)), v: R[k] };
    });
    return { id: c.id, key: cats.key(c.id), label: c.label, icon: c.icon, color: c.color, blurb: c.blurb, layouts: c.layouts,
             kinds: mine.filter(function (t) { return t.seen; }).map(function (t) { return t.label; }).slice(0, 8), old: old };
  });
}

function platform() {
  var info = typeof Pebble !== 'undefined' && Pebble.getActiveWatchInfo ? Pebble.getActiveWatchInfo() : null;
  return info ? info.platform : 'gabbro';
}

function startDrive() {
  var s = settings();
  var still = S.lastStill && now() - S.lastStill.t < 45 * 60000 ? S.lastStill : null;
  S.driveOrigin = still || (S.pos ? { lat: S.pos.lat, lon: S.pos.lon } : null);
  S.driveRejected = [];
  S.driveHold = 0;
  S.driveEvent = null;
  S.driveTo = null;
  S.toldKey = null;
  drive.start({
    dest: null, mapsKey: gmaps.access(), imperial: units.imperial(), style: darkFace() ? 'dark' : 'light', platform: platform(),
    onFix: function (fix) { updatePosition(fix); },
    onGiveUp: function (d, why) {
      S.driveRejected.push({ lat: d.lat, lon: d.lon });
      S.driveHold = now() + 3 * 60000;   // a few minutes of plain map before guessing again
      S.driveTo = null;
      chats.note('drive', 'Dropped the guess "' + d.name + '": ' + why + '.');
    },
    // "You arrived" for a few seconds (and its buzz), then your cards, not more driving.
    onArrive: function (d) {
      if (!S.pos) return;
      S.arrived = { pos: { lat: S.pos.lat, lon: S.pos.lon }, until: now() + 15 * 60000 };
      clearTimeout(S.arriveTimer);
      S.arriveTimer = setTimeout(function () {
        if (!S.arrived || S.decision.ctx !== CTX.DRIVE) return;
        decide();
        render(true);
      }, 6000);
    },
    roads: function () { return S.roads; },
    roadName: nearestRoadName,
    tune: power.drive(power.resolve(s)).tune, puck: power.drive(power.resolve(s)).puck
  });
  S.lastImg = 'drive';
  S.driveDestTried = 0;
  pickDriveDest();
  // A navigation Billy just started may be in the connector inbox: look now, not at the next sync.
  if (knowledge.on()) knowledge.poll().then(function (changed) { if (changed && drive.active() && followTold()) render(); });
}

// Set the driving destination yourself (the shake menu, the settings chat). null: no route.
function driveTo(d) {
  if (!drive.active()) return;
  if (!d) { drive.clearDest(); S.driveHold = now() + 60 * 60000; S.driveTo = null; return; }
  S.driveTo = { name: d.name, lat: d.lat, lon: d.lon };
  drive.setDest({ name: d.name, lat: d.lat, lon: d.lon, guess: false }, null);
}

// Where you're driving to (trips.js): your plan, the next event with a place, or a place the way
// you've been going (home, work, where you often go at this time). Never where you set off from,
// never one you've already driven away from; no good guess, no route.
// Where the car (tesla.js) or a companion app says you're going beats any guess: a new one
// replaces the route, and cancelling the car's navigation drops it (no guessing for a while).
// Where something that knows told you you're going: the car's own navigation first (you're in it),
// then a Google Maps navigation that Billy started (it puts the exact place in the connector inbox).
function toldDest() {
  var ds = drive._st(), df = drive.active() && ds && ds.fix, pos = df && (!S.pos || df.t > S.pos.t) ? df : S.pos;
  var c = tesla.destination(pos, now());
  if (c && !c.none && c.lat != null) return { name: c.name, lat: c.lat, lon: c.lon, from: 'car' };
  var b = navFromInbox();
  if (b) return b;
  if (c && c.none) return { none: true, from: 'car' };
  return null;
}
function navFromInbox() {
  var t = now(), it = (knowledge.kb().items || []).filter(function (x) {
    return /^nav:/.test(x.about || '') && x.place && x.place.lat != null && x.place.lon != null &&
           (x.until == null || x.until > t) && (x.from == null || t - x.from < 6 * 3600000);
  }).sort(function (a, b) { return (b.from || 0) - (a.from || 0); })[0];
  if (!it) return null;
  if (S.pos && geo.distance(S.pos, { lat: it.place.lat, lon: it.place.lon }) < 150) return null;   // already there
  return { name: String(it.place.name || it.title || 'Destination').replace(/^(Navigating|Driving) to /i, '').slice(0, 40),
           lat: it.place.lat, lon: it.place.lon, from: 'maps' };
}
function followTold() {
  if (!drive.active()) return false;
  var t = toldDest(), cur = drive.dest();
  if (!t) return false;
  if (t.none) {
    if (S.driveTo && S.driveTo.from === 'car') { drive.clearDest(); S.driveTo = null; S.driveHold = now() + 10 * 60000; }
    return S.driveTo == null && !!S.driveHold && now() < S.driveHold;
  }
  // Only a change on the car moves the route: one you picked yourself stays until then.
  var key = t.name + '|' + t.lat.toFixed(4) + ',' + t.lon.toFixed(4), changed = key !== S.toldKey;
  S.toldKey = key;
  if (!changed && S.driveTo && !S.driveTo.from) return true;
  if (!cur || geo.distance({ lat: cur.lat, lon: cur.lon }, t) > 150) {
    log('destination from the ' + t.from + ': ' + t.name);
    S.driveTo = { name: t.name, lat: t.lat, lon: t.lon, from: t.from };
    S.driveHold = 0;
    drive.setDest({ name: t.name, lat: t.lat, lon: t.lon, guess: false }, null);
  }
  return true;
}

// Reads the car on the beat (it keeps its own pace: tesla.js); a new reading can change where
// you're driving and the cards.
function teslaStatus() { return Object.assign(tesla.status(), { url: tesla.signInUrl(), job: S.teslaJob || null }); }
function readCar() {
  // Moving at driving speed counts too: the car's route is read before the driving view starts.
  tesla.tick({ now: now(), driving: drive.active() || S.decision.ctx === CTX.DRIVE || S.speed > 6, soon: moving(), pos: S.pos }).then(function (r) {
    if (!r) return;
    if (drive.active()) followTold();
    // In gear with you in it: the driving view now, not at the next beat.
    if (!drive.active() && tesla.inDrive(S.pos, now())) decide();
    render();
  });
}
function rainSoon() {
  var h = S.weather && S.weather.hours || [];
  return h.some(function (x) { return x.t > now() && x.t < now() + 3 * 3600000 && x.pop >= 50; });
}

function pickDriveDest() {
  if (followTold()) return Promise.resolve();
  var told = S.nextDest && S.nextDest.until > now() ? S.nextDest : null;
  if (told && drive.active()) {   // you said where (or that there's nowhere) before setting off
    S.nextDest = null;
    if (told.none) S.driveHold = now() + 60 * 60000;
    else if (!S.pos || geo.distance(S.pos, told) > 800) { driveTo(told); return Promise.resolve(); }
  }
  if (!drive.active() || drive.dest() || now() < (S.driveHold || 0)) return Promise.resolve();
  var s = settings();
  var ev = calendar.upcoming(now(), 2 * 3600000).filter(function (e) { return e.location && e.start > now() - 10 * 60000; })[0];
  var geocoding = Promise.resolve();
  if (ev && (!S.driveEvent || S.driveEvent.id !== ev.id) && now() - (S.driveDestTried || 0) > 5 * 60000) {
    S.driveDestTried = now();
    geocoding = destination({ to: ev.location }).then(function (d) {
      S.driveEvent = { id: ev.id, name: d.name || text.shorten(ev.title, 20), pos: d.pos };
    }).catch(function (e) { log('drive dest: ' + e.message); });
  }
  return geocoding.then(function () {
    if (!drive.active() || drive.dest()) return;
    var g = trips.guess({
      origin: S.driveOrigin, pos: S.pos, now: now(), home: s.home, work: s.work, rejected: S.driveRejected, habits: trips.list(),
      trip: S.trip && S.trip.dest && S.trip.dest.pos ? { name: S.trip.dest.name, pos: S.trip.dest.pos } : null,
      event: S.driveEvent && ev && S.driveEvent.id === ev.id ? S.driveEvent : null
    });
    if (!g) return;
    var r = g.kind === 'trip' ? S.trip.route : null;
    if (r) r.at = S.trip.at;
    S.driveTo = { name: g.name, lat: g.pos.lat, lon: g.pos.lon };
    log('guessing ' + g.name + ' (' + g.why + ')');
    drive.setDest({ name: g.name, lat: g.pos.lat, lon: g.pos.lon, guess: true, why: g.why }, r);
  });
}

// Cards you've read (read.js): dismissed, or up when you fetched new ones.
var READ = 'ai.read';
function readNow() {
  // Builds before Dec 2026 marked the weather and your calendar read at "Fetch new cards?": start over once.
  if (!store.getJson('ai.read.v2', false)) { store.setJson(READ, []); store.setJson('ai.read.v2', true); }
  var list = store.getJson(READ, []), live = read.live(list, now());
  if (live.length !== list.length) store.setJson(READ, live);
  return live;
}
function markRead(cards) { store.setJson(READ, read.mark(readNow(), cards, now(), S.pos)); }
function onScreen() {
  try { return (JSON.parse(S.lastLayout || '{}').cards || []).filter(function (c) { return c.kind !== P.KIND.NAV; }); } catch (e) { return []; }
}

// ---- the agent you talk to (talk.js): what it sees, and what it can change ----------------------------
var HIDDEN = 'ai.hidden';
function hiddenNow() {
  var list = store.getJson(HIDDEN, []), live = list.filter(function (h) { return h.until > now(); });
  if (live.length !== list.length) store.setJson(HIDDEN, live);
  return live;
}

// The cards on the watch now, in reading order, numbered as you'd count them.
function screenCards() {
  var cards = [];
  try { cards = JSON.parse(S.lastLayout || '{}').cards || []; } catch (e) {}
  return cards.slice().sort(function (a, b) { return a.row - b.row || a.col - b.col; }).map(function (c, i) {
    var x = { n: i + 1, id: c.id, rate: c.rate || null, title: String(c.title || (c.items || '').split('\t')[0] || 'card ' + (i + 1)).slice(0, 40),
              body: String(c.body || '').slice(0, 100), prio: c.prio, pin: !!c.pin };
    if (c.priv) { x.priv = true; x.cat = cats.ofCard(c); }   // Watch Hub's AI sees it as a label (privacy.js)
    return x;
  });
}

function knownPlaces() {
  var s = settings(), cache = store.getJson('ai.geocode', {});
  var saved = places.list().map(function (p) { return { name: p.name, pos: cache[p.address.toLowerCase()] || null }; });
  var driving = drive.active();
  return trips.candidates({ origin: driving ? S.driveOrigin : S.pos, pos: S.pos, now: now(), home: s.home, work: s.work,
                            places: saved, heading: S.heading });
}

// The calendar event you're most likely driving to: one with a place, starting within the hour
// (soonest first), or else one going on now.
function eventNow() {
  var t = now(), list = calendar.upcoming(t, 60 * 60000).filter(function (e) { return e.location; });
  return list.filter(function (e) { return e.start >= t; })[0] || list[0] || null;
}

function screen() {
  var driving = drive.active(), d = driving ? drive.dest() : null, im = units.imperial();
  var ev = calendar.upcoming(now(), 6 * 3600000).filter(function (e) { return e.start > now(); })[0];
  var en = eventNow(), day = new Date(now());
  var endOfDay = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime();
  S.askEvent = en;
  return {
    time: new Date().toString().slice(0, 21), ctx: P.CTX_NAMES[S.decision.ctx], why: S.decision.reason,
    hour: day.getHours(), weekday: day.getDay() >= 1 && day.getDay() <= 5,
    driving: driving, dest: d ? { name: d.name, guess: !!d.guess, why: d.why || '' } : null,
    cards: driving ? [] : screenCards(),
    places: knownPlaces().filter(function (p) { return p.name !== 'unnamed stop'; }).slice(0, driving ? 8 : 4),
    next: ev ? composer.fmt.clock(ev.start, im) + ' ' + ev.title + (ev.location ? ' at ' + ev.location : '') : '',
    nextAt: ev ? ev.start : null,   // the times alone, for Watch Hub's AI (privacy.js)
    todayAt: calendar.upcoming(now(), endOfDay - now()).slice(0, 5).map(function (e) { return { start: e.start, end: e.end }; }),
    event: en ? { title: en.title, location: en.location, now: en.start <= now(),
                  when: en.start <= now() ? 'on now' : composer.fmt.clock(en.start, im) } : null,
    today: calendar.upcoming(now(), endOfDay - now()).slice(0, 5).map(function (e) {
      return composer.fmt.clock(e.start, im) + '-' + composer.fmt.clock(e.end, im) + ' ' + e.title + (e.location ? ' @ ' + e.location : '');
    }),
    hidden: hiddenNow().map(function (h) { return h.title; })
  };
}

function minutesText(m) { return m < 90 ? m + ' minutes' : Math.round(m / 60) + ' hours'; }
function label(key) { return ratings.labelOf(key); }

function findPlace(name) {
  var n = String(name).toLowerCase().trim(), list = knownPlaces();
  var s = settings();
  if (s.home) list.push({ name: 'Home', lat: s.home.lat, lon: s.home.lon });
  if (s.work) list.push({ name: 'Work', lat: s.work.lat, lon: s.work.lon });
  var d = drive.active() ? drive.dest() : null;
  if (d) list.push({ name: d.name, lat: d.lat, lon: d.lon });
  return list.filter(function (p) { return p.name.toLowerCase() === n; })[0] ||
         list.filter(function (p) { var m = p.name.toLowerCase(); return m.indexOf(n) >= 0 || n.indexOf(m) >= 0; })[0] || null;
}

function goTo(p) {
  if (drive.active()) { driveTo(p); return 'Route to ' + p.name + '.'; }
  S.nextDest = { name: p.name, lat: p.lat, lon: p.lon, until: now() + 2 * 3600000 };
  return 'Your next drive goes to ' + p.name + '.';
}

var SETTABLE = {
  feed: 'bool', signals: 'bool', voiceOn: 'bool', shakeMenu: 'bool', driveMode: 'bool', idleCards: ['none', 'weather', 'next', 'both'],
  workStart: [0, 23], workEnd: [0, 23], stepGoal: [1000, 50000], runLoopKm: [1, 42], battery: ['saver', 'normal', 'aggressive']
};

// One change from the agent (a shake-menu answer or a tool call). Returns what it did, in a sentence.
function act(a, cards) {
  var s = settings(), patch = {};
  if ('go' in a) {
    if (a.go === '@event') {   // "Going to <your calendar event>?": yes
      var e = S.askEvent;
      if (!e) return '';
      var title = e.title.slice(0, 30);
      if (S.driveEvent && S.driveEvent.id === e.id && S.driveEvent.pos) return goTo({ name: S.driveEvent.name, lat: S.driveEvent.pos.lat, lon: S.driveEvent.pos.lon });
      destination({ to: e.location }).then(function (d) {
        S.driveEvent = { id: e.id, name: d.name || title, pos: d.pos };
        chats.note('chat', goTo({ name: title, lat: d.pos.lat, lon: d.pos.lon }));
      }).catch(function (err) { chats.note('chat', 'Couldn\'t find ' + e.location + ': ' + err.message); });
      return 'Finding ' + title + '.';
    }
    if (!a.go) {
      if (drive.active()) { driveTo(null); return 'No route: just the map.'; }
      S.nextDest = { none: true, until: now() + 2 * 3600000 };
      return 'No route on your next drive.';
    }
    var p = findPlace(a.go);
    if (p) return goTo(p);
    if (!a.address) return '';
    var where = places.resolveName(a.go);
    places.geocode(where.address, S.pos).then(function (pos) {
      var did = goTo({ name: where.name, lat: pos.lat, lon: pos.lon });
      chats.note('chat', did);
    }).catch(function (e) { chats.note('chat', 'Couldn\'t find ' + a.go + ': ' + e.message); });
    return 'Looking up ' + a.go + '.';
  }
  if (a.read) {   // "mark as read": as the shake menu's Dismiss, for each
    var list0 = cards || screenCards(), on = onScreen(), done = [];
    a.read.forEach(function (n) {
      var sc = list0.filter(function (x) { return x.n === n; })[0], c = sc && on.filter(function (x) { return x.id === sc.id; })[0];
      if (!c) return;
      markRead([c]);
      done.push(c.name || c.title);
    });
    if (!done.length) return '';
    if (!settings().demo) render(true);
    return 'Marked as read: ' + done.join(', ') + '.';
  }
  if (a.hide != null || a.hideKey) {
    var c = a.hideKey ? (label(a.hideKey) ? { rate: a.hideKey, title: label(a.hideKey) } : null)
                      : (cards || screenCards()).filter(function (x) { return x.n === Number(a.hide); })[0];
    if (!c) return '';
    var min = Math.max(15, Math.min(24 * 60, Math.round(Number(a.minutes) || 120)));
    var key = c.rate || 'id:' + c.id;
    var list = hiddenNow().filter(function (h) { return h.key !== key; });
    list.push({ key: key, title: c.title, until: now() + min * 60000 });
    store.setJson(HIDDEN, list);
    if (/^idea\./.test(key)) ratings.feedback(key, 'hidden');
    if (!settings().demo) render(true);
    return 'Hid "' + c.title + '" for ' + minutesText(min) + '.';
  }
  if (a.less || a.more || a.score) {
    var k = String(a.less || a.more || a.score);
    if (!label(k)) return '';
    var R = Object.assign({}, s.ratings || {});
    var v = a.score ? Number(a.value) : ratings.score(R, k) + (a.more ? 2 : -2);
    // A nudge never blocks or pins on its own; set_card_score can.
    v = a.score ? Math.max(-ratings.MAX, Math.min(ratings.MAX, Math.round(v) || 0)) : Math.max(-ratings.MAX + 1, Math.min(ratings.MAX - 1, v));
    var at = a.score && a.shape ? k + '@' + a.shape : k;
    if (v) R[at] = v; else delete R[at];
    // One pinned shape per type: pinning one unpins its others.
    if (at !== k && v >= ratings.MAX) Object.keys(R).forEach(function (x) { if (x !== at && x.indexOf(k + '@') === 0 && R[x] >= ratings.MAX) delete R[x]; });
    store.set({ ratings: R });
    if (!settings().demo) render(true);
    return label(k) + (at !== k ? ' as ' + a.shape : '') + ': score ' + v + (v >= ratings.MAX ? ' (pinned' + (at !== k ? ' in that shape' : '') + ')' : v <= -ratings.MAX ? (at !== k ? ' (never that shape)' : ' (never shown)') : '') + '.';
  }
  if (a.remember) { var t = notes.add(a.remember); return t ? 'Noted: ' + t : ''; }
  if (a.block) { var rb = rules.add(a.block.words, a.block.days); if (rb) { S.plan2 && (S.plan2.why = { previous: screenNow() }); render(); } return rb ? 'Rule: ' + rb : ''; }
  if (a.unblock != null) { var gone0 = rules.remove(a.unblock); if (gone0) render(); return gone0 ? 'Removed ' + gone0 + ' rule' + (gone0 > 1 ? 's' : '') + '.' : 'No rule matched.'; }
  if (a.forget != null) { var gone = notes.remove(a.forget); return gone ? 'Forgot ' + gone + ' note' + (gone > 1 ? 's' : '') + '.' : 'No note matched.'; }
  if (a.place) {
    var nm = String(a.place.name || '').replace(/[:|\n]/g, ' ').trim().slice(0, 30), ad = String(a.place.address || '').replace(/\n/g, ' ').trim().slice(0, 120);
    if (!nm || !ad) return '';
    var lines = places.list().filter(function (x) { return x.name.toLowerCase() !== nm.toLowerCase(); }).map(function (x) { return x.name + ': ' + x.address; });
    lines.push(nm + ': ' + ad);
    store.set({ places: lines.join('\n') });
    return 'Saved ' + nm + ' (' + ad + ').';
  }
  if (a.set) {
    var kind = SETTABLE[a.set], val = a.value;
    if (!kind) return '';
    if (kind === 'bool') val = val === true || /^(true|yes|on|1)$/i.test(String(val));
    else if (Array.isArray(kind) && typeof kind[0] === 'string') { if (kind.indexOf(String(val)) < 0) return ''; val = String(val); }
    else { val = Number(val); if (!isFinite(val)) return ''; val = Math.max(kind[0], Math.min(kind[1], val)); }
    var prev = JSON.parse(JSON.stringify(s));
    patch[a.set] = val;
    store.set(patch);
    applySettings(prev);
    companion.settingsSaved();   // Billy's tab shows it too (only if Billy has been here)
    return 'Set ' + a.set + ' to ' + val + '.';
  }
  if (a.newCards) { setTimeout(function () { onEvent(P.EVT.REFRESH, 0); }, 0); return 'Picking new cards.'; }
  return '';
}

function sendAsk(msg) { sender.send(Object.assign({ cmd: P.CMD.ASK }, msg), 'ask'); }

talk.init({ screen: screen, act: act, send: sendAsk });
// Another assistant (Billy) asked the face to change something, through the connector: the face's own
// assistant handles it like a request typed in settings, in its own conversation, and answers.
knowledge.onAsk(function (text, by) {
  // What comes through the relay's inbox is private (privacy.js): never passed to Watch Hub's AI.
  if (agent.hosted()) return Promise.resolve({ reply: 'The watchface\'s AI is Watch Hub, which never gets requests from your assistants. Ask on the watch or in its settings.', error: 'hosted' });
  return talk.chat(by + ' passed on this request from you: ' + text, { kind: 'assistant' }).then(function (r) { render(); return r; });
});
knowledge.onChange(function () { render(); });   // each of Gather's answers shows as it comes

// ---- compose + map ---------------------------------------------------------------------------
function mapFor(ctx) {
  if (!S.pos) return null;
  var layers = [], radius = 900, title = '', body = '';
  if (ctx === CTX.DRIVE && drive.active()) return null;   // drive.js draws the driving map
  if (ctx === CTX.DRIVE) {
    layers = maps.roadLayers(S.roads);
    radius = 800;
    var nearest = nearestRoadName();
    title = nearest || 'Driving';
  } else if (ctx === CTX.RUN) {
    if (S.route) layers.push({ style: P.MS.ROUTE, pts: S.route.pts });
    if (S.run && S.run.trail.length > 1) layers.push({ style: P.MS.TRAIL, pts: S.run.trail });
    layers = layers.concat(maps.roadLayers(S.roads));
    radius = 700;
    title = S.route ? (settings().runLoopKm || 5) + ' km loop' : '';
  } else if (ctx === CTX.SKI) {
    // All of the ski area, fitted into the card with you on it (draw_trip): never a crop around you.
    var whole = maps.area(maps.skiLayers(S.skiMap), S.pos);
    if (!whole) return null;
    return { bytes: whole.bytes, card: { title: (S.ski && S.ski.name) || '', body: '', heading: null, area: true } };
  } else if (S.trip && S.trip.route && TRIP_CTX.indexOf(ctx) >= 0) {
    return tripMap(S.trip);
  } else {
    return null;
  }
  var bytes = maps.encode(S.pos, radius, layers);
  return { bytes: bytes, card: { title: title, body: body, heading: S.speed != null && S.speed > 1 ? S.heading : null } };
}

// The whole route, fitted to the card, coloured by traffic.
function tripMap(trip) {
  var f = maps.fit(trip.route.pts);
  var style = [P.MS.TRAFFIC_OK, P.MS.TRAFFIC_SLOW, P.MS.TRAFFIC_JAM];
  var layers = trip.route.segs.map(function (sg) { return { style: style[sg.level] || P.MS.TRAFFIC_OK, pts: sg.pts }; });
  // the route fills the square; the watch fits it around the card's words
  var bytes = maps.encode(f.center, f.radius, layers, { tolerance: 0.8 });
  return { bytes: bytes, card: { title: '', body: '', heading: null, overview: true, picture: !!trip.pic }, pic: trip.pic };
}

function nearestRoadName() {
  if (!S.roads || !S.pos) return '';
  var best = null, bestD = 60;
  S.roads.ways.forEach(function (w) {
    if (!w.name) return;
    w.pts.forEach(function (p) { var d = geo.distance(p, S.pos); if (d < bestD) { bestD = d; best = w.name; } });
  });
  return best || '';
}

function nearestLifts() {
  if (!S.skiMap || !S.pos) return [];
  return S.skiMap.lifts.map(function (l) {
    var d = Infinity;
    l.pts.forEach(function (p) { d = Math.min(d, geo.distance(p, S.pos)); });
    return { name: l.name, distM: d };
  }).sort(function (a, b) { return a.distM - b.distM; }).slice(0, 3);
}

// ---- coming back to the face ----------------------------------------------------------------------
// Leaving the face for another app stops the phone side too, so it would start over: no position,
// no weather, "idle", no plan, and a screen built from that. Instead it keeps what it knew (every
// beat, on this phone only) and, back within half an hour, puts the screen you left straight back
// up and carries on from there.
var WARM = 'ai.warm', WARM_FOR = 30 * 60000;
function saveWarm() {
  var p = S.plan2;
  store.setJson(WARM, { at: now(), pos: S.pos, speed: S.speed, weather: S.weather, dwell: S.dwell, ctxState: S.ctxState, decision: S.decision,
                        venues: S.venues, layout: S.lastLayout || '',
                        plan: p && p.plan ? { plan: p.plan, sig: p.sig, lastTry: p.lastTry } : null });
}
function restoreWarm() {
  var w = store.getJson(WARM, null), sh = shown();
  if (sh.layout && now() - (sh.at || 0) < SHOWN_FOR && !(w && w.at && now() - w.at <= WARM_FOR)) {
    // Too long ago for its facts, but the cards you left are still what the watch shows until the
    // first refresh, which comes once the facts are in.
    w = { at: now(), layout: sh.layout, factless: true };
  }
  if (!w || !w.at || now() - w.at > WARM_FOR) return false;
  if (w.pos) S.pos = w.pos;
  if (w.speed != null) S.speed = w.speed;
  if (w.weather) S.weather = w.weather;
  if (w.dwell) S.dwell = w.dwell;
  if (w.ctxState) S.ctxState = w.ctxState;
  if (w.decision && w.decision.ctx !== CTX.DRIVE) S.decision = w.decision;
  if (w.ctxState && w.ctxState.ctx === CTX.DRIVE) S.ctxState = context.newState();
  if (Array.isArray(w.venues)) S.venues = w.venues;
  if (w.plan && w.plan.plan) S.plan2 = { plan: w.plan.plan, sig: w.plan.sig || '', busy: false, lastTry: w.plan.lastTry || 0, why: null };
  var layout = null;
  try { layout = sh.layout || w.layout ? JSON.parse(sh.layout || w.layout) : null; } catch (e) { layout = null; }
  // Not a driving view: the drive itself starts over, so its old screen would be out of date.
  if (layout && layout.cards && layout.cards.some(function (c) { return c.kind === P.KIND.NAV; })) layout = null;
  if (layout && layout.cards && layout.cards.length) {
    S.prevPos = packer.positions(layout.cards);
    sendLayout(layout, true);
    S.warm = true;
    if (!sh.sig) {   // saved before refreshes were kept apart: the screen was put up when it was saved
      S.shown = { at: w.at, tickAt: w.at, ctx: layout.ctx, sig: layoutSig(layout), keys: layout.cards.map(read.keyOf), layout: S.lastLayout };
      saveShown();
    }
  }
  log('back on the face: ' + (w.factless ? 'the screen you left' : Math.round((now() - w.at) / 1000) + ' s later'));
  return true;
}

function render(force) {
  if (settings().demo) return;
  expireCards();
  var s = settings(), ctx = S.decision.ctx;
  var m = mapFor(ctx);
  var venue = S.venues[0] ? Object.assign({}, S.venues[0]) : null;
  if (venue) venue.hoursText = osm.hoursToday(venue.hours, now(), units.imperial()).text;
  var known = knowledge.split(knowledge.kb(), now(), calendar.all()), idea = ideaList(known);
  // What your car wants you to know (tesla.js) reads like anything else the face knows.
  var car = tesla.attention({ now: now(), pos: S.pos, rainSoon: rainSoon() });
  if (car.length) known.cards = known.cards.concat(car).sort(function (a, b) { return b.importance - a.importance; });
  var data = {
    ctx: ctx, now: now(), imperial: units.imperial(), twelveHour: units.imperial(),
    weather: S.weather, events: calendar.upcoming(now(), 12 * 3600000), steps: S.steps, cadence: S.cadence,
    speed: S.speed, run: S.run, venue: venue,
    ski: { name: S.ski && S.ski.name, lifts: nearestLifts() },
    map: m ? m.card : null, idleCards: S.showAll === ctx ? 'both' : s.idleCards,
    drive: drive.active() ? { to: drive.dest() ? drive.dest().name : '' } : null,
    feed: FEED_CTX[ctx] || S.showAll === ctx ? feedNow(idea, ctx, FEED_CTX[ctx] || 2, s.ratings) : [],
    feedAll: ideas.live(idea, now(), s.ratings), ratings: s.ratings || {}, linkTrouble: FEED_CTX[ctx] && ctx !== CTX.DESK ? gemTrouble() : null,
    trip: S.trip, insight: ctx === CTX.DESK ? gemTrouble() : null, tripWeather: S.trip ? weather.at(S.weather, S.trip.leave) : null,
    sunsetMs: S.weather && S.weather.sunsetMs, workEnd: s.workEnd,
    signals: s.signals === false ? [] : signals.collect(signalState()),
    hidden: hiddenNow().map(function (h) { return h.key; }),
    read: readNow(), here: S.pos, me: standing(),
    votes: history.all(),
    knowledge: known.cards.filter(function (it) { return !S.trip || !S.trip.about || it.about !== S.trip.about; })   // the trip card says it
  };
  data.prev = S.prevPos;
  data.platform = platform();
  data.plan = S.plan2 && S.plan2.plan;
  data.fitOn = (agent.ready() || agent.webFirst('fit')) && s.composer !== false;
  data.fitCache = fitCache();
  S.lastData = data;
  var cands = composer.build(data);
  noteLeftOut(data.leftOut);
  var layout = dismissedFilter(composer.arrange(data, cands), ctx);
  maybePlan(data, cands);
  maybeFit(data, layout);
  layout.driveOff = !!S.driveWanted;   // the shake menu offers "Driving mode?"
  var why = refreshWhy(layout, data, force);
  if (why === 'hold') return;
  if (!why || why === 'locked') { between(layout, data, m); return; }
  deliver(layout, m, force, why);
}

// Cards left out as out of date, moot or saying too little: in the log when that changes.
function noteLeftOut(list) {
  var line = (list || []).map(function (x) { return x.title + ' (' + x.why + ')'; }).join(', ');
  if (line && line !== S.leftOut) log('left out: ' + line);
  S.leftOut = line;
}

// ---- refreshes: the phone prepares, the watch changes rarely and all at once -----------------------
// Every render makes the screen the face would show now, but the watch gets a new set of cards
// only at a refresh: you asked (shake menu, the agent, Billy, settings), the situation changed
// (you arrived, set off, woke), something urgent came up, a card on it is over or read, or it's
// time (the battery profile's "new cards every"). In between, only numbers on the cards already up
// change (a countdown, the temperature), quietly and not every minute. When the agent is laying
// out the screen just then, the refresh waits for it (a little), so the screen changes once.
var SHOWN = 'ai.shown', SHOWN_FOR = 12 * 3600000, SEEN = 'ai.life';   // (not ai.seen: ratings.js keeps that)
function shown() { return S.shown || (S.shown = store.getJson(SHOWN, null) || {}); }
function saveShown() { store.setJson(SHOWN, S.shown || {}); }
function seen() { return S.seen || (S.seen = store.getJson(SEEN, {}) || {}); }
function layoutSig(l) {
  return (l.calm ? 'calm|' : '') + (l.cards || []).map(function (c) { return read.keyOf(c) + '@' + c.size + ':' + c.col + ',' + c.row; }).join('|');
}
function prioOf(c) { return c.origPrio != null ? c.origPrio : c.prio || 0; }
function refreshMs() { return (power.resolve(settings()).refresh || 15) * 60000; }

var LOCK_MS = 5 * 60000;
function refreshWhy(layout, data, force) {
  var t = now(), sh = shown(), st = planState();
  if (drive.active() || layout.ctx === CTX.DRIVE) return 'drive';   // the driving view keeps its own pace
  if (S.warm) return null;   // back on the face: the screen you left stays until the facts are in
  var why = force === true ? 'asked' : S.refreshAsk || null;
  if (!why) {
    if (!S.lastLayout) why = 'first';
    else if (sh.ctx !== layout.ctx) why = 'situation';
    else {
      if (layoutSig(layout) === sh.sig) return null;
      var have = {};
      (data.pool || []).concat(layout.cards).forEach(function (c) { have[read.keyOf(c)] = true; });
      var keys = sh.keys || [];
      if (keys.some(function (k) { return !have[k]; })) why = 'over or read';
      else if (layout.cards.some(function (c) { return prioOf(c) >= read.URGENT && keys.indexOf(read.keyOf(c)) < 0; })) why = 'urgent';
      else if (t - (sh.at || 0) >= refreshMs()) why = 'time';
      else return null;
    }
  }
  // A screen stays up at least LOCK_MS, whatever the phone learns meanwhile (new scores, better
  // words, a card over, a new place): the face doesn't shuffle under you, and the watch wakes its
  // radio less. Only what you do (a dismiss, new cards, the shake menu, settings) changes it sooner,
  // and the driving view coming or going. Its numbers still move (between()).
  var since0 = t - (sh.at || 0);
  // Nor does the sleep screen (no cards) hold you to it once you're up.
  if (force !== true && why !== 'first' && why !== 'retry' && why !== 'woke' && S.lastLayout && sh.ctx !== CTX.DRIVE && sh.ctx !== CTX.SLEEP && since0 < LOCK_MS) {
    clearTimeout(S.lockTimer);
    S.lockTimer = setTimeout(function () { S.lockTimer = null; render(); }, LOCK_MS - since0 + 500);
    if (S.lockTimer && S.lockTimer.unref) S.lockTimer.unref();
    return 'locked';
  }
  // The agent is scoring the cards: wait for it a little, so the screen changes once. Never when you
  // asked (a dismiss, new cards): the rules have the next cards ready, the agent's scores come later.
  if ((st.busy || S.fitBusy) && force !== true) {
    var limit = why === 'asked' || why === 'woke' ? 45000 : why === 'urgent' ? 8000 : 30000, since = st.busySince || t;
    if (t - since < limit) {
      S.refreshAsk = why;
      clearTimeout(S.holdTimer);
      S.holdTimer = setTimeout(function () { S.holdTimer = null; render(); }, limit - (t - since) + 200);
      return 'hold';
    }
  }
  return why;
}

function deliver(layout, m, force, why) {
  var t = now();
  S.refreshAsk = null;
  clearTimeout(S.holdTimer); S.holdTimer = null;
  S.prevPos = packer.positions(layout.cards);
  ratings.saw(layout.cards, t);
  history.note(layout.cards, t);
  var hasMap = m && layout.cards.some(function (c) { return c.kind === P.KIND.MAP; });
  if (hasMap) sendMap(m.bytes, force);
  // the picture goes before the layout that shows it (while driving, drive.js sends its own)
  if (!drive.active()) sendImg(hasMap && m.pic ? m.pic : null, force);
  var before = S.lastLayout;
  sendLayout(layout, force);
  sendPhoto(layout, force);
  sendAlts(cardNames(layout), force);
  if (why === 'drive' && S.lastLayout === before && shown().ctx === layout.ctx) return;
  S.shown = { at: t, tickAt: t, ctx: layout.ctx, sig: layoutSig(layout), keys: layout.cards.map(read.keyOf), layout: S.lastLayout };
  saveShown();
  S.seen = life.note(seen(), layout.cards, t, read.keyOf);
  store.setJson(SEEN, S.seen);
  if (S.lastLayout !== before) log('new cards (' + why + ')');
}

// Between refreshes: the cards on the watch stay; only their numbers move (a countdown, the
// temperature), every 5 minutes, or every minute while one is close. And their pictures, which the
// watch loses when the face restarts, go back to it.
function digitless(c) { return [c.title, c.body, c.items].join('\u0001').replace(/\d+/g, '#'); }
function sent(c) { return JSON.stringify([c.title, c.body, c.items, c.value, viz.bytes(c) || null]); }
function between(layout, data, m) {
  if (S.warm || !S.lastLayout) return;
  var cur;
  try { cur = JSON.parse(S.lastLayout); } catch (e) { return; }
  var t = now(), sh = shown();
  var map = (cur.cards || []).some(function (c) { return c.kind === P.KIND.MAP; });
  if (map && m && layout.cards.some(function (c) { return c.kind === P.KIND.MAP; })) { sendMap(m.bytes); sendImg(m.pic || null); }
  sendPhoto(cur);
  var close = (cur.cards || []).some(function (c) { return prioOf(c) >= 8; });
  if (t - (sh.tickAt || 0) < (close ? 60000 : 5 * 60000)) return;
  sh.tickAt = t;
  var byKey = {};
  layout.cards.concat(data.pool || []).forEach(function (c) { var k = read.keyOf(c); if (!byKey[k]) byKey[k] = c; });
  var changed = false;
  var cards = (cur.cards || []).map(function (c) {
    var p = byKey[read.keyOf(c)];
    if (!p) return c;
    var q = p.size === c.size && p.col === c.col && p.row === c.row ? p : packer.shortForm(Object.assign({}, p, { size: c.size, col: c.col, row: c.row }), platform());
    if (q.kind !== c.kind || digitless(q) !== digitless(c)) return c;
    var n = Object.assign({}, q, { id: c.id, size: c.size, col: c.col, row: c.row });
    if (sent(n) !== sent(c)) changed = true;
    return n;
  });
  if (changed) {
    sendLayout(Object.assign({}, cur, { cards: cards }));
    sh.layout = S.lastLayout;
  }
  saveShown();
}

// Cards whose time on the watch is up (life.js) are read: the next render leaves them out, and
// the screen they leave is a refresh.
function expireCards() {
  if (!S.lastLayout || drive.active()) return;
  var cur = [];
  try { cur = JSON.parse(S.lastLayout).cards || []; } catch (e) { return; }
  var due = life.due(seen(), cur, now(), read.keyOf);
  if (!due.length) return;
  markRead(due);
  due.forEach(function (c) { delete S.seen[read.keyOf(c)]; });
  store.setJson(SEEN, S.seen);
  log('read by now: ' + due.map(function (c) { return c.name || c.title; }).join(', '));
}

// What your assistant knows (knowledge.js): with the connector on, tell the relay what the watch
// shows (and, if you allow it, roughly where you are) and take what your assistant has learned
// since; with it off or not set up, ask your signed-in Gemini account when it's time. Then show it.
function syncRelay(force) {
  if (!knowledge.source()) return force ? Promise.reject(new Error('Make a connector link, or sign in to your Gemini account')) : Promise.resolve(false);
  var cards = [];
  try { cards = (JSON.parse(S.lastLayout || '{}').cards || []).map(function (c) { return { title: c.title, body: c.body, about: c.about || '' }; }); } catch (e) {}
  var ctx = S.decision.ctx, named = S.plan2 && S.plan2.plan && S.plan2.plan.situation;
  var snap = { place: placeNow() || (ctx === CTX.VENUE && S.venues[0] ? S.venues[0].name : ctx === CTX.SKI && S.ski && S.ski.name ? S.ski.name : ''),
               moving: S.speed == null ? '' : S.speed > 6 ? 'driving' : S.speed > 1 ? 'walking' : 'still', situation: named || P.CTX_NAMES[ctx] || '' };
  // For Gather on the phone (never sent to the relay): roughly where, and for an AI key, your calendar and notes.
  var gather = knowledge.source() === 'gemini' ? {
    ski: ctx === CTX.SKI && S.ski && S.ski.name ? S.ski.name : '',   // the mountain pass looks up its lifts and news
    pos: S.pos ? { lat: S.pos.lat, lon: S.pos.lon } : null, asleep: ctx === CTX.SLEEP || drive.active() || resting(),
    events: calendar.upcoming(now(), 12 * 3600000).slice(0, 8).map(function (e) {
      return composer.fmt.clock(e.start, true) + ' ' + e.title + (e.location ? ' @ ' + e.location : '');
    }),
    about: (settings().profile ? [String(settings().profile).slice(0, 600)] : []).concat(notes.all().map(function (n) { return n.text; })).slice(0, 12)
  } : {};
  snap = Object.assign(gather, snap);
  return knowledge.sync({ cards: cards, situation: named || P.CTX_NAMES[ctx] || '' }, snap, force).then(function (changed) {
    if (changed && drive.active()) followTold();
    if (changed) render();
    return changed;
  });
}

// After "Clear the screen?" the face stays clear until there's a new reason for cards: a different
// context, or a kind of card that wasn't up when you dismissed (an event coming up, a trip, the
// driving view). New picks from the agent alone don't count.
function isFeed(id) { return id >= composer.ID.FEED && id < composer.ID.FEED + 10; }

// ---- the composer: your AI lays out the screen (composer.js) ------------------------------------
// Asked again when what's on offer changes, after a dismiss or "Fetch new cards?", or after an
// hour and a half; never more than every 30 minutes otherwise (what's on offer changes with each
// gather round, about as often). Between plans each render applies the last one
// to fresh values. No AI key, or the composer off in settings: the rules lay out the screen.
var PLAN_AGE = 90 * 60000;
// AI usage (settings, AI usage: often | normal | light; stored as gatherPace, which also paces
// Gather): how often the screen is planned again and the words catch up without a reason.
// More usage: fresher, better-chosen cards sooner, and more AI calls (cost on your key).
var USAGE_PLAN_MIN = { often: 20, normal: 30, light: 60 }, USAGE_FIT_MIN = { often: 15, normal: 30, light: 60 };
function usage() { var u = settings().gatherPace; return USAGE_PLAN_MIN[u] ? u : 'normal'; }
function planGap() { return USAGE_PLAN_MIN[usage()] * 60000; }
function fitIdle() { return USAGE_FIT_MIN[usage()] * 60000; }
function planState() { return S.plan2 || (S.plan2 = { plan: null, sig: '', busy: false, lastTry: 0, why: null }); }

function screenNow() {
  try {
    return (JSON.parse(S.lastLayout || '{}').cards || []).map(function (c) {
      return { title: c.name || c.title, size: screenPlan.GRID_NAME[c.size] || '2x1' };
    });
  } catch (e) { return []; }
}

// ---- words for the room (fit.js) -------------------------------------------------------------------
// The screen about to go up, the one the next rotation brings, and each one a dismiss would bring:
// the cards on them your AI may word, whose words don't fit the room they got, are written again
// for it, in one call, ahead of time. That call goes when the screens change for a reason: a new
// plan landed, or you asked (new cards, a dismiss, back on your wrist). Between those, the screens
// rotate on what's written, and a card without its words wears the rules' words; at most every
// fitIdle() (AI usage) a call catches up. A refresh waits for the words a little; a dismiss doesn't (they
// follow, a moment later). A failed call waits FIT_BACKOFF, and tries again if it was due.
var FIT = 'ai.fit', FIT_GAP = 2 * 60000, FIT_BACKOFF = 10 * 60000;   // and fitIdle(): AI usage
function fitCache() { return S.fits || (S.fits = store.getJson(FIT, {}) || {}); }
function fitScreens(data, layout, nowOnly) {
  var pool = {};
  (data.pool || []).forEach(function (c) { pool[c.id] = c; });
  // The card as the rules made it, where it was placed (not the short form sent to the watch).
  function placed(cards) { return (cards || []).map(function (c) { return pool[c.id] ? Object.assign({}, pool[c.id], { size: c.size, col: c.col, row: c.row }) : c; }); }
  var screens = [placed(layout.cards)];
  if (nowOnly) return screens;
  function after(gone) {
    var d = Object.assign({}, data, { read: read.mark(data.read || [], gone, data.now, data.here), prev: packer.positions(layout.cards) });
    var l = composer.arrange(d, composer.build(d));
    var by = {};
    (d.pool || []).forEach(function (x) { by[x.id] = x; });
    return (l.cards || []).map(function (x) { return by[x.id] ? Object.assign({}, by[x.id], { size: x.size, col: x.col, row: x.row }) : x; });
  }
  // The next rotation: these cards have had their turn.
  var all = (layout.cards || []).filter(function (c) { return c.kind !== P.KIND.NAV && pool[c.id]; }).map(function (c) { return pool[c.id]; });
  if (all.length) screens.push(after(all));
  (layout.cards || []).forEach(function (c) {
    if (c.kind === P.KIND.NAV || !pool[c.id]) return;
    screens.push(after([pool[c.id]]));
  });
  return screens;
}
// On Watch Hub's AI a private card is never worded by the AI: its own lines (written by your Gemini)
// are measured here and the longest that fits is used, at once, with no call (fit.fromLines).
function fillPrivate(screens, data, t) {
  var reqs = fit.needs(screens, fitCache(), data.platform, screenPlan.ref, t).filter(function (q) { return q.card.priv; });
  if (!reqs.length) return;
  var got = fit.fromLines(reqs, data.platform, t);
  S.fits = fit.merge(fitCache(), got, t);
  store.setJson(FIT, S.fits);
  var onIt = {};
  try { (JSON.parse(S.lastLayout || '{}').cards || []).forEach(function (c) { onIt[c.id] = true; }); } catch (e) {}
  var shown = reqs.some(function (q) {
    return q.spots.some(function (sp) { return !got[sp.key].failed; }) && (screens[0] || []).some(function (c) { return onIt[c.id] && screenPlan.ref(c) === q.ref; });
  });
  if (shown) S.refreshAsk = S.refreshAsk || 'fitted';
  if (reqs.some(function (q) { return q.spots.some(function (sp) { return !got[sp.key].failed; }); })) setTimeout(function () { render(); }, 0);
}
function maybeFit(data, layout) {
  if (!data.fitOn || S.fitBusy || !layout.cards || !layout.cards.length || layout.ctx === CTX.DRIVE || resting()) return;
  // Your Gemini account (free, and your own) words every card in full; Watch Hub's AI only public ones.
  var t = now(), since = t - (S.fitTry || 0), web = agent.webFirst('fit'), onHub = agent.hosted(), hosted = onHub && !web;
  if (hosted) fillPrivate(fitScreens(data, layout, true), data, t);   // the screen going up: every time, it costs nothing
  if (since < FIT_GAP || (!web && (agent.budgetLeft() <= 5 || agent.paused()))) return;
  var due = S.fitDue || S.refreshAsk === 'asked' || S.refreshAsk === 'woke';
  if (!due && since < fitIdle()) return;
  var screens = fitScreens(data, layout);
  if (hosted) fillPrivate(screens, data, t);   // and the screens to come
  var reqs = fit.needs(screens, fitCache(), data.platform, screenPlan.ref, t);
  if (hosted) reqs = privacy.forHub('fit', reqs);   // only public cards go to Watch Hub
  S.fitDue = false;
  if (!reqs.length) return;
  S.fitBusy = true;
  S.fitTry = t;
  stats.ai(t, 'fit');
  agent.ask(fit.system(), fit.prompt(reqs), {
    quick: true, maxTokens: 1500, purpose: 'fit', private: web && onHub,
    onHub: function () { reqs = privacy.forHub('fit', reqs); return reqs.length ? fit.prompt(reqs) : null; }
  }).then(function (json) {
    var got = fit.clean(json, reqs, data.platform, now(), screenPlan.madeUp, screenPlan.factsOf);
    S.fits = fit.merge(fitCache(), got, now());
    store.setJson(FIT, S.fits);
    var ok = reqs.filter(function (q) { return q.spots.some(function (sp) { return !got[sp.key].failed; }); }).length;
    log('fit: ' + ok + ' of ' + reqs.length + ' cards worded for their room');
    // Cards on the watch now that got their words: up now (the same cards, better words).
    var onIt = {};
    try { (JSON.parse(S.lastLayout || '{}').cards || []).forEach(function (c) { onIt[c.id] = true; }); } catch (e) {}
    if (ok && reqs.some(function (q) { return q.spots.some(function (sp) { return !got[sp.key].failed; }) && (layout.cards || []).some(function (c) { return onIt[c.id] && screenPlan.ref(c) === q.ref; }); }))
      S.refreshAsk = S.refreshAsk || 'fitted';
  }).catch(function (e) { S.fitTry = now() + FIT_BACKOFF - FIT_GAP; S.fitDue = S.fitDue || due; log('fit: ' + e.message); }).then(function () {
    S.fitBusy = false;
    // On Watch Hub, private cards your Gemini account couldn't word get their words on the phone.
    if (web && onHub) fillPrivate(screens, data, now());
    render();
  });
}

function maybePlan(data, cands) {
  var st = planState(), s = settings();
  if (!(agent.ready() || agent.webFirst('screen')) || s.composer === false) { st.plan = null; return; }
  if (data.ctx === CTX.DRIVE || data.ctx === CTX.SLEEP || !cands.length || st.busy || resting()) return;
  var sig = screenPlan.signature(data.ctx, cands), t = now(), why = st.why, woke = !!st.wake;
  var stale = !st.plan || st.sig !== sig || t - st.plan.at > PLAN_AGE;
  if (!why && !woke && (!stale || t - st.lastTry < planGap())) return;
  if (!why && agent.budgetLeft() <= 5) return;   // leave some for the shake menu
  if (agent.paused()) return;                      // out of credit or rate-limited: the rules lay it out
  st.busy = true;
  st.busySince = t;
  st.lastTry = t;
  st.why = null;
  st.wake = false;
  var R = s.ratings || {}, likes = [], dislikes = [];
  Object.keys(R).forEach(function (k) {
    var v = ratings.score(R, k), lab = ratings.labelOf(k);
    if (!lab || !v) return;
    (v > 0 ? likes : dislikes).push(lab);
  });
  var kb = knowledge.kb();
  var aboutMe = notes.all().map(function (n) { return n.text; }).concat((kb.notes || []).map(function (n) { return n.text; }).filter(function (t) { return !notes.vague(t); }))
    .concat(knowledge.backgroundLines(kb, t, calendar.all()));   // what's further off: to know, not to show
  if (s.profile) aboutMe.unshift(String(s.profile).slice(0, 400));
  aboutMe = rules.lines().concat(aboutMe);   // your rules first: the face enforces them, and the plan shouldn't fight them
  var w = S.weather, voted = history.taste();
  var input = {
    now: t, cands: cands, about: aboutMe.slice(0, 30), likes: likes.slice(0, 12), dislikes: dislikes.slice(0, 12),
    likedCards: voted.liked, dislikedCards: voted.disliked,
    twelve: !!data.twelveHour, situation: { ctx: P.CTX_NAMES[data.ctx], place: placeNow() || (data.ctx === CTX.VENUE && S.venues[0] ? S.venues[0].name : ''),
                 moving: S.speed == null ? '' : S.speed > 6 ? 'driving' : S.speed > 1 ? 'walking' : 'still',
                 weather: w ? w.temp + '° ' + w.text : '' },
    previous: why ? why.previous : screenNow(), dismissed: why && why.dismissed, fresh: !!(why && why.fresh),
    read: read.titles(readNow(), t).slice(-15)
  };
  stats.ai(t, 'screen');
  // On Watch Hub's AI: private cards as labels, nothing known about you (privacy.js).
  // Your Gemini account first (free, and your own: it gets everything); if it can't, Watch Hub gets the labels version.
  var web = agent.webFirst('screen');
  var hub = !web && agent.hosted() ? privacy.forHub('screen', input) : null;
  // The watch's thinking dots only when you're waiting for this screen: you asked for new cards or
  // dismissed one, or there's no plan yet. A routine re-plan happens quietly.
  var ask = agent.ask(screenPlan.system(platform()), screenPlan.prompt(hub ? hub.input : input), {
    quick: true, maxTokens: 4000, purpose: 'screen', private: web && agent.hosted(),
    onHub: function () { hub = privacy.forHub('screen', input); return screenPlan.prompt(hub.input); }
  });
  var first = !st.plan;
  (first ? busy.track(ask) : ask).then(function (json) {
    st.busy = false;
    if (hub) json = privacy.fromHub('screen', json, hub.labels);
    var plan = screenPlan.clean(json, cands, now(), platform(), input.about.concat([input.situation.weather || '']));
    if (!plan) { log('composer: no usable plan'); if (S.refreshAsk) render(); return; }
    if (hub) plan.hub = true;   // its own cards were written from labels: nothing private in them
    st.plan = plan;
    st.sig = sig;
    S.fitDue = true;   // the cards it picked get their words, for this screen and the next ones, in one go
    // The first scores (none before, or after a reset) go up now. Otherwise they wait for the next
    // refresh, ready: the screen you're looking at doesn't reshuffle under you.
    if (first || !S.lastLayout) S.refreshAsk = S.refreshAsk || 'asked';
    if (woke) S.refreshAsk = S.refreshAsk || 'woke';   // back on your wrist: the new plan goes up now
    log('composer: ' + (plan.situation || '') + ' · ' + plan.cards.map(function (p) {
      return (p.own ? 'own:' + p.own.title : p.ref) + ' ' + Math.round(p.score * 10) / 10;
    }).join(', '));
    render();
  }).catch(function (e) { log('composer: ' + e.message); }).then(function () { st.busy = false; });
}

function dismissedFilter(layout, ctx) {
  if (S.showAll !== null && S.showAll !== ctx) S.showAll = null;
  var d = S.dismissed;
  if (!d) return layout;
  var fresh = layout.cards.some(function (c) { return !isFeed(c.id) && !d.ids[c.id]; });
  if (d.ctx !== ctx || fresh) { S.dismissed = null; return layout; }
  return Object.assign({}, layout, { cards: [], calm: false });
}

// The shake menu's "Dismiss a card?" list: each card on screen, in reading order, as "id:name". The
// watch asks "Dismiss <name>?" for each. A name says what the card is about, not its countdown.
function cardNames(layout) {
  return ((layout && layout.cards) || []).filter(function (c) { return c.kind !== P.KIND.NAV; })
    .sort(function (a, b) { return a.row - b.row || a.col - b.col; }).map(function (c) {
      var lab = c.rate && !/^(idea|sig|know)\./.test(c.rate) ? label(c.rate) : null;
      var n = c.name || lab || c.title || 'this card';
      return c.id + ':' + text.fitBytes(String(n).replace(/[\t:]/g, ' ').slice(0, 24), 31);
    });
}

// ---- the beat ------------------------------------------------------------------------------------
function beat(force) {
  if (settings().demo) return;
  if (S.working && !force) return;
  S.working = true;
  S.beat++;
  mygemini.keepAlive();   // keeps the Gemini sign-in fresh between questions
  companion.refresh(now());   // is Billy Companion there to ask your Gemini? (through the watch)
  var wantFix = force || !S.pos || moving() || leavingSoon() || stale(S.pos.t, power.resolve(settings()).fixStill - 0.5) || dwellMin() >= 2 && dwellMin() < 6;
  var fixP = wantFix ? geo.getPosition(moving()).catch(function (e) { log(e.message); return null; }) : Promise.resolve(null);
  fixP.then(function (fix) {
    var moved0 = fix && S.pos ? geo.distance(S.pos, fix) : 0;
    updatePosition(fix);
    // Picking up speed, or far from the last fix: look again in 20 seconds, closely (GPS, with its
    // speed), rather than in a few minutes, so driving starts sooner.
    if (fix && (S.speed > 5 || moved0 > 250) && settings().driveMode !== false && S.decision.ctx !== CTX.DRIVE && !S.quickBeat)
      S.quickBeat = setTimeout(function () { S.quickBeat = null; beat('quick'); }, 20000);
    var ds = drive._st();
    if (fix && ds && (!ds.fix || fix.t - ds.fix.t > 30000)) drive.feed(fix);
    return refreshCommon();
  }).then(function () {
    decide();
    // Back on the face with what it knew a moment ago: the screen you left is already up, so
    // nothing is drawn from half the facts; the next render, with everything fetched, decides.
    // 'fresh': you asked for new cards; they're up already, made from what the phone had.
    if (!S.warm && force !== 'fresh') render(force === true);
    return Promise.all([contextData(), refreshSignals()]);
  }).then(function () {
    S.warm = false;   // the facts are in: this render may refresh, if one is due
    render();   // after "Fetch new cards" (already up, from what the phone had): only what changed since
    saveWarm();
    sendHb();
    var full = S.wakeFull;
    S.wakeFull = false;
    syncRelay(full ? 'wake' : false).catch(function (e) { log('knowledge: ' + e.message); }).then(function () {
      if (!full) return;
      planState().wake = true;          // a new plan, whatever its age
      S.refreshAsk = S.refreshAsk || 'woke';
      render();
    });
    readCar();
  }).catch(function (e) {
    log('beat failed: ' + (e && e.message));
  }).then(function () {
    S.working = false;
    S.warm = false;
  });
}

// One card off the screen: you've read it (read.js). It stays away while it's the same news and the
// rest are laid out again at once to use its room. Saying so isn't saying it was useless: that's
// the thumbs-down at "Why?" (demote()).
function layoutCard(id) {
  try { return (JSON.parse(S.lastLayout || '{}').cards || []).filter(function (c) { return c.id === id; })[0] || null; } catch (e) { return null; }
}

function dismissOne(id) {
  if (settings().demo) { S.demoIndex++; showDemo(true); return; }
  var c = layoutCard(id);
  if (!c) return;
  talk.said('Dismiss ' + (c.name || c.title));
  markRead([c]);
  S.lastDismissed = { id: id, rate: c.rate || '', key: read.keyOf(c), title: c.name || c.title, at: now() };
  chats.note('chat', 'You marked "' + (c.name || c.title) + '" as read from the shake menu.');
  render(true);
}

// Back to neutral: what you (and the agents, for you) said about cards. Your scores, category and
// layout scores, thumbs on single cards, the agents' block rules, the card settings they can change,
// hidden and read cards, and the agent's own tally of what you dismissed. Not your notes (what the
// face knows about you: settings lists them), keys, places or the look.
function resetPreferences() {
  var D = store.DEFAULTS;
  store.set({ ratings: {}, feed: D.feed, signals: D.signals, idleCards: D.idleCards });
  rules.clear();
  history.clearVotes();
  ratings.resetTopics();
  [HIDDEN, READ].forEach(function (k) { store.setJson(k, []); });
  S.seen = {}; store.setJson(SEEN, {});
  S.dismissed = null; S.lastDismissed = null; S.showAll = null;
  var ps = planState(); ps.plan = null; ps.sig = ''; ps.why = { fresh: true, previous: screenNow() };
  chats.note('chat', 'You reset your card preferences to neutral in settings.');
  log('card preferences reset');
  if (!settings().demo) render(true);
}

// "Why?": a shake for "it was not relevant". That kind of card scores lower from now on.
function demote(id) {
  if (settings().demo) return;
  var d = S.lastDismissed && S.lastDismissed.id === id ? S.lastDismissed : null;
  var c = d || layoutCard(id);
  if (!c) return;
  var rate = c.rate || '';
  if (/^(idea|know)\./.test(rate)) ratings.feedback(rate, 'hidden');
  var did = rate && label(rate) ? act({ less: rate }) : '';
  chats.note('chat', 'You said "' + (c.title || 'that card') + '" was irrelevant' + (did ? ': ' + did : '.'));
}

function onEvent(evt, arg, payload) {
  // Anything you do on the watch says you're wearing it; the face opening does too, unless it's on the charger.
  var wl = wearNow().last;
  if (evt !== P.EVT.AREA && !(evt === P.EVT.HELLO && wl && wl.plugged)) {
    onWear(wear.used(wearNow(), now(), evt === P.EVT.HELLO ? 'the face opened' : 'in use'), evt === P.EVT.HELLO ? 'hello' : 'event');
    if (S.decision.ctx === CTX.SLEEP && !settings().demo) decide();   // you're up: the sleep screen goes
  }
  switch (evt) {
    case P.EVT.AREA: {   // where the trip card has room for its route: cut the map picture to it
      var area = { x: arg & 255, y: (arg >>> 8) & 255, w: (arg >>> 16) & 255, h: (arg >>> 24) & 255,
                   W: (payload.area || 0) & 1023, H: ((payload.area || 0) >>> 10) & 1023 };
      if (!area.w || !area.h || !area.W || !area.H) break;
      S.area = area;
      store.setJson(AREA, area);
      if (S.trip && S.trip.route && !settings().demo) {
        var p = tripPicture(S.trip);
        if (p) p.then(function () { render(); });   // only what's new goes to the watch
      }
      break;
    }
    case P.EVT.MENU:     // the shake menu opened: it's a chat, and the agent starts it
      talk.prepare();
      talk.begin().catch(function (e) { log('ask: ' + e.message); sendAsk({ qSay: '' }); });
      break;
    case P.EVT.ASK:      // older watch builds: "Chat with the agent?"
      talk.begin().catch(function (e) { log('ask: ' + e.message); sendAsk({ qSay: 'The agent is unavailable' }); });
      break;
    case P.EVT.ANSWER:
      talk.answer(arg >> 1, (arg & 1) === 1);
      break;
    case P.EVT.CANCEL:
      talk.cancel();
      break;
    case P.EVT.DRIVE_OFF:   // "Exit driving mode?"
      S.driveOff = { at: now() };
      chats.note('drive', 'You turned driving mode off from the shake menu.');
      decide();
      render(true);
      break;
    case P.EVT.DRIVE_ON: {   // "Driving mode?"
      S.driveOff = null;
      var was = S.decision.ctx;
      context.force(S.ctxState, CTX.DRIVE, now());
      S.decision = Object.assign({}, S.decision, { ctx: CTX.DRIVE, reason: 'you asked for driving mode' });
      if (was !== CTX.DRIVE) onContextChange(was, CTX.DRIVE);
      render(true);
      break;
    }
    case P.EVT.NODEST:   // "Stop directions?"
      driveTo(null);
      chats.note('drive', 'You stopped the directions from the shake menu.');
      break;
    case P.EVT.VOICE:
      if (payload && payload.voice) talk.voice(String(payload.voice)).catch(function (e) { sendAsk({ qSay: e.message.slice(0, 80) }); });
      break;
    case P.EVT.HELLO:
      sendCfg();
      sendRail(true);
      sendBusy();
      sendHb(true);   // a freshly started watch beats every minute until told otherwise
      if (settings().demo) showDemo(true);
      else if (S.lastLayout) {   // back on the face: the screen you left, until a refresh is due
        try { sendLayout(JSON.parse(S.lastLayout), true); } catch (e) { render(true); }
        beat('quick');
      } else { render(true); beat('quick'); }   // everything once, then a fresh look that sends only changes
      break;
    case P.EVT.REFRESH:   // "Fetch new cards": the news up is read; fresh data, and the agent picks other things
      talk.said('Fetch new cards');
      S.dismissed = null;
      // Only cards that tell you something once (an email, an idea, life.js) are read: the weather
      // and your calendar keep themselves current, and a screen without them is just empty.
      if (!settings().demo) markRead(onScreen().filter(life.temporary));
      attempts = {};
      if (S.weather) S.weather.at = 0;
      if (S.ski) S.ski.at = 0;
      S.venueCheckPos = null;
      planState().why = { fresh: true, previous: screenNow() };   // the agent scores again, for the next refresh
      if (S.trip) S.trip.at = 0;
      if (settings().demo) { S.demoIndex++; showDemo(true); }
      else { render(true); beat('fresh'); if (knowledge.source() === 'gemini') syncRelay(true).catch(function (e) { log('knowledge: ' + e.message); }); }
      break;
    case P.EVT.DISMISS: {
      var ids = {};
      try { (JSON.parse(S.lastLayout || '{}').cards || []).forEach(function (c) { ids[c.id] = true; }); } catch (e) {}
      // Clearing the screen isn't a verdict on the cards: nothing is scored down.
      S.dismissed = { ctx: S.decision.ctx, ids: ids };
      log('cards dismissed until there is a new reason');
      if (!settings().demo) render(true);
      break;
    }
    case P.EVT.RESTORE:   // "Show cards?": whatever there is, the agent's picks included
      S.dismissed = null;
      S.showAll = S.decision.ctx;
      if (settings().demo) { showDemo(true); break; }
      render(true);
      break;
    case P.EVT.DISMISS_ONE:   // "Dismiss <card>?": that card goes; the rest are laid out again without it
      dismissOne(arg);
      break;
    case P.EVT.DEMOTE:        // then "Why?": a shake says it was not relevant. Waiting leaves it read, nothing more.
      demote(arg);
      break;
  }
}

// ---- demo -------------------------------------------------------------------------------------------
function showDemo(force) {
  var sc = demo.scene(S.demoIndex, now());
  sc.data.idleCards = sc.data.idleCards || 'none';
  var layout = composer.compose(sc.data);
  if (sc.map) sendMap(sc.map.bytes || maps.encode(sc.map.center, sc.map.radius, sc.map.layers), force);
  sendLayout(layout, force);
  sendPhoto(layout, force);
  sendAlts(cardNames(layout), force);
  log('demo: ' + sc.name);
}

function startDemo() {
  stopDemo();
  showDemo(true);
  S.demoTimer = setInterval(function () { S.demoIndex++; showDemo(); }, 12000);
}

function stopDemo() {
  if (S.demoTimer) clearInterval(S.demoTimer);
  S.demoTimer = null;
}

// ---- settings page ------------------------------------------------------------------------------------
function relayStatus() {
  var r = knowledge.status();
  r.job = S.relayJob || null;
  r.active = knowledge.split(knowledge.kb(), now(), calendar.all()).cards.map(function (it) { return it.about; });
  return r;
}

function status() {
  var s = settings();
  var shown = JSON.parse(JSON.stringify(s));
  shown.myGeminiCookies = '';   // the sign-in never goes back to the page
  return {
    settings: shown, power: power.resolve(s), usage: { hour: stats.summary(now(), 1), day: stats.summary(now(), 24) }, profiles: power.PROFILES, choices: power.CHOICES, myGemini: mygemini.status(), aiWeb: agent.webUsage(), companion: companion.status(), myGeminiCookieSet: !!s.myGeminiCookies, cardCats: cardCats(), history: history.forSettings(15), platform: platform(), tesla: teslaStatus(),
    ctx: P.CTX_NAMES[S.decision.ctx], reason: S.decision.reason,
    pos: S.pos ? { lat: S.pos.lat, lon: S.pos.lon, acc: S.pos.acc } : null,
    speed: S.speed, cadence: S.cadence, steps: S.steps,
    weather: S.weather ? S.weather.temp + '° ' + S.weather.text : null,
    ski: S.ski ? { ski: S.ski.ski, name: S.ski.name } : null,
    venues: S.venues.map(function (v) { return v.name; }),
    events: calendar.all().length,
    agent: { id: agent.provider(), provider: agent.name(), using: agent.using(), used: agent.usage(), left: agent.budgetLeft(), paused: agent.paused(), error: S.agentError },
    hub: agent.hubStatus(),   // linked or not, and its host: never the token
    wear: { resting: wearNow().resting, since: wearNow().since, why: wearNow().why, last: wearNow().last },
    mapPicture: S.trip && S.trip.pic ? 'yes' : S.picError ? 'failed: ' + S.picError : gmaps.access() ? 'none yet' : 'no Maps key',
    googleMaps: gmaps.status(),
    drive: drive.status(), gather: knowledge.status(),
    trip: S.trip ? { to: S.trip.dest.name, leave: S.trip.leave, min: Math.round(S.trip.route.durationS / 60), source: S.trip.route.source } : null,
    version: '0.1.0'
  };
}

function applySettings(prev) {
  var s = settings();
  if (drive.active()) drive.setTune(power.drive(power.resolve(s)));
  composer.setCountdown(power.resolve(s).countdown);
  sendCfg();
  sendRail(true);
  // The connector switched (or your Gemini sign-in changed): what the face knows comes from elsewhere now.
  if (prev.relayOn !== s.relayOn || prev.myGemini !== s.myGemini) {
    render();
    syncRelay(false).catch(function (e) { log('knowledge: ' + e.message); });
  }
  if (!s.demo && prev.driveMode !== s.driveMode) decide();   // off while driving: straight back to the cards
  if (s.shakeMenu === false) S.dismissed = null;             // a cleared screen comes back by the menu
  if (s.demo && !prev.demo) startDemo();
  if (!s.demo && prev.demo) { stopDemo(); S.lastLayout = ''; render(true); }
  if (!s.demo) { S.lastLayout = ''; render(true); }
}

// Saving settings, from the face's own settings page or from Billy's tab (remotesettings.js): the same
// steps either way, so a change takes effect the same.
function saveSettings(patch) {
  var prev = JSON.parse(JSON.stringify(settings()));
  store.set(patch || {});
  // A key saved again (credit added, or a new key): ask it now, not after the pause.
  if (['geminiKey', 'claudeKey', 'openaiKey', 'agentProvider', 'apiSource'].some(function (k) { return patch && k in patch; })) agent.unpause();
  applySettings(prev);
}
remotesettings.init(saveSettings);

if (typeof Pebble !== 'undefined') {
  Pebble.addEventListener('ready', function () {
    log('ready');
    companion.init(function (m, g, o) { sender.send(m, g, o); });   // never grouped: every part must go
    companion.hello();
    units.start();
    calendar.start();
    calendar.onChange(function () { if (!settings().demo) render(); });
    composer.setCountdown(power.resolve(settings()).countdown);
    sendCfg();
    stats.start(now());
    // Out of touch for a while before this start (the watch away, another app, the phone asleep):
    // resting, so the face opening is a full check-in. And every few minutes, the same look.
    onWear(wear.check(wearNow(), now(), S.lastHb || 1), 'check');
    var wearTimer = setInterval(function () { onWear(wear.check(wearNow(), now(), S.lastHb || 1), 'check'); }, 5 * 60000);
    if (wearTimer && wearTimer.unref) wearTimer.unref();   // (node, in the tests: not what keeps it running)
    if (settings().demo) startDemo();
    else { restoreWarm(); beat(S.warm ? true : 'fresh'); }
  });

  Pebble.addEventListener('appmessage', function (e) {
    var p = e.payload || {};
    if (p.hb != null) {
      S.steps = p.steps || 0;
      S.cadence = Math.round((p.cadence || 0) / 2);
      S.act = p.act || 0;
      S.watchBatt = p.batt;
      stats.heartbeat(now(), p);
      var wch = wear.heartbeat(wearNow(), now(), p, { driving: drive.active() || S.decision.ctx === CTX.DRIVE });
      wearLog({ at: now(), hb: wearNow().last });
      onWear(wch, 'hb');
      if (!(wch && wch.full)) beat(false);
    }
    if (p.cmd === companion.CMD.IN || p.cmd === companion.CMD.UP) { companion.onMessage(p); return; }
    if (p.evt != null) onEvent(p.evt, p.evtArg || 0, p);
  });

  Pebble.addEventListener('configmessage', function (e) {
    var m = e.data || {};
    try {
      switch (m.type) {
        case 'get':
          e.respond(status());
          return;
        case 'set': {
          saveSettings(m.patch || {});
          companion.settingsSaved();   // and to Billy's tab, if Billy has been here
          e.respond(status());
          return;
        }
        case 'resetPrefs':  // "Reset card preferences" in settings: every score, vote, rule and read card, gone
          resetPreferences();
          e.respond(status());
          return;
        case 'vote':        // a thumb on one card in settings (history.js)
          if (history.vote(String(m.key || ''), Number(m.v) || 0, now()) && !settings().demo) render();
          e.respond({ history: history.forSettings(15) });
          return;
        case 'saveHere': {
          var which = m.which === 'work' ? 'work' : 'home';
          if (S.pos && now() - S.pos.t < 5 * 60000) {
            var patch = {}; patch[which] = { lat: S.pos.lat, lon: S.pos.lon };
            store.set(patch);
            e.respond(status());
          } else {
            geo.getPosition(true).then(function (fix) {
              updatePosition(fix);
              var patch2 = {}; patch2[which] = { lat: fix.lat, lon: fix.lon };
              store.set(patch2);
            }).catch(function (err) { log(err.message); });
            e.respond({ pending: true });
          }
          return;
        }
        case 'clearPlace': {
          var p2 = {}; p2[m.which === 'work' ? 'work' : 'home'] = null;
          store.set(p2);
          e.respond(status());
          return;
        }
        case 'trace':
          e.respond({ trace: S.trace, corrections: corrections() });
          return;
        case 'forget':
          store.setJson(CORR_KEY, []);
          e.respond(status());
          return;
        case 'companionTest':   // the connection check: a hello now; the page asks how it went a little later
          companion.hello();
          e.respond({});
          return;
        case 'companionCheck':
          e.respond(companion.check());
          return;
        case 'testMyGemini':
          mygemini.ask(String(m.question || 'What do I have going on for the rest of today? Use my Home and Work places saved in Google Maps.'))
            .then(function (r) { S.gemTest = { ok: true, text: r.text, model: r.model, images: r.images.length }; },
                  function (err) { S.gemTest = { ok: false, text: err.message }; });
          S.gemTest = { pending: true };
          e.respond({ pending: true });
          return;
        case 'googleLink':   // the sign-in link for your browser (settings copies it)
          google.start().then(function (r) { S.googleLink = { url: r.url }; }, function (err) { S.googleLink = { error: err.message }; });
          e.respond({ status: google.status(), link: S.googleLink || null });
          return;
        case 'googleGet':    // while a sign-in is pending, each look also checks whether you approved it
          if (google.status().state === 'waiting' && !S.googleClaiming) {
            S.googleClaiming = true;
            google.claim().then(function (st) {
              S.googleErr = null;
              if (st.state === 'signed_in') { S.googleLink = null; syncRelay('all').catch(function (err) { log('google gather: ' + err.message); }); }
            }, function (err) { S.googleErr = err.message; }).then(function () { S.googleClaiming = false; });
          }
          e.respond({ status: google.status(), link: S.googleLink || null, error: S.googleErr || null });
          return;
        case 'googleSignOut':
          S.googleLink = null; S.googleErr = null;
          google.signOut().then(function () { render(); });
          e.respond({ status: { state: 'off' } });
          return;
        case 'myGeminiResult':
          e.respond({ result: S.gemTest || null, status: mygemini.status() });
          return;
        case 'myGeminiLast':
          e.respond({ last: mygemini.lastReply() });
          return;
        case 'chat':        // the settings chat: answered by the agent with its tools
          S.chatJob = { pending: true, chatId: m.chatId || null };
          talk.chat(String(m.text || '').slice(0, 1000), { chatId: m.chatId, kind: 'chat' }).then(function (r) { S.chatJob = r; });
          e.respond({ pending: true });
          return;
        case 'chatGet':
          e.respond({ job: S.chatJob || null, chats: chats.all(), notes: notes.all() });
          return;
        case 'chats':
          e.respond({ chats: chats.all(), notes: notes.all(), rules: rules.list().map(function (r) { return { id: r.id, text: rules.describe(r) }; }), hidden: hiddenNow().concat(readNow().map(function (x) { return { title: x.title, until: x.until }; })) });
          return;
        case 'unrule':
          rules.remove(String(m.id || ''));
          render();
          e.respond({ rules: rules.list().map(function (r) { return { id: r.id, text: rules.describe(r) }; }) });
          return;
        case 'forgetNote':
          notes.remove(Number(m.index) || String(m.text || ''));
          e.respond({ notes: notes.all() });
          return;
        case 'clearChats':
          store.setJson('ai.chats', []);
          e.respond({ chats: [] });
          return;
        case 'unhide':
          store.setJson(HIDDEN, []);
          store.setJson(READ, []);
          render(true);
          e.respond({ hidden: [] });
          return;
        case 'models': {   // what the chosen company offers, listed live (settings polls until it's here)
          var who = String(m.provider || '');
          S.models = S.models || {};
          if (!S.models[who] || S.models[who].error && m.retry) {
            S.models[who] = { pending: true };
            agent.models(who).then(function (list) { S.models[who] = { list: list }; },
                                   function (err) { S.models[who] = { error: err.message }; });
          }
          e.respond(S.models[who]);
          return;
        }
        case 'checkin':    // "Check in now"
          try {
            if (drive.active()) knowledge.note('Not while driving.');
            else if (knowledge.source() !== 'gemini') knowledge.note(knowledge.source() === 'relay' ? 'Your assistant writes to the connector on its own schedule; turn the connector off to gather on the phone.' : 'No AI to ask: sign in to your Gemini account or add a key.');
            else syncRelay('all').catch(function (err) { log('checkin: ' + err.message); });
          } catch (err) { knowledge.note('Could not start: ' + err.message); log('checkin: ' + err.message); }
          e.respond(status());
          return;
        case 'netTest':     // "Test connections"
          if (!S.netTest || !S.netTest.pending) {
            S.netTest = { pending: true };
            nettest.run().then(function (list) { S.netTest = { list: list, at: now() }; });
          }
          e.respond(S.netTest);
          return;
        case 'netTestGet':
          e.respond(S.netTest || {});
          return;
        // Your assistant (knowledge.js): the relay's address is a setting; these show and change what's there.
        case 'relay':
          e.respond(relayStatus());
          return;
        case 'relayDo': {
          var act = String(m.action || ''), job = null;
          if (act === 'connector') job = knowledge.newConnector(String(m.name || '').slice(0, 24));
          else if (act === 'cutoff') job = knowledge.cutOff(String(m.id || ''));
          else if (act === 'sync') job = syncRelay(true);
          else if (act === 'forget') job = knowledge.forget(String(m.id || ''));
          else if (act === 'retire') job = knowledge.retire(String(m.about || ''));
          else if (act === 'wipe') job = knowledge.wipe();
          if (!job) { e.respond({ error: 'unknown action' }); return; }
          S.relayJob = { pending: true, action: act };
          job.then(function () { S.relayJob = { done: true, action: act }; render(); },
                   function (err) { S.relayJob = { error: err.message, action: act }; });
          e.respond(relayStatus());
          return;
        }
        // Your Tesla (tesla.js): link Tesla Remote's app, sign in once, unlink.
        case 'tesla': {
          var ta = String(m.action || ''), tj = null;
          if (ta === 'link') { tesla.link(m.cfg); tj = Promise.resolve(); }
          else if (ta === 'signin') tj = tesla.signIn(m.code);
          else if (ta === 'cars') tj = tesla.listVehicles();
          else if (ta === 'unlink') { tesla.unlink(); tj = Promise.resolve(); }
          else if (ta === 'pick') {
            var tc = store.getJson('ai.tesla.cfg', {});
            var pick = (tc.vehicles || []).filter(function (v) { return v.vin === m.vin; })[0];
            if (pick) { tc.vin = pick.vin; tc.carName = pick.name; store.setJson('ai.tesla.cfg', tc); }
            tj = Promise.resolve();
          }
          if (!tj) { e.respond({ error: 'unknown action' }); return; }
          S.teslaJob = { pending: true, action: ta };
          tj.then(function () { S.teslaJob = { done: true, action: ta }; tesla._st.at = 0; readCar(); },
                  function (err) { S.teslaJob = { error: err.message, action: ta }; });
          e.respond(teslaStatus());
          return;
        }
        case 'teslaGet':
          e.respond(teslaStatus());
          return;
        case 'testAgent':
          agent.test().then(function (c) { S.agentError = c.length ? null : 'empty answer'; })
            .catch(function (err) { S.agentError = err.message; });
          e.respond({ pending: true });
          return;
        default:
          e.respond({ error: 'unknown message' });
      }
    } catch (err) {
      e.respond({ error: String(err && err.message || err) });
    }
  });
}

module.exports = { _S: S, _act: act, _decide: decide, _render: render, _refreshWhy: refreshWhy, _between: between, _layoutSig: layoutSig, _planState: planState, _maybeFit: maybeFit, _fitScreens: fitScreens, _maybePlan: maybePlan, _onWear: onWear, _wearNow: wearNow };
