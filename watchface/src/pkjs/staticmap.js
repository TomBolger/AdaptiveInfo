// The trip card's map picture: Google Maps Static API (your own Maps key), with the route drawn
// on it in traffic colours. Ported from the author's PebbleMaps: the styles and URL from google.js,
// the Web Mercator helpers from geo.js (unchanged).
var net = require('./net');
var mapimage = require('./mapimage');

var TILE = 256;
function rad(d) { return d * Math.PI / 180; }
function deg(r) { return r * 180 / Math.PI; }

function encodeValue(v) {
  v = v < 0 ? ~(v << 1) : (v << 1);
  var out = '';
  while (v >= 0x20) {
    out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
    v >>= 5;
  }
  return out + String.fromCharCode(v + 63);
}

function encodePolyline(pts) {
  var out = '', plat = 0, plng = 0;
  for (var i = 0; i < pts.length; i++) {
    var lat = Math.round(pts[i][0] * 1e5), lng = Math.round(pts[i][1] * 1e5);
    out += encodeValue(lat - plat) + encodeValue(lng - plng);
    plat = lat;
    plng = lng;
  }
  return out;
}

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

function fitBounds(points, w, h, pad, maxZoom) {
  maxZoom = maxZoom || 17;
  if (!points.length) return { center: [0, 0], zoom: 2 };
  if (points.length === 1) {
    var single = { center: points[0], zoom: maxZoom };
    return recenterForPadding(single, points, w, h, pad);
  }
  var aw = Math.max(20, w - pad.left - pad.right);
  var ah = Math.max(20, h - pad.top - pad.bottom);
  for (var z = maxZoom; z >= 1; z--) {
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var i = 0; i < points.length; i++) {
      var q = project(points[i][0], points[i][1], z);
      minX = Math.min(minX, q[0]); maxX = Math.max(maxX, q[0]);
      minY = Math.min(minY, q[1]); maxY = Math.max(maxY, q[1]);
    }
    if (maxX - minX <= aw && maxY - minY <= ah) {
      // center of the bounds, shifted so the box sits in the padded area
      var cx = (minX + maxX) / 2 - (pad.left - pad.right) / 2;
      var cy = (minY + maxY) / 2 - (pad.top - pad.bottom) / 2;
      return { center: unproject(cx, cy, z), zoom: z };
    }
  }
  return { center: points[0], zoom: 1 };
}

function recenterForPadding(fit, points, w, h, pad) {
  var q = project(points[0][0], points[0][1], fit.zoom);
  var cx = q[0] - (pad.left - pad.right) / 2;
  var cy = q[1] - (pad.top - pad.bottom) / 2;
  return { center: unproject(cx, cy, fit.zoom), zoom: fit.zoom };
}

function thin(points, maxPts) {
  if (points.length <= maxPts) return points;
  var out = [];
  var step = (points.length - 1) / (maxPts - 1);
  for (var i = 0; i < maxPts; i++) out.push(points[Math.round(i * step)]);
  return out;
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

// Traffic colours, chosen to land on the palette's green, yellow and red.
var TRAFFIC = ['0x00ff00ff', '0xffff00ff', '0xff0000ff'];
var TRAFFIC_DARK = ['0x00ff00ff', '0xffff00ff', '0xff0000ff'];

// o: { w, h, style: 'light'|'dark', key, pts: [{lat, lon}], segs: [{level, pts}], pad }
function url(o) {
  var all = o.pts.map(function (p) { return [p.lat, p.lon]; });
  var pad = o.pad || { top: 26, right: 12, bottom: 26, left: 12 };
  var fit = fitBounds(all, o.w, o.h, pad, 17);
  var q = [
    'center=' + fit.center[0].toFixed(6) + ',' + fit.center[1].toFixed(6),
    'zoom=' + fit.zoom, 'size=' + o.w + 'x' + o.h, 'scale=1', 'format=png', 'maptype=roadmap'
  ];
  (STYLES[o.style] || STYLES.light).forEach(function (s) { q.push('style=' + encodeURIComponent(s)); });
  var colors = o.style === 'dark' ? TRAFFIC_DARK : TRAFFIC;
  // One path per traffic stretch, thinned so the URL stays well under Google's 16 KB limit.
  var segs = o.segs && o.segs.length ? o.segs : [{ level: 0, pts: o.pts }];
  var budget = Math.max(2, Math.floor(300 / segs.length));
  segs.forEach(function (s) {
    if (!s.pts || s.pts.length < 2) return;
    var enc = encodePolyline(thin(s.pts.map(function (p) { return [p.lat, p.lon]; }), budget));
    q.push('path=' + encodeURIComponent('color:' + (colors[s.level] || colors[0]) + '|weight:4|enc:' + enc));
  });
  var a = all[0], b = all[all.length - 1];
  q.push('markers=' + encodeURIComponent('size:tiny|color:0x000000|' + a[0].toFixed(5) + ',' + a[1].toFixed(5)));
  q.push('markers=' + encodeURIComponent('size:small|color:0xff0055|' + b[0].toFixed(5) + ',' + b[1].toFixed(5)));
  q.push('key=' + encodeURIComponent(o.key));
  return 'https://maps.googleapis.com/maps/api/staticmap?' + q.join('&');
}

// Resolves the packed watch picture; rejects with a reason to show in settings.
function picture(o) {
  return net.request('GET', url(o), { binary: true, timeoutMs: 20000 }).then(function (bytes) {
    return mapimage.pack(mapimage.decodePNG(bytes), o.style);
  }, function (e) {
    var msg = e.status === 403 ? 'Maps Static API refused the key (enable it for your key in Google Cloud)' : e.message;
    throw new Error(msg);
  });
}

module.exports = { url: url, picture: picture, fitBounds: fitBounds, encodePolyline: encodePolyline, STYLES: STYLES };
