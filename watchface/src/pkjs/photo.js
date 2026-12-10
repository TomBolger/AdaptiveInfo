// A photo for the watch: cropped to fill w x h, scaled down, its 16 most-used Pebble colours chosen
// as its palette, then dithered (Floyd-Steinberg) to them and packed 4 bits a pixel, leftmost pixel
// in the high nibble, as the map pictures are (img.c). Pure: runs in Node.
var mapimage = require('./mapimage');

var LEVEL = [0, 85, 170, 255];

// {width, height, rgb} -> the same at w x h, cropped to the same shape from the middle (box average).
function fill(img, w, h) {
  var sw = img.width, sh = img.height, scale = Math.max(w / sw, h / sh);
  var cw = w / scale, ch = h / scale, ox = (sw - cw) / 2, oy = (sh - ch) / 2;
  var out = new Float32Array(w * h * 3);
  for (var y = 0; y < h; y++) {
    var y0 = Math.floor(oy + y * ch / h), y1 = Math.max(y0 + 1, Math.floor(oy + (y + 1) * ch / h));
    for (var x = 0; x < w; x++) {
      var x0 = Math.floor(ox + x * cw / w), x1 = Math.max(x0 + 1, Math.floor(ox + (x + 1) * cw / w));
      var r = 0, g = 0, b = 0, n = 0;
      for (var yy = y0; yy < y1 && yy < sh; yy++) {
        for (var xx = x0; xx < x1 && xx < sw; xx++) {
          var i = (yy * sw + xx) * 3;
          r += img.rgb[i]; g += img.rgb[i + 1]; b += img.rgb[i + 2]; n++;
        }
      }
      var o = (y * w + x) * 3;
      out[o] = n ? r / n : 0; out[o + 1] = n ? g / n : 0; out[o + 2] = n ? b / n : 0;
    }
  }
  return out;
}

function rgbOf(c) { return [LEVEL[(c >> 4) & 3], LEVEL[(c >> 2) & 3], LEVEL[c & 3]]; }

function toWatch(img, w, h) {
  var px = fill(img, w, h), n = w * h, count = new Uint32Array(64);
  for (var i = 0; i < n; i++) count[mapimage.pebbleColor(px[i * 3], px[i * 3 + 1], px[i * 3 + 2])]++;
  var pal = [];
  for (var c = 0; c < 64; c++) if (count[c]) pal.push(c);
  pal.sort(function (a, b) { return count[b] - count[a]; });
  pal = pal.slice(0, 16);
  while (pal.length < 16) pal.push(pal.length ? pal[pal.length - 1] : 0);
  var prgb = pal.map(rgbOf), stride = (w + 1) >> 1, data = new Uint8Array(stride * h);
  for (var y = 0; y < h; y++) {
    for (var x = 0; x < w; x++) {
      var o = (y * w + x) * 3, r = px[o], g = px[o + 1], b = px[o + 2], best = 0, bestD = 1e12;
      for (var k = 0; k < 16; k++) {
        var dr = r - prgb[k][0], dg = g - prgb[k][1], db = b - prgb[k][2], d = dr * dr * 3 + dg * dg * 4 + db * db * 2;
        if (d < bestD) { bestD = d; best = k; }
      }
      var er = r - prgb[best][0], eg = g - prgb[best][1], eb = b - prgb[best][2];
      [[1, 0, 7], [-1, 1, 3], [0, 1, 5], [1, 1, 1]].forEach(function (s) {
        var xx = x + s[0], yy = y + s[1];
        if (xx < 0 || xx >= w || yy >= h) return;
        var q = (yy * w + xx) * 3, f = s[2] / 16;
        px[q] += er * f; px[q + 1] += eg * f; px[q + 2] += eb * f;
      });
      var at = y * stride + (x >> 1);
      if (x & 1) data[at] |= best; else data[at] |= best << 4;
    }
  }
  return { width: w, height: h, stride: stride, palette: pal.map(function (c) { return 0xC0 | c; }), data: data };
}

module.exports = { toWatch: toWatch, fill: fill };
