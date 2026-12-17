// What a card shows on the watch, worked out on the phone: the watch's own geometry (geom.c), its
// fonts' glyph widths (fontmetrics.js, from the Gothic fonts themselves) and its line breaking
// (ui.c), so the phone knows before it sends a layout whether every word of a card is on the glass
// or some are cut off, scroll by, or never show. Pure; runs in Node tests. Keep it in step with
// src/c/geom.c and src/c/ui.c (the lab checks it against the emulator: lab/README.md).
var P = require('./protocol');
var M = require('./fontmetrics');
var viz = require('./viz');
var SIZE = P.SIZE, KIND = P.KIND;

// ---- text ---------------------------------------------------------------------------------------
var F14 = 'GOTHIC_14', F14B = 'GOTHIC_14_BOLD', F18 = 'GOTHIC_18', F18B = 'GOTHIC_18_BOLD', F24B = 'GOTHIC_24_BOLD';

// Code points of s (ES5: pairs of surrogates joined by hand).
function codes(s) {
  s = String(s || '');
  var out = [];
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if (c >= 0xD800 && c < 0xDC00 && i + 1 < s.length) { c = 0x10000 + ((c - 0xD800) << 10) + (s.charCodeAt(++i) - 0xDC00); }
    out.push(c);
  }
  return out;
}

// The width of s in pixels, as graphics_text_layout_get_content_size gives it. A character the
// font lacks comes from the system's fallback font (arrows, symbols): counted generously.
function width(s, font) {
  var f = M[font], w = 0;
  codes(s).forEach(function (c) { w += adv(f, c); });
  return w;
}

// ui.c's font_h (the rows its caps take) and font_dy (how far above them its box starts).
function fontH(font) { return /14/.test(font) ? 10 : /18/.test(font) ? 13 : /24/.test(font) ? 17 : 20; }

// How many characters of p (whole words) fit in w (ui.c's fit): 0 if not even one word does.
// Widths add up glyph by glyph (the fonts have no kerning), so one pass does.
function adv(f, c) {
  if (c >= 32 && c < 127) return f.ascii.charCodeAt(c - 32) - 48;
  if (f.extra[c] != null) return f.extra[c];
  return c === 10 ? 0 : Math.round(f.h * 0.8);
}
function fitChars(p, font, w) {
  var f = M[font], best = 0, run = 0;
  for (var i = 0; i <= p.length; i++) {
    var ch = p[i];
    if (i > 0 && (ch === ' ' || ch === undefined || ch === '\n')) {
      if (run > w && best) break;
      best = i;
      if (ch === '\n') break;
    }
    if (i < p.length) run += adv(f, p.charCodeAt(i));
  }
  return best;
}

// Line starts of s at widths w[0..] (ui.c's layout): the lines it wraps into.
function wrapLines(s, font, w) {
  var lines = [], p = String(s || '');
  while (p.length && lines.length < 24) {
    var n = fitChars(p, font, w[Math.min(lines.length, w.length - 1)]);
    if (!n) n = p.length;
    lines.push(p.slice(0, n).replace(/\s+$/, ''));
    p = p.slice(n).replace(/^[ \n]+/, '');
  }
  return lines;
}

// ---- geometry (geom.c) ----------------------------------------------------------------------------
var STROKE = 2, PAD = 6, CARD_X = 4, CARD_GAP = 4, DISC_R = 15, HEADER_H = 20;

function isqrt(v) { return v <= 0 ? 0 : Math.floor(Math.sqrt(v)); }

var GEOS = {};
function geometry(platform) {
  platform = platform === 'emery' ? 'emery' : 'gabbro';
  if (GEOS[platform]) return GEOS[platform];
  var g;
  if (platform === 'gabbro') {
    var W = 260, H = 260;
    g = { platform: platform, round: true, w: W, h: H, cx: W / 2, cy: H / 2, radius: W / 2, railR: 130, railX: W - 60 };
    g.railC = { x: W - 60 + 130, y: H / 2 };
    var top = 54, bottom = H - 22;
    g.cellH = Math.floor((bottom - top) / 4);
    g.grid = { x: CARD_X, y: top, w: g.railX - CARD_GAP - CARD_X, h: g.cellH * 4 };
  } else {
    g = { platform: platform, round: false, w: 200, h: 228, railX: 200 - 36 };
    var t = 46;
    g.cellH = Math.floor((g.h - 3 - t) / 4);
    g.grid = { x: CARD_X, y: t, w: g.railX - CARD_GAP - CARD_X, h: g.cellH * 4 };
  }
  g.cellW = Math.floor(g.grid.w / 2);
  GEOS[platform] = g;
  return g;
}

var UNITS = {};
UNITS[SIZE.T] = [1, 1]; UNITS[SIZE.Q] = [1, 2]; UNITS[SIZE.S] = [2, 1]; UNITS[SIZE.M] = [2, 2];
UNITS[SIZE.L] = [2, 3]; UNITS[SIZE.V3] = [1, 3]; UNITS[SIZE.V4] = [1, 4];

function cardRect(g, size, col, row) {
  if (size === SIZE.FULL) return g.round ? { x: 0, y: 0, w: g.w, h: g.h } : { x: CARD_X, y: CARD_X, w: g.railX - CARD_GAP - CARD_X, h: g.h - 2 * CARD_X };
  var u = UNITS[size] || [2, 4], cols = u[0], rows = u[1];
  if (col + cols > 2) col = 2 - cols;
  if (row + rows > 4) row = 4 - rows;
  var half = CARD_GAP / 2;
  var x0 = g.grid.x + col * g.cellW + (col ? half : 0);
  var x1 = g.grid.x + (col + cols) * g.cellW - (col + cols < 2 ? half : 0);
  var y0 = g.grid.y + row * g.cellH, y1 = y0 + rows * g.cellH - CARD_GAP;
  if (g.round) { if (col === 0) x0 = 0; if (col + cols === 2) x1 = g.w; }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function chord(r, dy) { var q = r * r - dy * dy; return q < 0 ? -1 : isqrt(q); }
function railLeft(g, y, grow) {
  if (!g.round) return g.railX - grow;
  var h = chord(g.railR + grow, y - g.railC.y);
  return h < 0 ? g.w + 100 : g.railC.x - h;
}
function span(g, rc, y, k) {
  if (y < rc.y || y >= rc.y + rc.h) return null;
  var left = rc.x + k, right = rc.x + rc.w - 1 - k;
  if (g.round) {
    var h = chord(g.radius - CARD_X - k, y - g.cy);
    if (h < 0) return null;
    if (g.cx - h > left) left = g.cx - h;
    if (g.cx + h < right) right = g.cx + h;
    var rail = railLeft(g, y, CARD_GAP + k) - 1;
    if (rail < right) right = rail;
  }
  return right < left ? null : { l: left, r: right };
}
// geom_content: the text box for rows y..y+h-1 of a card.
function content(g, rc, y, h, pad) {
  var L = -1000, R = 1000;
  var mid = g.round ? Math.min(Math.max(g.cy, y), y + h - 1) : y;
  [y, y + h - 1, mid].forEach(function (yy) {
    yy = Math.min(Math.max(yy, rc.y), rc.y + rc.h - 1);
    var s = span(g, rc, yy, STROKE + pad);
    if (!s) return;
    if (s.l > L) L = s.l;
    if (s.r < R) R = s.r;
  });
  if (L === -1000) return { x: rc.x, w: 0 };
  if (R < L) R = L;
  return { x: L, w: R - L + 1 };
}

// ---- what each card shows (ui.c's draw_card) ------------------------------------------------------
// One part of a card: its text, the room it had, and how it fared there. "fit": all of it shows;
// "cut": it ends in an ellipsis (lost for good); "scroll": it glides now and then (lost at a glance);
// "hidden": not drawn at all at this size.
function part(name, text, need, room, how) {
  var fate = !text ? 'empty' : need <= room ? 'fit' : how;
  return { name: name, text: text, need: need, room: room, fate: fate, shown: !text ? 1 : fate === 'fit' ? 1 : Math.max(0, Math.min(1, room / need)) };
}

// Room a picture in the margin takes from the words of the part being measured (ui.c's s_inset).
var inset = 0, rinset = 0;   // and from the right end of a row (the sky in a one-row weather card)

// A single line at row y (ui.c's line / line_scroll).
function oneLine(g, rc, y, text, font, how, x0) {
  var c = content(g, rc, y, fontH(font), PAD);
  c = { x: c.x + inset, w: c.w - inset - rinset };
  var w = c.w - (x0 && x0 > c.x ? x0 - c.x : 0);
  return part('line', text, width(text, font), w, how);
}

// Wrapped text from y to bottom (ui.c's para): lines that fit, or the whole text glides.
function paragraph(g, rc, y, bottom, text, font) {
  var h = fontH(font), lh = h + 6, rows = 0, w = [];
  for (var yy = y; yy + h <= bottom; yy += lh) { w.push(content(g, rc, yy, h, PAD).w - inset); rows++; }
  if (!text) return part('body', '', 0, 0, 'fit');
  if (!rows) return part('body', text, 1, 0, 'hidden');
  var lines = wrapLines(text, font, w);
  var p = part('body', text, lines.length, rows, 'scroll');
  p.lines = lines;
  // A single word wider than its row is cut too.
  lines.forEach(function (l, i) { if (i < rows && width(l, font) > w[i]) { p.fate = 'cut'; p.shown = Math.min(p.shown, 0.8); } });
  // A sentence in a column a word or two wide all shows, but reads slowly, word by word.
  var chars = lines.reduce(function (n, l) { return n + l.length; }, 0);
  if (lines.length > 3 && chars / lines.length < 13) p.cramped = true;
  return p;
}

function itemsOf(c) { return String(c.items || '').split('\n').filter(Boolean).map(function (l) { var t = l.split('\t'); return [t[0] || '', t[1] || '']; }); }

// Everything a card shows at a size and place: { parts, shown (0..1, weighted), lost (text you
// can't read at a glance) }. Cards the measure doesn't model in detail (maps, the driving view,
// hourly forecasts, metrics, lists) are judged by rows.
function card(c, size, col, row, platform) {
  inset = rinset = 0;
  try { return card0(c, size, col, row, platform); } finally { inset = rinset = 0; }
}
var HOUR_ROW = 28, HOUR_COL = 33;
// ui.c's hour_r and draw_hours_row: the biggest sky that clears an hour's words (tw wide, the
// time's 'p' tail too when desc) in a column cw wide and h tall, and how many hours a strip w wide
// shows: five if they keep the skies HOUR_R_MIN or bigger, else four. Now is named by its hour,
// the one before the next ("6p" before "7p").
var HOUR_R_MIN = 9, HOUR_R_MAX = 11, F14B = 'GOTHIC_14_BOLD', LH14 = 10;
function hourR(cw, h, tw, desc) {
  for (var r = HOUR_R_MAX; r > 4; r--) {
    if (2 * r + 1 > h) continue;
    var dx = 2 * (cw - 2 - r - tw), dy = h - 1 - 2 * (LH14 - 1), dd = Math.abs(h - 1 - 2 * (LH14 + 2));
    if (dx < 0 || dx * dx + dy * dy <= 4 * r * r) continue;
    if (desc && dx * dx + dd * dd <= 4 * r * r) continue;
    return r;
  }
  return 4;
}
function hourBefore(next) {
  var m = /^(\d+)([ap]?)/.exec(next || '');
  if (!m) return '';
  var n = +m[1];
  if (!m[2]) return String((n + 23) % 24);
  var hh = (n % 12 + (m[2] === 'p' ? 12 : 0) + 23) % 24;
  return (hh % 12 || 12) + (hh < 12 ? 'a' : 'p');
}
function stripHours(items, w, h) {
  var most = Math.min(5, Math.floor(w / HOUR_COL), items.length);
  if (most < 1) return 0;
  for (var cols = most; cols >= 1; cols--) {
    for (var deg = 1; deg >= 0; deg--) {
      var mw = 0, desc = false;
      for (var k = 0; k < cols; k++) {
        var lb = k === 0 && items[0][0] === 'Now' && items[1] && hourBefore(items[1][0]) || items[k][0], t = (parseInt(items[k][1], 10) || 0) + (deg ? '°' : '');
        var a = lb === 'Now' ? 0 : width(lb, F14B);
        mw = Math.max(mw, a, width(t, F14B));
        if (a && /p$/.test(lb)) desc = true;
      }
      if (hourR(Math.floor(w / cols), h, mw, desc) >= HOUR_R_MIN) return cols;
    }
    if (cols <= 4) return cols;
  }
  return most;
}
var TALL_NEED = DISC_R * 2 + 6 + 17 + 6 + 2 * 16;   // ui.c's draw_hourly, standing: an hour a row
function card0(c, size, col, row, platform) {
  var g = geometry(platform);
  var margin = viz.margin(c, size);
  var rc = cardRect(g, size, col || 0, row || 0);
  var full = size === SIZE.FULL;
  var top = rc.y + STROKE + 4, bottom = rc.y + rc.h - STROKE - 4;
  if (full && g.round) { top = 34; bottom = g.h - 30; }
  var mid = Math.floor((top + bottom) / 2), parts = [];
  var title = String(c.title || ''), body = String(c.body || ''), kind = c.kind || KIND.TEXT;
  var narrow = size === SIZE.T || size === SIZE.Q || size === SIZE.V3 || size === SIZE.V4;
  var items = itemsOf(c);

  if (kind === KIND.MAP || kind === KIND.NAV) return result(parts, size === SIZE.L || full ? 1 : size === SIZE.M ? 0.85 : 0.4);
  if (kind === KIND.HOURLY) {
    // One row: the next hours across it, each its time over its temperature beside a big sky, as
    // many as leave the skies big (ui.c's draw_hours_row). Four is the forecast; three is most of it.
    if (size === SIZE.S) {
      var band = content(g, rc, top, bottom - top, PAD);
      return result([part('hours', 'hours', 4, stripHours(items, band.w, bottom - top), 'hidden')]);
    }
    if (size === SIZE.T) return result([part('hours', 'hours', 3, 0, 'hidden')], 0.3);
    if (size === SIZE.V3 || size === SIZE.V4) return result([part('hours', 'hours', Math.min(items.length, 3), Math.min(4, Math.floor((bottom - top) / HOUR_ROW)), 'hidden')]);
    var cols = Math.floor(content(g, rc, top + HEADER_H, 30, PAD).w / (DISC_R * 2 + 6));
    // Three hours ahead is the forecast; a fourth is a bonus where it fits.
    return result([part('hours', 'hours', Math.min(items.length, 3), cols, 'hidden'), oneLine(g, rc, top + 1, title, F18B, 'scroll')]);
  }
  if (kind === KIND.METRICS && (size === SIZE.S || size === SIZE.T || size === SIZE.Q)) {
    var room = size === SIZE.S ? 2 : 1;
    return result([part('values', 'values', items.length, room, 'hidden')]);
  }

  if (size === SIZE.T || size === SIZE.S) {
    var a = title, b = body, x0 = 0;
    inset = margin;
    if (size === SIZE.S && kind === KIND.TEXT) rinset = viz.right(c, size);
    if (kind !== KIND.TEXT && kind !== KIND.RICH && items.length) { if (kind === KIND.METRICS) { a = items[0][0]; b = items[0][1]; } else b = items[0][0]; }
    if (size === SIZE.T || !a) {
      parts.push(oneLine(g, rc, mid - 7, b || a, F18B, 'scroll', x0));
      if (size === SIZE.T && a && b) parts.push(part('title', a, 1, 0, 'hidden'));
    } else {
      var t = oneLine(g, rc, mid - 13, a, F14B, 'cut', x0); t.name = 'title'; parts.push(t);
      var l = oneLine(g, rc, mid + 2, b, F18B, 'scroll', x0); l.name = 'body'; parts.push(l);
    }
    if (kind === KIND.LIST && items.length > 1) parts.push(part('items', 'more', items.length, 1, 'hidden'));
    return result(parts);
  }

  var tall = c.vizGlance && kind === KIND.TEXT && (size === SIZE.V3 || size === SIZE.V4);
  if ((size === SIZE.Q && kind !== KIND.LIST) || tall) {
    if (tall && bottom - top > TALL_NEED) top += Math.floor((bottom - top - TALL_NEED) / 2);   // ui.c centres the block
    var val = body, lab = title;
    if (kind === KIND.METRICS && items.length) { val = items[0][1]; lab = items[0][0]; }
    var v = oneLine(g, rc, top + DISC_R * 2 + 6, val, F24B, 'cut'); v.name = 'value'; parts.push(v);
    // ui.c: the label as big as it can be on one line, small when it needs more.
    var ly = top + DISC_R * 2 + 6 + fontH(F24B) + 6, lf = F14;
    if (ly + fontH(F18) <= bottom && width(lab, F18) <= content(g, rc, ly, fontH(F18), PAD).w - inset - rinset) lf = F18;
    var p = paragraph(g, rc, ly, bottom, lab, lf); p.name = 'label'; parts.push(p);
    return result(parts);
  }

  // Text, lists, rich cards: a header, the dotted rule, then the body or the rows.
  var ht = oneLine(g, rc, top + 3, title, F18B, 'scroll'); ht.name = 'title'; parts.push(ht);
  var y = top + HEADER_H + 4 + 7;
  inset = margin;   // the picture runs down the margin beside the body, under the header
  if (kind === KIND.LIST || kind === KIND.RICH) {
    // ui.c: a rich card's lone value row ("1.84 mi") sits on the title's line when both fit there.
    if (kind === KIND.RICH && !narrow && !(c.value >= 0) && title && items.length === 1 && !items[0][0] && items[0][1] &&
        width(title, F18B) + 8 + width(items[0][1], F18) <= content(g, rc, top + 3, fontH(F18B), PAD).w) items = [];
    var rowH = narrow ? 34 : 21, fitRows = 0;
    items.slice(0, 8).forEach(function () { if (y + (narrow ? 30 : 13) <= bottom) { fitRows++; y += rowH; } });
    // A rich card's rows (stars, distance) are what it is known by; its words are what it says.
    if (items.length) parts.push(part(kind === KIND.RICH ? 'meta' : 'items', 'rows', items.length, fitRows, 'hidden'));
    if (kind === KIND.RICH && body) parts.push(paragraph(g, rc, y + 2, bottom, body, F14));
    return result(parts);
  }
  if (kind === KIND.METRICS) {
    var per = narrow ? 1 : 2, rws = narrow ? 4 : 2;
    return result([part('values', 'values', items.length, per * rws, 'hidden')]);
  }
  parts.push(paragraph(g, rc, y, bottom, body, full || size === SIZE.L ? F18B : F18));
  return result(parts);
}

// How much a card says at a glance, 0..1: its body and value count most, its title next; text
// that scrolls by is worth a little, text cut off or never drawn nothing.
var WEIGHT = { value: 3, body: 3, line: 3, label: 1.5, title: 2, items: 3, values: 3, hours: 3, meta: 1.5 };
function result(parts, fixed) {
  var tot = 0, got = 0, lost = [];
  parts.forEach(function (p) {
    if (p.fate === 'empty') return;
    var w = WEIGHT[p.name] || 2;
    tot += w;
    // A title gliding in its header still shows its first words, which lead.
    var glide = p.name === 'title' ? 0.6 : 0.35;
    var s = p.fate === 'fit' ? 1 : p.fate === 'scroll' ? glide * p.shown : p.fate === 'cut' ? 0.7 * p.shown : 0;
    if (p.cramped) { s *= 0.35; lost.push(p.name + ' cramped'); }   // read word by word, like text gliding by
    got += w * s;
    if (p.fate !== 'fit') lost.push(p.name + ' ' + p.fate);
  });
  var shown = fixed != null ? fixed : tot ? got / tot : 0;
  return { parts: parts, shown: shown, lost: lost };
}

module.exports = { _hourBefore: hourBefore, width: width, wrapLines: wrapLines, geometry: geometry, cardRect: cardRect, content: content, card: card,
                   fontH: fontH, UNITS: UNITS };
