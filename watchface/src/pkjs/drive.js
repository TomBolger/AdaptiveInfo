// The driving view: live GPS, turn-by-turn (nav.js, from PebbleMaps) and a heading-up map.
//
// With a destination (trips.js guesses one, or you said where in the shake menu or settings) you get the next turn, its distance, the "then" turn, time and distance left
// and your arrival time, with buzzes before each turn. Without one it's a moving map with your
// speed. The map is Google's (your Maps key, navmap.js); without a key, OpenStreetMap roads turned
// heading-up (maps.js).
var P = require('./protocol');
var nav = require('./nav');
var navmap = require('./navmap');
var navfmt = require('./navfmt');
var maps = require('./maps');
var directions = require('./directions');
var mgeo = require('./mgeo');
var sender = require('./sender');

var st = null;
var watchId = null, gpsTimer = null;

function log(s) { console.log('[ai] drive: ' + s); }

// The screen, and where you sit on it (nav.c puck_at()): centred on the map left of the rail, low
// down, with the road ahead above you. You stay there; the map moves under you. Each picture
// reaches past the screen ahead and to the sides (pictureSizes), and the next is sent well
// before you get near its edge.
function layout(platform) {
  // hide: rows at the top under the banner, cols: columns at each side the screen doesn't show there.
  if (platform === 'emery') return { w: 200, h: 228, puckX: 82, puckY: 168, hide: 30, cols: 0 };
  return { w: 260, h: 240, puckX: 113, puckY: 186, hide: 56, cols: 12 };
}

// Turn alerts buzz once: a state sent again (a new map picture, GPS lost) never carries them.
var ALERTS = P.NAV_FLAG.ALERT_NOW | P.NAV_FLAG.ALERT_SOON;

function ll(p) { return [p.lat, p.lon]; }

function routeSlow(r) {
  return (r && r.segs || []).filter(function (s) { return s.level; })
    .map(function (s) { return { level: s.level, pts: s.pts.map(ll) }; });
}

// o: { dest: {name, lat, lon, guess} | null, route: directions result | null, mapsKey, imperial, style,
//      platform, onFix(fix), onGiveUp(dest), onArrive(dest), roads() -> osm roads | null, roadName() -> string }
// A destination with `guess` set was worked out, not told: it's dropped once you're plainly not
// going there (giveUp).
function start(o) {
  stop();
  st = { o: o, nav: null, slow: [], shown: null, rendering: false, imgId: 0, fix: null, heading: null,
         zoom: 16, routeTry: 0, vecAt: 0, vecPos: null, vecHead: null, error: null, arrivedAt: 0, last: null, routeAt: 0 };
  st.lay = layout(o.platform);
  if (o.dest) setDest(o.dest, o.route);
  if (typeof navigator !== 'undefined' && navigator.geolocation && navigator.geolocation.watchPosition) {
    watchId = navigator.geolocation.watchPosition(onPosition, function (e) { log('gps ' + (e && e.message)); },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
  }
  gpsTimer = setInterval(function () {
    if (!st) return;
    if (st.fix && Date.now() - st.fix.t > 20000) {
      if (st.nav && !st.nav.arrived) st.nav.noGps();
      else sendState({ text: 'Waiting for GPS…', dist: '', remain: '', eta: 0, man: P.MAN.NONE, then: P.MAN.NONE, flags: P.NAV_FLAG.NO_GPS | P.NAV_FLAG.FREE });
    }
    if (st.arrivedAt && Date.now() - st.arrivedAt > 60000) { st.nav = null; st.arrivedAt = 0; st.o.dest = null; }
  }, 10000);
  log('start' + (o.dest ? ' to ' + o.dest.name : ' (no destination)'));
}

function stop() {
  if (watchId !== null && typeof navigator !== 'undefined') navigator.geolocation.clearWatch(watchId);
  watchId = null;
  if (gpsTimer) clearInterval(gpsTimer);
  gpsTimer = null;
  if (st) {
    log('stop');
    if (st.o.mapsKey) sender.send({ cmd: P.CMD.IMG, imgSeq: 0, imgTotal: 0, imgFmt: 1 }, 'img');   // the watch can free its map
  }
  st = null;
}

function active() { return !!st; }

// A new destination. `route` may be a planned trip's route from elsewhere: it's used until a fresh
// one from where you are arrives.
function setDest(dest, route) {
  if (!st) return;
  st.o.dest = dest;
  st.arrivedAt = 0;
  st.routeTry = 0;
  st.minDist = Infinity;
  st.reroutes = [];
  var d = { name: dest.name, lat: dest.lat, lng: dest.lon };
  if (route && route.raw) useRoute(route, d);
  else st.nav = null;
  var stale = !route || !st.fix || Date.now() - (route.at || 0) > 10 * 60000 ||
              (route.pts && route.pts[0] && mgeo.haversine(ll(route.pts[0]), ll(st.fix)) > 300);
  if (stale) freshRoute();
}

function useRoute(r, d) {
  var built = nav.buildRoute(r.raw, d);
  if (built.points.length < 2) return;
  st.slow = routeSlow(r);
  st.routeAt = Date.now();
  if (st.nav) { st.nav.setRoute(built); return; }
  st.nav = new nav.Navigator({
    route: built, imperial: st.o.imperial, send: sendState,
    reroute: function (pos, cb) {
      var mine = st;
      if (st.o.dest && st.o.dest.guess) {
        st.reroutes = st.reroutes.filter(function (t) { return Date.now() - t < 8 * 60000; }).concat([Date.now()]);
        if (st.reroutes.length >= 3) { giveUp('three reroutes'); return; }
      }
      directions.drive({ lat: pos[0], lon: pos[1] }, st.o.dest, 0, st.o.mapsKey).then(function (r2) {
        if (st !== mine || !st.o.dest) return;
        st.slow = routeSlow(r2);
        st.shown = null;   // the old picture has the old route on it
        cb(null, nav.buildRoute(r2.raw, d));
      }, function (e) { cb(e); });
    },
    onArrive: function () {
      if (!st) return;
      st.arrivedAt = Date.now();
      if (st.o.onArrive) st.o.onArrive(st.o.dest);
    }
  });
  st.shown = null;
}

var fetching = false;
function freshRoute() {
  if (!st || !st.o.dest || !st.fix || fetching || Date.now() - st.routeTry < 30000) return;
  st.routeTry = Date.now();
  fetching = true;
  var mine = st, dest = st.o.dest;
  directions.drive({ lat: st.fix.lat, lon: st.fix.lon }, dest, 0, st.o.mapsKey).then(function (r) {
    fetching = false;
    if (st !== mine || st.o.dest !== dest) return;
    r.at = Date.now();
    useRoute(r, { name: dest.name, lat: dest.lat, lng: dest.lon });
    if (st.fix) update();
  }, function (e) {
    fetching = false;
    if (st === mine) st.error = 'route: ' + e.message;
    log('route: ' + e.message);
  });
}

function onPosition(p) {
  if (!st) return;
  var fix = {
    lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy,
    speed: p.coords.speed != null && p.coords.speed >= 0 ? p.coords.speed : null,
    heading: p.coords.heading != null && !isNaN(p.coords.heading) ? p.coords.heading : null, t: Date.now()
  };
  feed(fix);
}

// You're not going where we guessed: you keep driving away from it, or keep leaving the route.
// Back to the map with no route; the caller won't guess the same place again this trip.
var AWAY_M = 1200;
function giveUp(why) {
  var d = st.o.dest;
  log('not going to ' + d.name + ' (' + why + ')');
  st.o.dest = null;
  st.nav = null;
  st.shown = null;
  st.slow = [];
  if (st.o.onGiveUp) st.o.onGiveUp(d, why);
  sendState(freeState());
}

function awayCheck(fix) {
  var d = st.o.dest;
  if (!d || st.arrivedAt) return false;
  var m = mgeo.haversine(ll(fix), [d.lat, d.lon]);
  if (m < st.minDist) st.minDist = m;
  // A guess goes once you're 1.2 km (or a quarter of the way) further from it than you've been;
  // somewhere you said goes only once you're well past it the wrong way.
  var slack = d.guess ? Math.max(AWAY_M, st.minDist * 0.25) : Math.max(5000, st.minDist * 0.5);
  if (m > st.minDist + slack) { giveUp('driving away from it'); return true; }
  return false;
}

// A position from anywhere (watchPosition, the beat, a test).
function feed(fix) {
  if (!st) return;
  var prev = st.fix;
  if (fix.heading != null && (fix.speed == null || fix.speed > 2)) st.heading = fix.heading;
  else if (prev && mgeo.haversine(ll(prev), ll(fix)) > 10) st.heading = mgeo.bearing(ll(prev), ll(fix));
  if (fix.speed == null && prev && fix.t - prev.t > 500) fix.speed = mgeo.haversine(ll(prev), ll(fix)) / ((fix.t - prev.t) / 1000);
  st.fix = fix;
  if (st.o.onFix) st.o.onFix(fix);
  if (st.o.dest) awayCheck(fix);
  if (st.o.dest && !st.nav) freshRoute();
  update();
}

function update() {
  var f = st.fix;
  if (st.nav && !st.nav.arrived) st.nav.update(ll(f), f.acc, f.t);
  else if (!st.nav) sendState(freeState());
  maybeMap();
}

function speedText() {
  var s = st.fix && st.fix.speed;
  if (s == null) return '';
  return st.o.imperial ? Math.round(s * 2.23694) + ' mph' : Math.round(s * 3.6) + ' km/h';
}

function freeState() {
  var name = st.o.roadName ? st.o.roadName() : '';
  return { text: name || 'Driving', dist: '', remain: '', eta: 0, man: P.MAN.NONE, then: P.MAN.NONE, flags: P.NAV_FLAG.FREE };
}

// Where you are and which way you're going: on the route when there is one.
function here() {
  if (st.nav && st.nav.pos && st.nav.heading != null && !st.nav.arrived) return { pos: st.nav.pos, heading: st.nav.heading };
  if (!st.fix) return null;
  return { pos: ll(st.fix), heading: st.heading || 0 };
}

function sendState(s) {
  if (!st) return;
  st.last = Object.assign({}, s, { flags: (s.flags || 0) & ~ALERTS });
  var h = here();
  var msg = {
    cmd: P.CMD.NAV, navText: s.text || '', navDist: s.dist || '', navRemain: s.remain || '', navEta: s.eta || 0,
    navMan: s.man, navThen: s.then, navFlags: s.flags || 0, navSpeed: speedText(),
    navImg: 0, navX: -1, navY: -1, navHead: h ? Math.round(h.heading) : 0
  };
  if (h && st.shown && st.shown.id) {
    var pk = navmap.puckIn(st.shown, h.pos, h.heading);
    msg.navImg = st.shown.id; msg.navX = pk.x; msg.navY = pk.y; msg.navHead = pk.head;
  } else if (h && st.vecPos) {
    msg.navHead = Math.round(((h.heading - st.vecHead) % 360 + 360) % 360);   // the vector map is turned to vecHead
  }
  if (!worthSending(msg, st.sent, st.o.puck)) return;
  st.sent = { msg: msg, at: Date.now() };
  sender.send(msg, 'nav', { front: true });
}

// Every message wakes the watch's radio and redraws its screen, and GPS fixes come every second.
// What you read (the turn, distances, the arrival time to the minute, alerts, a new picture) goes at
// once; the puck and the speed go when they've visibly changed, or every few seconds. Stopped at a
// light, nothing is sent at all.
var PUCK = { px: 3, head: 10, sec: 4 };
function worthSending(m, last, puck) {
  if (!last) return true;
  var k = puck || PUCK;
  var p = last.msg, age = Date.now() - last.at;
  if (m.navText !== p.navText || m.navDist !== p.navDist || m.navRemain !== p.navRemain || m.navMan !== p.navMan ||
      m.navThen !== p.navThen || m.navFlags !== p.navFlags || m.navImg !== p.navImg ||
      Math.floor(m.navEta / 60) !== Math.floor(p.navEta / 60)) return true;
  var dPuck = Math.abs(m.navX - p.navX) + Math.abs(m.navY - p.navY), dHead = angle(m.navHead, p.navHead);
  if (dPuck >= k.px || dHead >= k.head) return true;
  if (dPuck === 0 && dHead === 0 && m.navSpeed === p.navSpeed) return age >= 30000;   // now and then all the same
  return age >= k.sec * 1000;
}

function zoomFor() {
  var v = st.fix && st.fix.speed || 0;
  var near = st.last && st.last.distM != null && st.last.distM < 350;
  return near || v < 13 ? 16 : v < 25 ? 15 : 14;
}

function angle(a, b) { return Math.abs(((a - b + 540) % 360) - 180); }

// How a picture is sized: `ahead` rows beyond the top of the screen and `side` columns either side,
// biggest first. Run-length coded, a plain map is a few KB, but a busy one with many labels can be
// several times that: the first size that fits the watch's room for it is the one sent.
var PIC_BUDGET = 20000;
function pictureSizes(ahead, side) {
  return [[1, 1], [0.66, 0.66], [0.4, 0.4], [0.15, 0.15]].map(function (k) {
    return { ahead: Math.round(ahead * k[0]), side: Math.round(side * k[1]) };
  });
}

// How much of a picture is left around the screen, in pixels: ahead, behind and either side.
function margins(sh, pk, L) {
  return { top: pk.y - L.puckY, bottom: (sh.h - pk.y) - (L.h - L.puckY),
           left: pk.x - L.puckX, right: (sh.w - pk.x) - (L.w - L.puckX) };
}

// Map pixels a second at this speed and zoom (Google's 256-pixel tiles).
function pxPerSec(speed, lat, zoom) {
  var mpp = 156543.03 * Math.cos(lat * Math.PI / 180) / Math.pow(2, zoom);
  return (speed || 0) / mpp;
}

// Is the picture on the watch still good: right zoom, near enough heading-up, and with more map
// left ahead and to the sides than you'll cover before a new one could get there (`lead` seconds).
function pictureOk(sh, pk, L, z, heading, speed, lat, tune) {
  if (!sh || sh.zoom !== z || angle(sh.heading, heading) >= tune.turn) return false;
  var m = margins(sh, pk, L), lead = pxPerSec(speed, lat, z) * tune.lead + 6;
  // The banner covers the top of the screen, so what's under it may run out first; at the sides,
  // you drift less than you move ahead, and a few columns there are off the round screen anyway.
  var sideNeed = Math.min(lead, sh.side * 0.5) - L.cols;
  return m.top + L.hide > lead && m.left > sideNeed && m.right > sideNeed && m.bottom >= 0;
}

var TUNE = { ahead: 150, side: 48, turn: 30, lead: 12, vecSec: 6, vecM: 100 };

// The battery profile changed while driving (power.js drive()).
function setTune(t) { if (st) { st.o.tune = t.tune; st.o.puck = t.puck; } }

function maybeMap() {
  var h = here();
  if (!h) return;
  if (!st.o.mapsKey) return vectorMap(h);
  if (st.rendering && Date.now() - st.rendering < 20000) return;
  var tune = Object.assign({}, TUNE, st.o.tune || {});
  var z = zoomFor(), L = st.lay, sh = st.shown, dest = st.o.dest, speed = st.fix && st.fix.speed || 0;
  var base = {
    pos: h.pos, heading: h.heading, zoom: z,
    style: st.o.style, mapsKey: st.o.mapsKey,
    key: st.o.style + '|' + (st.nav ? st.routeAt : 'free'),
    route: st.nav ? st.nav.route.points : null, slow: st.nav ? st.slow : [],
    dest: dest ? [dest.lat, dest.lon] : null
  };
  var sized = function (sz) {
    return Object.assign({}, base, { w: L.w + 2 * sz.side, h: L.h + sz.ahead, puckX: L.puckX + sz.side, puckY: L.puckY + sz.ahead,
                                     ahead: sz.ahead, side: sz.side, rle: true });
  };
  var sizes = pictureSizes(tune.ahead, tune.side);
  if (sh) {
    var pk = navmap.puckIn(sh, h.pos, h.heading);
    if (pictureOk(sh, pk, L, z, h.heading, speed, h.pos[0], tune)) {
      // Meanwhile, download what the next picture will be cut from, for where you'll be then.
      var m = margins(sh, pk, L), lead = pxPerSec(speed, h.pos[0], z) * tune.lead;
      if (m.top < lead * 2.5 + 40) navmap.prefetch(sized(sizes[0]), Math.max(0, m.top - lead));
      return;
    }
  }
  st.rendering = Date.now();
  var mine = st;
  // Biggest picture that fits; the map Google sent is kept, so trying smaller ones costs nothing.
  var attempt = function (i) {
    return navmap.view(sized(sizes[i])).then(function (v) {
      if (v.img.data.length > PIC_BUDGET && i + 1 < sizes.length) return attempt(i + 1);
      v.ahead = sizes[i].ahead;
      v.side = sizes[i].side;
      return v;
    });
  };
  attempt(0).then(function (v) {
    if (st !== mine) return;
    v.id = (st.imgId % 30000) + 1;
    st.imgId++;
    sendPicture(v.img, v.id, function () {
      if (st !== mine) return;
      st.rendering = false;
      st.shown = v;
      st.error = null;
      if (st.last) sendState(st.last);
    }, function () { if (st === mine) st.rendering = false; });
  }, function (e) {
    if (st !== mine) return;
    st.error = 'map: ' + e.message;
    log('map: ' + e.message);
    setTimeout(function () { if (st === mine) st.rendering = false; }, 15000);   // try again later
  });
}

function sendPicture(pic, id, done, fail) {
  var CH = 1000, n = Math.ceil(pic.data.length / CH), msgs = [];
  for (var i = 0; i < n; i++) {
    var m = { cmd: P.CMD.IMG, imgSeq: i, imgTotal: n, imgFmt: pic.rle ? 1 : 0, imgData: Array.prototype.slice.call(pic.data.subarray(i * CH, (i + 1) * CH)) };
    if (i === 0) { m.imgW = pic.width; m.imgH = pic.height; m.imgPal = pic.palette; m.imgId = id; m.imgLen = pic.data.length; }
    msgs.push(m);
  }
  sender.sendAll(msgs, 'img', done, fail);
}

// Without a Maps key: OpenStreetMap roads and the route, turned heading-up and centred on you.
var VEC_RADIUS = 450;
function vectorMap(h) {
  var moved = st.vecPos ? mgeo.haversine(st.vecPos, h.pos) : Infinity;
  var tune = Object.assign({}, TUNE, st.o.tune || {});
  if (Date.now() - st.vecAt < tune.vecSec * 1000 || (moved < tune.vecM && angle(st.vecHead, h.heading) < 20)) return;
  st.vecAt = Date.now();
  st.vecPos = h.pos;
  st.vecHead = h.heading;
  var center = { lat: h.pos[0], lon: h.pos[1] };
  var layers = [];
  if (st.nav) layers.push({ style: P.MS.ROUTE, pts: st.nav.route.points.map(function (p) { return { lat: p[0], lon: p[1] }; }) });
  layers = layers.concat(maps.roadLayers(st.o.roads ? st.o.roads() : null));
  var bytes = maps.encode(center, VEC_RADIUS, layers, { heading: h.heading });
  var parts = maps.chunks(bytes, 900);
  sender.sendAll(parts.map(function (p, i) { return { cmd: P.CMD.MAP, mapSeq: i, mapTotal: parts.length, mapData: p }; }), 'map');
}

function status() {
  if (!st) return null;
  return {
    to: st.o.dest ? st.o.dest.name + (st.o.dest.guess ? ' (a guess: ' + (st.o.dest.why || '') + ')' : '') : null, routed: !!st.nav, source: st.nav ? st.nav.route.source : null,
    next: st.last ? (st.last.dist ? st.last.dist + ' · ' : '') + st.last.text : null,
    remain: st.last ? st.last.remain : null, gps: st.fix ? Math.round((Date.now() - st.fix.t) / 1000) + 's ago' : 'none',
    map: st.o.mapsKey ? (st.shown ? 'Google picture ' + st.shown.id : 'loading') : 'OpenStreetMap roads', error: st.error
  };
}

function dest() { return st && st.o.dest; }

// Driving on with no route (you said there's no destination, or there's no guess).
function clearDest() {
  if (!st || !st.o.dest) return;
  st.o.dest = null;
  st.nav = null;
  st.shown = null;
  st.slow = [];
  sendState(freeState());
}

module.exports = { setTune: setTune, worthSending: worthSending, pictureOk: pictureOk, margins: margins, pictureSizes: pictureSizes, start: start, stop: stop, active: active, setDest: setDest, clearDest: clearDest, feed: feed, status: status, dest: dest,
                   layout: layout, _st: function () { return st; } };
