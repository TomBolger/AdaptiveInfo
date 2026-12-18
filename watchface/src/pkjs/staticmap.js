// The trip card's map picture: Google Maps Static API (your own Maps key); the watch draws the
// route over it in traffic colours. Ported from the author's PebbleMaps: the styles and URL from google.js,
// the Web Mercator helpers from geo.js (unchanged).
var net = require('./net');
var mapimage = require('./mapimage');
var gmaps = require('./gmaps');

var TILE = 256;
function rad(d) { return d * Math.PI / 180; }
function deg(r) { return r * 180 / Math.PI; }

function project(lat, lng, z) {
  var scale = TILE * Math.pow(2, z);
  var s = Math.sin(rad(Math.max(-85, Math.min(85, lat))));
  return [
    scale * (lng + 180) / 360,
    scale * (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI))
  ];
}

function unproject(x, y, z) {
  var scale = TILE * Math.pow(2, z);
  var lng = x / scale * 360 - 180;
  var n = Math.PI - 2 * Math.PI * y / scale;
  var lat = deg(Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))));
  return [lat, lng];
}

var STYLES = {
  light: [
    'element:geometry|color:0xffffff',
    'element:labels.icon|visibility:off',
    'element:labels.text.fill|color:0x555555',
    'element:labels.text.stroke|color:0xffffff|weight:2',
    'feature:poi|element:labels|visibility:off',
    'feature:poi.park|element:geometry|color:0xaaffaa',
    'feature:poi.park|element:labels.text|visibility:on',
    'feature:poi.park|element:labels.text.fill|color:0x005500',
    'feature:water|element:geometry|color:0x55aaff',
    'feature:water|element:labels.text.fill|color:0x0055aa',
    'feature:road|element:geometry.stroke|visibility:off',
    'feature:road.local|element:geometry.fill|color:0xaaaaaa',
    'feature:road.arterial|element:geometry.fill|color:0xaaaaaa',
    'feature:road.highway|element:geometry.fill|color:0xffaa00',
    'feature:road.highway|element:labels.text.fill|color:0x555555',
    'feature:transit|visibility:off',
    'feature:administrative|element:geometry|visibility:off',
    'feature:administrative.locality|element:labels.text.fill|color:0x000000'
  ],
  dark: [
    'element:geometry|color:0x000055',
    'element:labels.icon|visibility:off',
    'element:labels.text.fill|color:0xaaaaaa',
    'element:labels.text.stroke|color:0x000055|weight:2',
    'feature:poi|element:labels|visibility:off',
    'feature:poi.park|element:geometry|color:0x005500',
    'feature:water|element:geometry|color:0x0000aa',
    'feature:road|element:geometry.stroke|visibility:off',
    'feature:road.local|element:geometry.fill|color:0x555555',
    'feature:road.arterial|element:geometry.fill|color:0x555555',
    'feature:road.highway|element:geometry.fill|color:0xaa5500',
    'feature:transit|visibility:off',
    'feature:administrative|element:geometry|visibility:off',
    'feature:administrative.locality|element:labels.text.fill|color:0xffffff'
  ]
};

// The trip card's picture: the card's whole box (area.W x area.H), with the route's extent landing
// exactly on the box the watch fitted it to (area.x, y, w, h: draw_trip in ui.c), so the route
// and its ends, which the watch draws over it, sit on Google's roads. Map zoom comes in whole
// steps, so it asks for the next step in and shrinks the picture by the rest (k, 1 to 2): the
// route fills its box at any length, not just at powers of two.
function tripPlan(pts, area) {
  var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  pts.forEach(function (p) {
    var q = project(p.lat, p.lon, 0);
    x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]);
  });
  var s = Math.min(area.w / Math.max(x1 - x0, 1e-9), area.h / Math.max(y1 - y0, 1e-9));
  var zf = Math.min(19, Math.log(s) / Math.LN2);
  var z = Math.ceil(zf - 1e-6), k = Math.pow(2, z - zf), sc = Math.pow(2, z);
  // the route's middle sits at the middle of its box; the picture's middle is the card's
  var dx = area.W / 2 - (area.x + area.w / 2), dy = area.H / 2 - (area.y + area.h / 2);
  var c = unproject((x0 + x1) / 2 * sc + dx * k, (y0 + y1) / 2 * sc + dy * k, z);
  return { center: c, zoom: z, k: k, w: Math.round(area.W * k), h: Math.round(area.H * k) };
}

function tripUrl(o) {
  var plan = tripPlan(o.pts, o.area);
  var q = [
    'center=' + plan.center[0].toFixed(6) + ',' + plan.center[1].toFixed(6),
    'zoom=' + plan.zoom, 'size=' + plan.w + 'x' + plan.h, 'scale=1', 'format=png', 'maptype=roadmap'
  ];
  (STYLES[o.style] || STYLES.light).forEach(function (s) { q.push('style=' + encodeURIComponent(s)); });
  return { url: gmaps.url(o.key, 'maps', 'maps/api/staticmap?' + q.join('&')), plan: plan };
}

// Nearest-neighbour shrink (map colours stay map colours).
function shrink(img, w, h) {
  if (img.width === w && img.height === h) return img;
  var rgb = new Uint8Array(w * h * 3), kx = img.width / w, ky = img.height / h;
  for (var y = 0; y < h; y++) {
    var sy = Math.min(img.height - 1, Math.floor((y + 0.5) * ky));
    for (var x = 0; x < w; x++) {
      var sx = Math.min(img.width - 1, Math.floor((x + 0.5) * kx)), i = (sy * img.width + sx) * 3, j = (y * w + x) * 3;
      rgb[j] = img.rgb[i]; rgb[j + 1] = img.rgb[i + 1]; rgb[j + 2] = img.rgb[i + 2];
    }
  }
  return { width: w, height: h, rgb: rgb };
}

// The watch's key for a picture cut to this area (draw_trip in ui.c computes the same).
function areaKey(area) {
  var rect = (area.x | area.y << 8 | area.w << 16 | area.h << 24) >>> 0, frame = (area.W | area.H << 10) >>> 0;
  var h = (Math.imul(rect, 31) + frame) >>> 0;
  return ((Math.imul(h, 2654435761 | 0) >>> 0) >>> 17) | 0x8000;
}

// Resolves the packed watch picture; rejects with a reason to show in settings.
// o: { area, style, key, pts }
function picture(o) {
  var t = tripUrl(o);
  return net.request('GET', t.url, { binary: true, timeoutMs: 20000, headers: gmaps.headers(o.key, 'maps', 'maps/api/staticmap') }).then(function (bytes) {
    var pic = mapimage.pack(shrink(mapimage.decodePNG(bytes), o.area.W, o.area.H), o.style);
    pic.id = areaKey(o.area);
    return pic;
  }, function (e) {
    var msg = e.status === 403 ? 'Maps Static API refused the key (enable it for your key in Google Cloud)' : e.message;
    throw new Error(msg);
  });
}

module.exports = { tripUrl: tripUrl, tripPlan: tripPlan, areaKey: areaKey, shrink: shrink, picture: picture, project: project, STYLES: STYLES };
