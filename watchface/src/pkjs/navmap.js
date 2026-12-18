// The driving map: heading-up pictures for the watch, cut from big Google Static Maps pictures kept
// on the phone. Ported from the author's PebbleMaps (src/pkjs/tiles.js): Google returns at most
// 640x640, so we fetch that once and cut (and rotate) each watch view out of it; a new picture is
// only fetched when the view leaves the old one.
var geo = require('./mgeo');
var net = require('./net');
var mapimage = require('./mapimage');
var staticmap = require('./staticmap');
var gmaps = require('./gmaps');

var SIZE = 640;
var MAX_TILES = 3;
var tiles = [];            // most recent first
var inflight = {};

// Route colours on the map: the route, then slow and jammed stretches over it.
var ROUTE = { light: '0x0055ffff', dark: '0x55aaffff' };
var SLOW = '0xffff00ff', JAM = '0xff0000ff';

// screen offset (dx, dy) -> world offset, for a picture turned to heading h (PebbleMaps' toWorld)
function toWorld(dx, dy, h) {
  var a = geo.rad(h), c = Math.cos(a), s = Math.sin(a);
  return [dx * c - dy * s, dx * s + dy * c];
}
function toScreen(wx, wy, h) {
  var a = geo.rad(h), c = Math.cos(a), s = Math.sin(a);
  return [wx * c + wy * s, -wx * s + wy * c];
}

function covers(t, c, w, h) {
  var r = Math.sqrt(w * w + h * h) / 2;
  return c[0] - r >= t.x0 - 1 && c[0] + r <= t.x0 + t.w + 1 && c[1] - r >= t.y0 - 1 && c[1] + r <= t.y0 + t.h + 1;
}

// Runs of the route that fall on (or near) a picture centred on world point c.
function runsNear(pts, c, zoom, margin) {
  var half = SIZE / 2 + margin, runs = [], cur = null;
  for (var i = 0; i < pts.length; i++) {
    var q = geo.project(pts[i][0], pts[i][1], zoom);
    var inside = Math.abs(q[0] - c[0]) < half && Math.abs(q[1] - c[1]) < half;
    if (inside) {
      if (!cur) { cur = []; if (i > 0) cur.push(pts[i - 1]); }
      cur.push(pts[i]);
    } else if (cur) {
      cur.push(pts[i]);
      runs.push(cur);
      cur = null;
    }
  }
  if (cur) runs.push(cur);
  return runs;
}

// o: { key, style, zoom, route: [[lat,lng]], slow: [{level, pts:[[lat,lng]]}], dest: [lat,lng] }
function tileUrl(o, c) {
  var center = geo.unproject(c[0], c[1], o.zoom);
  var q = ['center=' + center[0].toFixed(6) + ',' + center[1].toFixed(6), 'zoom=' + o.zoom,
           'size=' + SIZE + 'x' + SIZE, 'scale=1', 'format=png', 'maptype=roadmap'];
  (staticmap.STYLES[o.style] || staticmap.STYLES.light).forEach(function (s) { q.push('style=' + encodeURIComponent(s)); });
  var paths = [];
  if (o.route && o.route.length > 1) {
    runsNear(o.route, c, o.zoom, 200).slice(0, 4).forEach(function (run) { paths.push({ color: ROUTE[o.style] || ROUTE.light, weight: 6, pts: run }); });
  }
  (o.slow || []).forEach(function (sg) {
    if (!sg.level) return;
    runsNear(sg.pts, c, o.zoom, 100).slice(0, 2).forEach(function (run) { paths.push({ color: sg.level > 1 ? JAM : SLOW, weight: 6, pts: run }); });
  });
  var budget = Math.max(20, Math.floor(600 / Math.max(1, paths.length)));
  paths.slice(0, 10).forEach(function (p) {
    q.push('path=' + encodeURIComponent('color:' + p.color + '|weight:' + p.weight + '|enc:' + geo.encodePolyline(geo.thin(p.pts, budget))));
  });
  if (o.dest) q.push('markers=' + encodeURIComponent('size:small|color:0xff0055|' + o.dest[0].toFixed(5) + ',' + o.dest[1].toFixed(5)));
  return gmaps.url(o.mapsKey, 'maps', 'maps/api/staticmap?' + q.join('&'));
}

function fetchTile(o, c) {
  var id = o.key + '@' + Math.round(c[0]) + ',' + Math.round(c[1]);
  if (inflight[id]) return inflight[id];
  var center = geo.unproject(c[0], c[1], o.zoom);
  var p = net.request('GET', tileUrl(o, c), { binary: true, timeoutMs: 20000, headers: gmaps.headers(o.mapsKey, 'maps', 'maps/api/staticmap') }).then(function (bytes) {
    delete inflight[id];
    var b = mapimage.toBase(mapimage.decodePNG(bytes));
    var pc = geo.project(center[0], center[1], o.zoom);   // the picture is centred on what we asked for
    var t = { key: o.key, zoom: o.zoom, style: o.style, w: b.width, h: b.height, px: b.px,
              x0: pc[0] - b.width / 2, y0: pc[1] - b.height / 2 };
    tiles.unshift(t);
    if (tiles.length > MAX_TILES) tiles.pop();
    return t;
  }, function (e) {
    delete inflight[id];
    throw new Error(e.status === 403 ? 'Maps Static API refused the key (enable it for your key in Google Cloud)' : e.message);
  });
  inflight[id] = p;
  return p;
}

// Cut a w x h picture centred on world point c, turned so `heading` points up (PebbleMaps' render).
function render(t, c, w, h, heading, rle) {
  var out = new Uint8Array(w * h);
  var bg = mapimage.background(t.style);
  var a = geo.rad(heading || 0), cs = Math.cos(a), sn = Math.sin(a);
  var tw = t.w, th = t.h, px = t.px, ox = c[0] - t.x0, oy = c[1] - t.y0;
  for (var y = 0; y < h; y++) {
    var dy = y - h / 2 + 0.5, dx0 = -w / 2 + 0.5;
    var sx = ox + dx0 * cs - dy * sn, sy = oy + dx0 * sn + dy * cs, row = y * w;
    for (var x = 0; x < w; x++) {
      var ix = sx | 0, iy = sy | 0;
      out[row + x] = (sx >= 0 && sy >= 0 && ix < tw && iy < th) ? px[iy * tw + ix] : bg;
      sx += cs;
      sy += sn;
    }
  }
  return rle ? mapimage.packRle(out, w, h, t.style) : mapimage.packBase(out, w, h, t.style);
}

// The view's world centre for you at pos (PebbleMaps' render maths), and the big picture to fetch
// when no picture we have covers it: centred ahead of you, so it lasts.
function viewCentre(o, p) {
  var off = toWorld(o.w / 2 - o.puckX, o.h / 2 - o.puckY, o.heading);
  return [p[0] + off[0], p[1] + off[1]];
}
function have(o, c) {
  return tiles.some(function (t) { return t.key === o.key && t.zoom === o.zoom && covers(t, c, o.w, o.h); });
}
function fetchAhead(o, c) {
  var room = SIZE / 2 - Math.sqrt(o.w * o.w + o.h * o.h) / 2 - 4;
  var ahead = toWorld(0, -Math.max(0, room * 0.8), o.heading);
  return fetchTile(o, [Math.round(c[0] + ahead[0]), Math.round(c[1] + ahead[1])]);
}

// Fetch now the big picture the next view will need, `px` further along the road (screen pixels
// at this zoom), so the next view is only a cut and a send, not a download. Quiet on failure:
// view() tries again when it's due.
function prefetch(o, px) {
  var p = geo.project(o.pos[0], o.pos[1], o.zoom), d = toWorld(0, -px, o.heading);
  var c = viewCentre(o, [p[0] + d[0], p[1] + d[1]]);
  if (have(o, c)) return false;
  fetchAhead(o, c).catch(function () {});
  return true;
}

// A heading-up view with you at (puckX, puckY) of a w x h picture.
// o: { pos: [lat,lng], heading, zoom, w, h, puckX, puckY, style, mapsKey, key, route, slow, dest }
// Resolves { img, c (world centre), zoom, heading, w, h }.
function view(o) {
  var c = viewCentre(o, geo.project(o.pos[0], o.pos[1], o.zoom));
  var done = function (t) { return { img: render(t, c, o.w, o.h, o.heading, o.rle), c: c, zoom: o.zoom, heading: o.heading, w: o.w, h: o.h }; };
  for (var i = 0; i < tiles.length; i++) {
    if (tiles[i].key === o.key && tiles[i].zoom === o.zoom && covers(tiles[i], c, o.w, o.h)) return Promise.resolve(done(tiles[i]));
  }
  return fetchAhead(o, c).then(done);
}

// Where you are inside a picture the watch has: {x, y, head} (head: your heading relative to it).
function puckIn(shown, pos, heading) {
  var p = geo.project(pos[0], pos[1], shown.zoom);
  var v = toScreen(p[0] - shown.c[0], p[1] - shown.c[1], shown.heading);
  return { x: Math.round(v[0] + shown.w / 2), y: Math.round(v[1] + shown.h / 2),
           head: Math.round(((heading - shown.heading) % 360 + 360) % 360) };
}

function clear() { tiles = []; inflight = {}; }

module.exports = { view: view, prefetch: prefetch, puckIn: puckIn, render: render, tileUrl: tileUrl, runsNear: runsNear, clear: clear,
                   toWorld: toWorld, toScreen: toScreen, _tiles: function () { return tiles; } };
