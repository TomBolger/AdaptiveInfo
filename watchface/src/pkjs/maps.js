// Turn geographic polylines into the watch's compact map format.
// The map is a virtual 256×256 square centred on you; `radius` metres maps to 128 units.
// Each polyline: [style, n, x0, y0, x1, y1, ...] with uint8 coordinates.
var P = require('./protocol');

var MAX_BYTES = 4000;   // keep in sync with MAP_MAX in common.h
var MAX_POINTS = 120;

// heading (degrees): turn the map so that direction points up (the driving view).
function projector(center, radius, heading) {
  var kx = Math.cos(center.lat * Math.PI / 180) * 111320, ky = 110540;
  var a = (heading || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return function (p) {
    var x = (p.lon - center.lon) * kx / radius * 128, y = -(p.lat - center.lat) * ky / radius * 128;
    return [128 + x * c + y * s, 128 - x * s + y * c];
  };
}

// Liang–Barsky: clip segment a→b to [0,255]²; null if outside.
function clipSeg(a, b) {
  var t0 = 0, t1 = 1, dx = b[0] - a[0], dy = b[1] - a[1];
  var p = [-dx, dx, -dy, dy], q = [a[0], 255 - a[0], a[1], 255 - a[1]];
  for (var i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) return null; continue; }
    var r = q[i] / p[i];
    if (p[i] < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
    else { if (r < t0) return null; if (r < t1) t1 = r; }
  }
  return [[a[0] + t0 * dx, a[1] + t0 * dy], [a[0] + t1 * dx, a[1] + t1 * dy]];
}

function clipRuns(pts) {
  var runs = [], cur = null;
  for (var i = 0; i + 1 < pts.length; i++) {
    var seg = clipSeg(pts[i], pts[i + 1]);
    if (!seg) { if (cur) { runs.push(cur); cur = null; } continue; }
    if (!cur) cur = [seg[0]];
    cur.push(seg[1]);
    var endsInside = seg[1][0] === pts[i + 1][0] && seg[1][1] === pts[i + 1][1];
    if (!endsInside) { runs.push(cur); cur = null; }
  }
  if (cur) runs.push(cur);
  return runs;
}

function perpDist(p, a, b) {
  var dx = b[0] - a[0], dy = b[1] - a[1];
  var len = Math.sqrt(dx * dx + dy * dy);
  if (len === 0) return Math.sqrt((p[0] - a[0]) * (p[0] - a[0]) + (p[1] - a[1]) * (p[1] - a[1]));
  return Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / len;
}

function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  var keep = new Array(pts.length);
  keep[0] = keep[pts.length - 1] = true;
  var stack = [[0, pts.length - 1]];
  while (stack.length) {
    var r = stack.pop(), a = r[0], b = r[1], best = -1, bestD = tol;
    for (var i = a + 1; i < b; i++) {
      var d = perpDist(pts[i], pts[a], pts[b]);
      if (d > bestD) { bestD = d; best = i; }
    }
    if (best >= 0) { keep[best] = true; stack.push([a, best], [best, b]); }
  }
  return pts.filter(function (_, i) { return keep[i]; });
}

function quantize(run) {
  var out = [];
  run.forEach(function (p) {
    var x = Math.max(0, Math.min(255, Math.round(p[0]))), y = Math.max(0, Math.min(255, Math.round(p[1])));
    var last = out[out.length - 1];
    if (!last || last[0] !== x || last[1] !== y) out.push([x, y]);
  });
  return out;
}

// layers: [{ style, pts: [{lat, lon}] }] in priority order (most important first).
function encode(center, radius, layers, opts) {
  var tol = (opts && opts.tolerance) || 1.0;
  var proj = projector(center, radius, opts && opts.heading);
  var bytes = [];
  for (var li = 0; li < layers.length; li++) {
    var layer = layers[li];
    if (!layer.pts || layer.pts.length < 2) continue;
    var runs = clipRuns(layer.pts.map(proj));
    for (var ri = 0; ri < runs.length; ri++) {
      var q = quantize(simplify(runs[ri], tol));
      for (var s = 0; s + 1 < q.length; s += MAX_POINTS - 1) {
        var part = q.slice(s, s + MAX_POINTS);
        if (part.length < 2) continue;
        if (bytes.length + 2 + part.length * 2 > MAX_BYTES) { bytes.cut = true; return bytes; }
        bytes.push(layer.style, part.length);
        part.forEach(function (p) { bytes.push(p[0], p[1]); });
      }
    }
  }
  return bytes;
}

function roadStyle(highway) {
  if (/^(motorway|trunk)/.test(highway)) return P.MS.HIGHWAY;
  if (/^(primary|secondary|tertiary)/.test(highway)) return P.MS.ROAD_MAJOR;
  if (/^(footway|path|cycleway|track|pedestrian|steps)$/.test(highway)) return P.MS.PATH;
  return P.MS.ROAD_MINOR;
}

var ROAD_ORDER = [P.MS.HIGHWAY, P.MS.ROAD_MAJOR, P.MS.ROAD_MINOR, P.MS.PATH];

function roadLayers(roads) {
  var layers = (roads && roads.ways || []).map(function (w) { return { style: roadStyle(w.highway), pts: w.pts }; });
  layers.sort(function (a, b) { return ROAD_ORDER.indexOf(a.style) - ROAD_ORDER.indexOf(b.style); });
  return layers;
}

function pisteStyle(difficulty) {
  if (difficulty === 'novice' || difficulty === 'easy') return P.MS.PISTE_EASY;
  if (difficulty === 'advanced') return P.MS.PISTE_HARD;
  if (difficulty === 'expert' || difficulty === 'freeride' || difficulty === 'extreme') return P.MS.PISTE_EXPERT;
  return P.MS.PISTE_MID;
}

function skiLayers(ski) {
  var layers = [];
  (ski && ski.lifts || []).forEach(function (l) { layers.push({ style: P.MS.LIFT, pts: l.pts }); });
  (ski && ski.pistes || []).forEach(function (p) { layers.push({ style: pisteStyle(p.difficulty), pts: p.pts }); });
  return layers;
}

function chunks(bytes, size) {
  var out = [];
  for (var i = 0; i < bytes.length; i += size) out.push(bytes.slice(i, i + size));
  if (!out.length) out.push([]);
  return out;
}

// Centre and radius that fill the 256 square with a route (its longer side edge to edge). The
// watch fits it from there into whatever room the trip card's words leave (draw_trip in ui.c).
function fit(pts) {
  var la0 = Infinity, la1 = -Infinity, lo0 = Infinity, lo1 = -Infinity;
  pts.forEach(function (p) { la0 = Math.min(la0, p.lat); la1 = Math.max(la1, p.lat); lo0 = Math.min(lo0, p.lon); lo1 = Math.max(lo1, p.lon); });
  var center = { lat: (la0 + la1) / 2, lon: (lo0 + lo1) / 2 };
  var halfX = (lo1 - lo0) / 2 * Math.cos(center.lat * Math.PI / 180) * 111320, halfY = (la1 - la0) / 2 * 110540;
  return { center: center, radius: Math.max(100, halfX * 1.02, halfY * 1.02) };
}

// A whole area (a ski area's runs and lifts) fitted to the square, you on it as one MS.HERE point
// (first, so it's never what's left off). Detail is loosened until all of it fits in the message:
// a run left off is worse than a run drawn a little straighter. The watch fits the square into the
// card clear of its words (draw_trip, value -4), so nothing is cropped.
function area(layers, here) {
  var pts = [];
  layers.forEach(function (l) { (l.pts || []).forEach(function (p) { pts.push(p); }); });
  if (here) pts.push(here);
  if (!pts.length) return null;
  var f = fit(pts), bytes = [];
  [0.8, 1.2, 1.8, 2.5, 3.5, 5].some(function (tol) {
    bytes = [];
    if (here) {
      var xy = projector(f.center, f.radius)(here);
      bytes.push(P.MS.HERE, 1, Math.max(0, Math.min(255, Math.round(xy[0]))), Math.max(0, Math.min(255, Math.round(xy[1]))));
    }
    var rest = encode(f.center, f.radius, layers, { tolerance: tol });
    bytes = bytes.concat(rest.length + bytes.length > MAX_BYTES ? rest.slice(0, MAX_BYTES - bytes.length) : rest);
    return !rest.cut && bytes.length <= MAX_BYTES;
  });
  return { bytes: bytes, center: f.center, radius: f.radius };
}

module.exports = {
  encode: encode, fit: fit, area: area, projector: projector, simplify: simplify, clipRuns: clipRuns,
  roadLayers: roadLayers, skiLayers: skiLayers, pisteStyle: pisteStyle, chunks: chunks, MAX_BYTES: MAX_BYTES
};
