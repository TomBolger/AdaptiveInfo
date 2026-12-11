// Google Static Maps pictures for the trip card, decoded and turned into the watch's 16-colour
// 4-bit bitmaps. Ported from the author's PebbleMaps (src/pkjs/image.js); decodePNG, pebbleColor
// and colorDist are unchanged.
var inflate = require('tiny-inflate');

function readU32(b, o) {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}

// Decode a (non-interlaced) PNG into { width, height, rgb: Uint8Array(w*h*3) }
function decodePNG(bytes) {
  var sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (var s = 0; s < 8; s++) {
    if (bytes[s] !== sig[s]) throw new Error('not a PNG');
  }
  var pos = 8, width = 0, height = 0, depth = 8, ctype = 0, interlace = 0;
  var palette = null, trns = null;
  var idat = [], idatLen = 0;
  while (pos < bytes.length) {
    var len = readU32(bytes, pos);
    var type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    var data = bytes.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = readU32(data, 0);
      height = readU32(data, 4);
      depth = data[8];
      ctype = data[9];
      interlace = data[12];
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      trns = data;
    } else if (type === 'IDAT') {
      idat.push(data);
      idatLen += data.length;
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }
  if (interlace) throw new Error('interlaced PNG not supported');
  var channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ctype];
  if (!channels) throw new Error('bad PNG color type');
  var zdata = new Uint8Array(idatLen);
  var off = 0;
  for (var i = 0; i < idat.length; i++) {
    zdata.set(idat[i], off);
    off += idat[i].length;
  }
  var bpp = Math.max(1, (channels * depth) >> 3);         // bytes per pixel for filtering
  var rowBytes = (width * channels * depth + 7) >> 3;
  var raw = new Uint8Array((rowBytes + 1) * height);
  // zlib stream: skip 2-byte header, tiny-inflate handles raw deflate
  inflate(zdata.subarray(2), raw);

  var out = new Uint8Array(rowBytes * height);
  var prev = new Uint8Array(rowBytes);
  for (var y = 0; y < height; y++) {
    var ft = raw[y * (rowBytes + 1)];
    var src = raw.subarray(y * (rowBytes + 1) + 1, (y + 1) * (rowBytes + 1));
    var cur = out.subarray(y * rowBytes, (y + 1) * rowBytes);
    for (var x = 0; x < rowBytes; x++) {
      var a = x >= bpp ? cur[x - bpp] : 0;
      var b = prev[x];
      var c = x >= bpp ? prev[x - bpp] : 0;
      var v = src[x];
      switch (ft) {
        case 1: v += a; break;
        case 2: v += b; break;
        case 3: v += (a + b) >> 1; break;
        case 4: {
          var p = a + b - c;
          var pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
          v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
          break;
        }
      }
      cur[x] = v & 0xff;
    }
    prev = cur;
  }

  // Expand to RGB (alpha composited over white)
  var rgb = new Uint8Array(width * height * 3);
  var maxv = (1 << depth) - 1;
  for (var yy = 0; yy < height; yy++) {
    var row = out.subarray(yy * rowBytes, (yy + 1) * rowBytes);
    for (var xx = 0; xx < width; xx++) {
      var r, g, bl, al = 255;
      if (ctype === 3 || ctype === 0) {
        var val;
        if (depth === 8) val = row[xx];
        else if (depth === 16) val = row[xx * 2];
        else {
          var bitpos = xx * depth;
          val = (row[bitpos >> 3] >> (8 - depth - (bitpos & 7))) & maxv;
        }
        if (ctype === 3) {
          r = palette[val * 3]; g = palette[val * 3 + 1]; bl = palette[val * 3 + 2];
          if (trns && val < trns.length) al = trns[val];
        } else {
          var gv = depth === 16 ? val : Math.round(val * 255 / maxv);
          r = g = bl = gv;
        }
      } else if (ctype === 2) {
        var k = xx * 3 * (depth >> 3);
        var st = depth >> 3;
        r = row[k]; g = row[k + st]; bl = row[k + 2 * st];
      } else if (ctype === 4) {
        var k4 = xx * 2 * (depth >> 3);
        r = g = bl = row[k4]; al = row[k4 + (depth >> 3)];
      } else {
        var st6 = depth >> 3;
        var k6 = xx * 4 * st6;
        r = row[k6]; g = row[k6 + st6]; bl = row[k6 + 2 * st6]; al = row[k6 + 3 * st6];
      }
      if (al < 255) {
        r = (r * al + 255 * (255 - al)) / 255;
        g = (g * al + 255 * (255 - al)) / 255;
        bl = (bl * al + 255 * (255 - al)) / 255;
      }
      var o = (yy * width + xx) * 3;
      rgb[o] = r; rgb[o + 1] = g; rgb[o + 2] = bl;
    }
  }
  return { width: width, height: height, rgb: rgb };
}

// Nearest Pebble 64-color index (0bRRGGBB) for an RGB triple
function pebbleColor(r, g, b) {
  return (Math.round(r / 85) << 4) | (Math.round(g / 85) << 2) | Math.round(b / 85);
}

function colorDist(a, b) {
  var dr = ((a >> 4) & 3) - ((b >> 4) & 3);
  var dg = ((a >> 2) & 3) - ((b >> 2) & 3);
  var db = (a & 3) - (b & 3);
  return dr * dr * 3 + dg * dg * 4 + db * db * 2;
}

// A fixed 16 colours per style, as in PebbleMaps, plus traffic green/yellow/red for the route.
// Slot 0 is the map background.
var PALETTES = {
  light: [0x3F, 0x15, 0x2E, 0x04, 0x1B, 0x06, 0x2A, 0x38, 0x00, 0x07, 0x30, 0x0C, 0x2B, 0x3A, 0x3C, 0x3E],
  dark: [0x01, 0x2A, 0x04, 0x02, 0x15, 0x24, 0x3F, 0x1B, 0x30, 0x00, 0x05, 0x16, 0x06, 0x0C, 0x2F, 0x3C]
};

function paletteMap(style) {
  var pal = PALETTES[style] || PALETTES.light, map = new Uint8Array(64);
  for (var m = 0; m < 64; m++) {
    var best = 0, bestD = 1e9;
    for (var j = 0; j < pal.length; j++) {
      var d = colorDist(m, pal[j]);
      if (d < bestD) { bestD = d; best = j; }
    }
    map[m] = best;
  }
  return map;
}

// {width, height, rgb} -> {width, height, stride, palette: [GColor8 x16], data: 4-bit, leftmost pixel high nibble}
function pack(img, style) {
  var w = img.width, h = img.height, rgb = img.rgb, map = paletteMap(style);
  var stride = (w + 1) >> 1, data = new Uint8Array(stride * h);
  for (var y = 0; y < h; y++) {
    for (var x = 0; x < w; x++) {
      var i = (y * w + x) * 3;
      var v = map[pebbleColor(rgb[i], rgb[i + 1], rgb[i + 2])];
      var o = y * stride + (x >> 1);
      if (x & 1) data[o] |= v; else data[o] |= v << 4;
    }
  }
  return { width: w, height: h, stride: stride, palette: (PALETTES[style] || PALETTES.light).map(function (c) { return 0xC0 | c; }), data: data };
}

// For the driving map, as in PebbleMaps' image.js: a big picture is turned into Pebble colours once
// (toBase), and each watch view cut from it is packed with packBase.
function toBase(img) {
  var n = img.width * img.height, rgb = img.rgb, px = new Uint8Array(n);
  for (var i = 0; i < n; i++) px[i] = pebbleColor(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]);
  return { width: img.width, height: img.height, px: px };
}

var palMaps = {};
function packBase(px, w, h, style) {
  var key = PALETTES[style] ? style : 'light';
  var map = palMaps[key] || (palMaps[key] = paletteMap(key));
  var stride = (w + 1) >> 1, data = new Uint8Array(stride * h);
  for (var y = 0; y < h; y++) {
    for (var x = 0; x < w; x++) {
      var v = map[px[y * w + x]], o = y * stride + (x >> 1);
      if (x & 1) data[o] |= v; else data[o] |= v << 4;
    }
  }
  return { width: w, height: h, stride: stride, palette: PALETTES[key].map(function (c) { return 0xC0 | c; }), data: data };
}

// The driving map, run-length coded: maps are mostly flat colour, so this is a quarter or less of
// packBase's size, and the watch keeps it like this (two of them fit where one 4-bit picture did)
// and decodes it straight onto the screen. Row by row; a row's codes never run into the next:
//   0x00-0xDF  a run of (b >> 4) + 1 pixels (1-14) of colour b & 15
//   0xE0-0xEF  (b & 15) + 1 literal pixels follow, two to a byte, high nibble first
//   0xF0-0xFF  a run of 15 + the next byte (15-270) pixels of colour b & 15
function packRle(px, w, h, style) {
  var key = PALETTES[style] ? style : 'light';
  var map = palMaps[key] || (palMaps[key] = paletteMap(key));
  var out = [], lit = [];
  var flush = function () {
    while (lit.length) {
      var n = Math.min(16, lit.length), part = lit.splice(0, n);
      out.push(0xE0 | (n - 1));
      for (var i = 0; i < n; i += 2) out.push(part[i] << 4 | (i + 1 < n ? part[i + 1] : 0));
    }
  };
  for (var y = 0; y < h; y++) {
    var row = y * w, x = 0;
    while (x < w) {
      var c = map[px[row + x]], L = 1;
      while (x + L < w && L < 270 && map[px[row + x + L]] === c) L++;
      if (L >= 3) {
        flush();
        if (L <= 14) out.push((L - 1) << 4 | c);
        else out.push(0xF0 | c, L - 15);
      } else {
        for (var k = 0; k < L; k++) lit.push(c);
      }
      x += L;
    }
    flush();
  }
  return { width: w, height: h, palette: PALETTES[key].map(function (c) { return 0xC0 | c; }), data: new Uint8Array(out), rle: true };
}

// The watch's decoder, for tests: 4-bit indices, w * h.
function unpackRle(data, w, h) {
  var px = new Uint8Array(w * h), i = 0;
  for (var y = 0; y < h; y++) {
    var x = 0;
    while (x < w) {
      var b = data[i++], n, c;
      if (b < 0xE0) { n = (b >> 4) + 1; c = b & 15; for (var k = 0; k < n; k++) px[y * w + x++] = c; }
      else if (b < 0xF0) {
        n = (b & 15) + 1;
        for (var j = 0; j < n; j++) { var v = data[i + (j >> 1)]; px[y * w + x++] = j & 1 ? v & 15 : v >> 4; }
        i += (n + 1) >> 1;
      } else { n = 15 + data[i++]; c = b & 15; for (var m = 0; m < n; m++) px[y * w + x++] = c; }
    }
  }
  return px;
}

function background(style) { return (PALETTES[style] || PALETTES.light)[0]; }

module.exports = { decodePNG: decodePNG, pebbleColor: pebbleColor, pack: pack, toBase: toBase, packBase: packBase, packRle: packRle, unpackRle: unpackRle,
                   background: background, PALETTES: PALETTES };
