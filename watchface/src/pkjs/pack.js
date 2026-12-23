// The packer: cards onto the watch's 2×4 grid. Pure; runs in Node tests.
//
// Nothing here guesses at what a size shows. Each card is tried at every size and spot it could
// take, in the form it would show there (dress), and measured the way the watch will draw it
// (measure.js: the watch's own fonts, round rows and line breaking). Then every arrangement is
// tried (the grid is small) and the best by the rules below (packing) is kept. A size or spot
// where a card can't be read is never tried: "Zoe d…" is worse than a card left off.
// A screen-filling card (driving, a full map) takes the whole screen.
var P = require('./protocol');
var measure = require('./measure');
var viz = require('./viz');
var relevance = require('./relevance');
var SIZE = P.SIZE, KIND = P.KIND;

var UNITS = measure.UNITS;
var COLS = 2, ROWS = 4;
var ORDER = [SIZE.T, SIZE.Q, SIZE.S, SIZE.V3, SIZE.M, SIZE.V4, SIZE.L];   // by area, small first

function cells(size) { var u = UNITS[size]; return u ? u[0] * u[1] : 8; }

// ---- forms: what a card shows at each size ----------------------------------------------------
// A card can carry, besides its title and body:
//   glance {value, label}: its value and what it is ("4°" Cloudy, "45m" Dentist), for one cell;
//   line: its body in a few words, for one row under its title ("Snow from 3pm").

// Its value and label, if it has them (a body that's already a value counts).
function glance(c) {
  if (c.glance && c.glance.value) return c.glance;
  var b = String(c.body || '');
  return b && b.length <= 7 && c.kind !== KIND.LIST && c.kind !== KIND.METRICS ? { value: b, label: c.title || '' } : null;
}

var WORDS = [KIND.TEXT, KIND.RICH, KIND.HOURLY];

// The forms a card can take at size z, each with how much of its message it carries. One cell
// (T) shows one line: its value and label together ("4° Cloudy"), never a value alone nobody can
// place. Q shows the value big with the label under it. One row (S) shows the title and its line.
// Bigger sizes show the card as it is. Anywhere, a body made of parts ("38° · wind 14mph · dark
// 4:20pm", or sentences) can leave its last parts off rather than scroll: what's kept reads.
function forms(c, z) {
  var g = glance(c), words = WORDS.indexOf(c.kind || KIND.TEXT) >= 0;
  // A timeline with rows that earn their room: also shorter, the least useful rows off (compose.js).
  if (c.subsets && c.subsets.length && z !== SIZE.T && z !== SIZE.Q)
    return [{ d: c, info: 1 }].concat(c.subsets.map(function (s) { return { d: Object.assign({}, c, s, { subsets: null }), info: s.info }; }));
  if (!words) return [{ d: c, info: 1 }];
  if (z === SIZE.T || z === SIZE.Q) {
    if (!g) return [];   // a sentence has no one-cell form
    var label = g.label || c.title || '';
    var self = c.body && String(c.body) === g.value;
    if (z === SIZE.T) return [{ d: Object.assign({}, c, { kind: KIND.TEXT, title: '', body: (g.value + ' ' + label).trim(), items: '' }), info: self ? 0.9 : 0.8 }];
    return [{ d: Object.assign({}, c, { kind: KIND.TEXT, title: label, body: g.value, items: '', vizGlance: true }), info: self ? 1 : 0.95 }];
  }
  // Standing tall: the value big under its picture (a ring for a countdown, the sky for the
  // weather), its label under it; or the card's own words in a column.
  var tall = [];
  if ((z === SIZE.V3 || z === SIZE.V4) && g) {
    var lab = g.label || c.title || '', me = c.body && String(c.body) === g.value;
    tall.push({ d: Object.assign({}, c, { kind: KIND.TEXT, title: lab, body: g.value, items: '', vizGlance: true }), info: me ? 1 : 0.95 });
  }
  // Made wide to close a hole where its words don't read whole: its value instead.
  if ((z === SIZE.M || z === SIZE.L) && g && (c.kind === KIND.TEXT || !c.kind) && String(c.body || '') !== g.value)
    tall.push({ d: Object.assign({}, c, { kind: KIND.TEXT, title: g.label || c.title || '', body: g.value, items: '' }), info: 0.6 });
  if (c.kind === KIND.HOURLY && z !== SIZE.S) return tall.concat([{ d: c, info: 1 }]);
  // In one row: the hours across it (time, sky, temperature), or else its line.
  var strip = c.kind === KIND.HOURLY && z === SIZE.S && c.items ? [{ d: c, info: 1 }] : [];
  var base = z === SIZE.S ? { kind: KIND.TEXT, items: '' } : {};
  var out = [];
  if (z === SIZE.S && c.line && c.line !== c.body) out.push({ d: Object.assign({}, c, base, { body: c.line }), info: 0.9 });
  // A headline that is the news on its own ("Chair 6 on wind hold"): its title alone in one row.
  if (z === SIZE.S && c.headline && c.title && c.body) out.push({ d: Object.assign({}, c, base, { body: '' }), info: 0.8 });
  // A card that is only a value and its label says them in its line.
  var body = String(c.body || '') || (c.kind === KIND.TEXT || !c.kind ? String(c.line || '') || (g ? (g.value + ' ' + (g.label || '')).trim() : '') : '');
  out.push({ d: Object.assign({}, c, base, { body: body }), info: 1 });
  var parts = splitParts(body);
  for (var n = parts.length - 1; n >= 1; n--) {
    var kept = parts.slice(0, n).join('');
    out.push({ d: Object.assign({}, c, base, { body: kept.replace(/\s*[·,;]\s*$/, '').trim() }), info: 0.6 + 0.4 * kept.length / body.length });
  }
  // "Two clear hours before the review: good for the budget doc" makes its point before the colon.
  var point = /^([^:]{20,}):\s/.exec(body);
  if (point && (c.kind === KIND.TEXT || !c.kind)) out.push({ d: Object.assign({}, c, base, { body: point[1].trim() }), info: 0.6 + 0.4 * point[1].length / body.length });
  // An hour-by-hour forecast in one row is only its first line: the hours are left off.
  if (c.kind === KIND.HOURLY) out.forEach(function (f) { f.info *= 0.7; });
  return tall.concat(strip, out);
}
// "a · b · c", "a, b" or "One. Two." into its parts, each with its separator.
function splitParts(s) {
  return s.match(/(?:[^·.;,]|[.,](?=\S))+(?:\s*·\s*|[.;,](?:\s+|$)|$)/g) || [s];
}
function dress(c, z) { var f = forms(c, z); return f.length ? f[0].d : null; }

// The sizes a card could take at all.
function sizesFor(c) {
  if (c.fixed) return [UNITS[c.size] ? c.size : SIZE.M];
  var list = ORDER.slice();
  if (c.kind === KIND.MAP) list = [SIZE.M, SIZE.L];
  if (c.kind === KIND.METRICS) list = list.filter(function (z) { return z !== SIZE.V3 && z !== SIZE.V4; });
  // What an AI wrote, with nothing to look at but words, says little in one row, and a second makes it
  // worth reading: two or more (or a cell, for its value). Words from live data, see oneRowOk below.
  if (relevance.wordsOnly(c, KIND) && relevance.written(c) && !c.pin && !(c.shapes && c.shapes[SIZE.S] > 0)) list = list.filter(function (z) { return z !== SIZE.S && z !== SIZE.T; });
  if (c.minSize != null && UNITS[c.minSize]) list = list.filter(function (z) { return cells(z) >= cells(c.minSize); });
  if (c.pinSize != null && UNITS[c.pinSize] && list.indexOf(c.pinSize) < 0) list.push(c.pinSize);   // pinned in this shape (ratings.js)
  return list;
}

// ---- measuring, remembered --------------------------------------------------------------------
var memo = {}, memoN = 0;
function key(c, z, col, row, platform) {
  var f = fitsFor(c, z, col, row).map(function (w) { return w.title + '\u0002' + w.body; }).join('\u0003');
  return [platform, z, col, row, c.kind, c.title, c.body, c.items, c.line, c.glance && c.glance.value, c.glance && c.glance.label,
          c.fittable ? 1 : 0, f || (failedAt(c, z, col, row) ? 'failed' : '')].join('\u0001');
}

// ---- words written for the room ------------------------------------------------------------------
// A card your AI may word (c.fittable) can be placed where its words don't fit yet: once the
// screen is planned, the AI writes it again for the room it got (fit.js), and that text, kept in
// c.fit by spot, is what shows. Until then the packer counts on it, by how much of the card such a
// room can hold. Only text rooms (a row, two, three across); a cell or a column keeps its own forms.
var FIT_SIZES = [SIZE.S, SIZE.M, SIZE.L];
var FIT_OK = 0.97;   // reads whole, nothing gliding by
function spotKey(z, col, row) { return z + ':' + (col || 0) + ':' + (row || 0); }
function fitted(c, z, col, row) { var f = c.fit && c.fit[spotKey(z, col, row)]; return f && !f.failed ? f : null; }
function failedAt(c, z, col, row) { var f = c.fit && c.fit[spotKey(z, col, row)]; return !!(f && f.failed); }
// Words written for this card at this size: for this spot first, then for its other spots (a row
// lower on a round face is a little wider or narrower; they're measured here like any form).
function fitsFor(c, z, col, row) {
  var here = fitted(c, z, col, row), out = here ? [here] : [], seen = {}, pre = z + ':';
  if (here) seen[here.title + '\u0002' + here.body] = true;
  Object.keys(c.fit || {}).sort().forEach(function (k) {
    var w = c.fit[k];
    if (k.indexOf(pre) !== 0 || !w || w.failed || seen[w.title + '\u0002' + w.body]) return;
    seen[w.title + '\u0002' + w.body] = true;
    out.push(w);
  });
  return out;
}
// The forms at this spot: the card's own, and the words written for it at this size.
function formsAt(c, z, col, row) {
  return forms(c, z).concat(fitsFor(c, z, col, row).map(function (w) {
    return { d: Object.assign({}, c, { title: w.title || c.title, body: w.body, items: '' }), info: 1, fitted: true };
  }));
}
// How many characters show whole at this spot, for a card like c (its picture in the margin
// included): its title, and its words under it.
var roomMemo = {};
function room(c, z, col, row, platform) {
  platform = platform || 'gabbro';
  var probe = Object.assign({}, c, { kind: KIND.TEXT, items: '', line: '', glance: null, title: 'x', body: 'x' });
  var k = [platform, z, col, row, viz.margin(probe, z), viz.right(probe, z)].join(':');
  if (roomMemo[k]) return roomMemo[k];
  function longest(field, partName) {
    var lo = 0, hi = SAMPLE.length;
    while (lo < hi) {
      var n = Math.ceil((lo + hi) / 2), o = {};
      o[field] = SAMPLE.slice(0, n).trim();
      var q = measure.card(Object.assign({}, probe, o), z, col, row, platform).parts.filter(function (x) { return x.name === partName; })[0];
      if (q && q.fate === 'fit' && !q.cramped) lo = n; else hi = n - 1;
    }
    return lo;
  }
  return (roomMemo[k] = { title: longest('title', 'title'), body: longest('body', 'body') });
}
// What a room the AI writes for is worth to the card: all of it when its words would fit anyway,
// less the more of it has to go.
function fitGuess(c, z, col, row, platform) {
  var r = room(c, z, col, row, platform), need = String(c.title || '').length + String(c.body || '').length;
  return 0.95 * (0.66 + 0.34 * Math.min(1, (r.title + r.body) / Math.max(1, need)));
}
// A placed card whose words don't fit where it is, and which the AI could write again for it:
// the spot and its room; else null.
function fitNeed(c, platform) {
  if (!c.fittable || FIT_SIZES.indexOf(c.size) < 0 || fitted(c, c.size, c.col, c.row) || failedAt(c, c.size, c.col, c.row)) return null;
  var real = bestReal(c, c.size, c.col || 0, c.row || 0, platform);
  if (real.s >= FIT_OK) return null;
  return { z: c.size, col: c.col || 0, row: c.row || 0, key: spotKey(c.size, c.col, c.row), room: room(c, c.size, c.col || 0, c.row || 0, platform) };
}
// The form that reads best at size z at this spot, and how much of the card reads there (0..1).
function bestAt(c, z, col, row, platform) {
  var k = key(c, z, col, row, platform || 'gabbro');
  if (memo[k]) return memo[k];
  if (memoN > 4000) { memo = {}; memoN = 0; }
  memoN++;
  // Remembered by the words alone: which form, and how well it reads (never the card itself,
  // which another card with the same words would get back).
  var best = bestReal(c, z, col, row, platform);
  // Words the AI will write for this room (fitNeed): counted on, shown as the best it has till then.
  if (c.fittable && FIT_SIZES.indexOf(z) >= 0 && !fitted(c, z, col, row) && !failedAt(c, z, col, row) && best.s < FIT_OK) {
    var g = fitGuess(c, z, col, row, platform);
    if (g > best.s) best = { i: best.i, s: g, guess: true };
  }
  // How many of its characters read here: all when it reads whole, as many as the room holds
  // when its words are still to be written for it, else the share that shows.
  var need = Math.max(1, String(c.title || '').length + String(c.body || c.items || '').length);
  if (best.guess) { var r = room(c, z, col, row, platform); best.n = Math.min(need, r.title + r.body); }
  else best.n = best.s >= FIT_OK ? need : best.s * need;
  best.whole = !best.guess && best.s >= FIT_OK;
  return (memo[k] = best);
}
function bestReal(c, z, col, row, platform) {
  var best = { i: -1, s: 0 };
  formsAt(c, z, col, row).forEach(function (f, i) {
    if (f.info <= best.s) return;
    var m = measure.card(f.d, z, col, row, platform), s = f.info * m.shown;
    // A one-cell value (or one standing under its picture) is only worth its cell when both halves read at a glance: "now" under a
    // label gliding by, or a time cut short, says nothing.
    if (z === SIZE.T || z === SIZE.Q || f.d.vizGlance) m.parts.forEach(function (p) {
      if (p.fate !== 'fit' && p.fate !== 'empty') s *= p.name === 'label' ? 0.55 : 0.4;
    });
    if (s > best.s + 1e-9) best = { i: i, s: s };
  });
  return best;
}
// Words from live data ("No meetings left · Clear until 5pm") take one row only where the row says all of
// it, or the card has a line written for a row; cut short, they take two.
function oneRowOk(c, col, row, platform) {
  if (!relevance.wordsOnly(c, KIND) || relevance.written(c) || c.line || c.fixed || c.pin || c.shapes && c.shapes[SIZE.S] > 0 || c.pinSize === SIZE.S) return true;
  return measure.card(c, SIZE.S, col, row, platform).shown >= FIT_OK;
}
// Two cards side by side take the room of the same two one above the other, and say less: an icon and a
// value each, where a row holds the hours ahead or a sentence. So a card is as wide as the screen, unless
// you rate or pin a half-width shape above its wide ones, or it is only a value and its label (one cell).
var WIDE = [SIZE.S, SIZE.M, SIZE.L];
function halfOk(c, z) {
  if (c.fixed || c.pinSize === z) return true;
  var sh = c.shapes || {}, mine = sh[z] || 0;
  if (mine > 0 && WIDE.every(function (w) { return mine > (sh[w] || 0); })) return true;
  if (z !== SIZE.T || c.items || c.line || c.fittable || (c.kind && c.kind !== KIND.TEXT)) return false;
  var g = glance(c), b = String(c.body || '');
  return !!g && (!b || b === String(g.value));
}
function shownAt(c, z, col, row, platform) { return bestAt(c, z, col, row, platform).s; }
function spots(z) {
  var u = UNITS[z], out = [];
  for (var row = 0; row + u[1] <= ROWS; row++) for (var col = 0; col + u[0] <= COLS; col++) out.push([col, row]);
  return out;
}
// The best it reads at size z, wherever it goes.
function fit(c, z, platform) {
  if (!UNITS[z]) return 0;
  return spots(z).reduce(function (m, s) { return Math.max(m, shownAt(c, z, s[0], s[1], platform)); }, 0);
}

// ---- packing ----------------------------------------------------------------------------------
// Rules, in order; each one only decides between screens the ones above it call equal:
//   1. the more useful card is on the screen: a card is never left off for a less useful one
//      that took its room (every card outranks all the cards below it put together); the two
//      most useful say what they have to say (SAYS), the rest may be their headline alone;
//   2. no empty cell while any card could use it (a card grows into it, or a smaller one fits);
//      only room nothing can use is left, at the top, where the clock grows into it. A gap is
//      worse than leaving off any card but the three that matter most;
//   3. each card says as much as it can where it is, in the shape you rate highest (settings);
//      a shape you pinned is its shape; the most useful card gets the spare room, others don't;
//   4. the more useful cards read first, and a card stays where it was when nothing else changes.
// One of each group (its category) at most; one card that's only around for a while (life.js:
// an email, an idea) is treated as third in line, so there's room for something new.
var READABLE = 0.62;   // below this a card mostly can't be read where it is: a one-row body gliding by
var SAYS = 0.68;       // its words, not only its headline (0.66)
var MAX_CARDS = 8;
var UNIT = 2000, EMPTY_CELL = 200, EMPTY_TOP = 150;   // rule 1 > rule 2 > the rest
var QUALITY = 10, SHAPE = 1.5, PINNED = 150, GROW_TOP = 1, OVERSIZE = 2, INVERT = 4, STAY = 3;   // reading order: per point of usefulness between the two
// Rows on a round face differ in width: among the spots of one size, a card gets these for each
// character of it that reads there, and for reading whole as it is (no words still to come). So
// the short card takes the narrow row, and the long one the wide row. Two cards of the same size
// only trade places against these, by SWAP per point of usefulness between them (not the first).
var CHAR = 0.25, WHOLE = 2, SWAP = 1;
// A whole screen of one thing (not the driving view, a mode) is worth this many cards of its
// usefulness: it must beat what the screen would hold instead.
var FULL_WORTH = 2;
function worth(c, platform) { return Math.max(0.5, c.prio + 1) * (0.3 + 0.7 * shownAt(c, c.size, c.col || 0, c.row || 0, platform)); }

// A half-width card with nothing to go beside it (its shape is pinned, or only its value reads) leaves
// a hole there. It takes the full width, or a neighbour above or below the hole grows into it: even a
// pinned shape gives way to that, but never to a shape rated -10.
var WIDER = {}, TALLER = {};
WIDER[SIZE.T] = SIZE.S; WIDER[SIZE.Q] = SIZE.M; WIDER[SIZE.V3] = SIZE.L; WIDER[SIZE.V4] = SIZE.L;
TALLER[SIZE.T] = SIZE.Q; TALLER[SIZE.Q] = SIZE.V3; TALLER[SIZE.V3] = SIZE.V4;
function closeHoles(placed) {
  function taken(col, row) {
    return row < 0 || row >= ROWS || placed.some(function (c) {
      var u = UNITS[c.size];
      return u && col >= c.col && col < c.col + u[0] && row >= c.row && row < c.row + u[1];
    });
  }
  function may(c, z) { return z != null && !c.fixed && !(c.shapes && c.shapes[z] <= -10); }
  for (var pass = 0; pass < ROWS; pass++) {
    var moved = false;
    placed.forEach(function (c) {
      var u = UNITS[c.size];
      if (!u || u[0] !== 1) return;
      var other = 1 - c.col, open = true;
      for (var y = c.row; y < c.row + u[1]; y++) if (taken(other, y)) open = false;
      if (open && may(c, WIDER[c.size])) {
        c.size = WIDER[c.size]; c.col = 0;
        c.row += u[1] - UNITS[c.size][1];   // four rows have no full-width shape: the row left on top is the clock's
        moved = true;
      } else if (!open && may(c, TALLER[c.size])) {
        // Only into a hole: a cell whose row is in use beside it (an empty row on top is the clock's).
        var below = c.row + u[1], above = c.row - 1;
        if (!taken(c.col, below) && taken(other, below)) { c.size = TALLER[c.size]; moved = true; }
        else if (above >= 0 && !taken(c.col, above) && taken(other, above)) { c.size = TALLER[c.size]; c.row = above; moved = true; }
      }
    });
    if (!moved) return;
  }
}

// cards: { id, prio, kind, title, body, items, glance?, line?, size?, minSize?, fixed?, pinSize?, shapes?, temp?, group? };
// opts: { prev: {id: {col,row,size}}, platform: 'gabbro'|'emery' }.
// Returns the placed cards (size, col, row set) in reading order; cards that don't fit are left off.
function pack(cards, opts) {
  opts = opts || {};
  var platform = opts.platform || 'gabbro';
  var list = cards.slice().sort(function (a, b) { return b.prio - a.prio; });
  var full = list.filter(function (c) { return c.size === SIZE.FULL; })[0];
  if (full) {
    var rest = list.filter(function (c) { return c !== full && c.size !== SIZE.FULL; });
    var mode = full.kind === KIND.NAV || full.kind === KIND.MAP || full.fixed || full.want === SIZE.FULL;
    var alt = mode || !rest.length ? [] : pack(rest.map(function (c) { return Object.assign({}, c); }), opts);
    var instead = alt.reduce(function (s, c) { return s + worth(c, platform); }, 0);
    if (mode || Math.max(0.5, full.prio + 1) * FULL_WORTH >= instead) { full.col = 0; full.row = 0; return [full]; }
    // Not worth the whole screen: it takes its turn with the others.
    list = rest.concat([Object.assign(full, { size: full.fallback || SIZE.L })]).sort(function (a, b) { return b.prio - a.prio; });
  }
  var prev = opts.prev || {};

  // Every size and spot where each card reads, with what it adds there beyond being on (rules 3, 4).
  function options(c, lead) {
    var all = [];
    sizesFor(c).forEach(function (z) {
      spots(z).forEach(function (s) { if (z !== SIZE.S || oneRowOk(c, s[0], s[1], platform)) all.push({ z: z, u: UNITS[z], col: s[0], row: s[1], s: shownAt(c, z, s[0], s[1], platform) }); });
    });
    var top = all.reduce(function (m, o) { return Math.max(m, o.s); }, 0);
    if (top <= 0) return [];
    // The smallest size at which it says as much as it ever will.
    var need = all.filter(function (o) { return o.s >= top - 0.03; }).reduce(function (m, o) { return Math.min(m, cells(o.z)); }, 8);
    // A card that never reads well: its best spots only. One of the two that matter most: where it says what it has to say.
    var floor = c.fixed || c.pinSize != null ? -1 : Math.min(lead ? SAYS : READABLE, top - 0.03);
    var sh = c.shapes || {};
    // Its characters that read at each spot, against its best spot of that size (rule 3: the
    // size it takes is decided as before; this only picks the row).
    var roomy = {};
    all.forEach(function (o) {
      var b = bestAt(c, o.z, o.col, o.row, platform);
      o.r = CHAR * (b.n || 0) + (b.whole ? WHOLE : 0);
      roomy[o.z] = Math.max(roomy[o.z] == null ? -Infinity : roomy[o.z], o.r);
    });
    var ok = all.filter(function (o) { return o.s >= floor && !(sh[o.z] <= -10); });
    // Across the screen, unless half of it is the shape you like best for this card, or loses nothing.
    var wide = ok.filter(function (o) { return o.u[0] === COLS || halfOk(c, o.z); });
    if (wide.length) ok = wide;
    // A shape you pinned is its shape, wherever it fits.
    if (c.pinSize != null && ok.some(function (o) { return o.z === c.pinSize; })) ok = ok.filter(function (o) { return o.z === c.pinSize; });
    return ok.map(function (o) {
      o.extra = cells(o.z) - need;
      o.v0 = QUALITY * o.s + SHAPE * (sh[o.z] || 0) + (c.pinSize != null && o.z === c.pinSize ? PINNED : 0) + o.r - roomy[o.z];
      var p = prev[c.id];
      if (p && p.col === o.col && p.row === o.row && p.size === o.z) o.v0 += STAY;
      return o;
    });
  }
  var opt0 = list.map(options);
  list = list.filter(function (c, i) { return opt0[i].length; });
  // Something new on the screen: the best card that's only around for a while is third in line.
  var t = -1;
  for (var q = 0; q < list.length; q++) if (list[q].temp) { t = q; break; }
  if (t > 2) list.splice(2, 0, list.splice(t, 1)[0]);
  // A card you pinned (a shape at +10, settings) is on the screen before anything else.
  list = list.filter(function (c) { return c.pinSize != null; }).concat(list.filter(function (c) { return c.pinSize == null; }));
  list = list.slice(0, MAX_CARDS);
  var n = list.length;
  var opt = list.map(function (c, i) {
    var on = UNIT * Math.pow(2, n - 1 - i);   // rule 1
    return options(c, i < 2).map(function (o) {
      o.v = on + o.v0 + (o.extra > 0 ? (i === 0 || c.hero ? GROW_TOP : -OVERSIZE) * o.extra : 0);
      return o;
    }).sort(function (a, b) { return b.v - a.v; });
  });
  var gap = n > 3 ? UNIT * Math.pow(2, n - 3) + EMPTY_CELL : EMPTY_CELL;
  // Upper bounds for pruning: the most each card could still add.
  var most = opt.map(function (os) { return os.length ? Math.max(0, os[0].v) : 0; });

  var grid = [];
  for (var i = 0; i < ROWS * COLS; i++) grid.push(-1);   // -1 open, -2 left empty, else card index
  var used = list.map(function () { return null; });
  var best = { s: -Infinity, at: null };

  function free(col, row, u) {
    for (var y = row; y < row + u[1]; y++) for (var x = col; x < col + u[0]; x++) if (grid[y * COLS + x] !== -1) return false;
    return true;
  }
  function mark(col, row, u, v) { for (var y = row; y < row + u[1]; y++) for (var x = col; x < col + u[0]; x++) grid[y * COLS + x] = v; }
  // At most one card of a group on the screen (card.group: its category, compose.js).
  var taken = {};
  function shut(k) { var g = list[k].group; return !!g && !!taken[g]; }
  function left() { var s = 0; for (var k = 0; k < list.length; k++) if (!used[k]) s += most[k]; return s; }

  function finish(score) {
    var s = score, top = 0;
    for (var r = 0; r < ROWS; r++) {
      var e = 0;
      for (var c = 0; c < COLS; c++) if (grid[r * COLS + c] === -2) e++;
      if (e === COLS && top === r) { top++; s -= EMPTY_TOP * COLS; continue; }   // the clock's
      s -= e * gap;   // rule 2
    }
    // Rule 4: the more useful card reads first.
    for (var i = 0; i < used.length; i++) for (var j = 0; j < used.length; j++) {
      var a = used[i], b = used[j];
      if (a && b && list[i].prio > list[j].prio && (b.row < a.row || b.row === a.row && b.col < a.col))
        s -= a.z === b.z && i > 0 ? SWAP * (list[i].prio - list[j].prio) : INVERT * (list[i].prio - list[j].prio + 0.5);
    }
    if (s > best.s) best = { s: s, at: used.map(function (x) { return x && { col: x.col, row: x.row, z: x.z }; }) };
  }

  function step(cell, score) {
    while (cell < ROWS * COLS && grid[cell] !== -1) cell++;
    if (cell >= ROWS * COLS) { finish(score); return; }
    if (score + left() <= best.s) return;   // nothing left could beat the best so far
    var col = cell % COLS, row = (cell - col) / COLS;
    for (var k = 0; k < list.length; k++) {
      if (used[k] || shut(k)) continue;
      var os = opt[k], g = list[k].group;
      for (var j = 0; j < os.length; j++) {
        var o = os[j];
        if (o.col !== col || o.row !== row || !free(col, row, o.u)) continue;
        mark(col, row, o.u, k);
        used[k] = o;
        if (g) taken[g] = true;
        step(cell + 1, score + o.v);
        if (g) taken[g] = false;
        used[k] = null;
        mark(col, row, o.u, -1);
      }
    }
    grid[cell] = -2;   // or leave this cell empty
    step(cell + 1, score);
    grid[cell] = -1;
  }
  step(0, 0);

  var placed = [];
  (best.at || []).forEach(function (a, k) {
    if (!a) return;
    var c = list[k];
    c.size = a.z; c.col = a.col; c.row = a.row;
    placed.push(c);
  });
  closeHoles(placed);
  // Reading order (top to bottom), which is also the rail icon order.
  placed.sort(function (a, b) { return a.row - b.row || a.col - b.col; });
  return placed;
}

// One card per thing: of two cards showing the same value ("10:50pm" on a bedtime card and on
// the composer's own card about it) or the same words, the more useful stays.
// One card per thing: the same words twice, or two cards about one thing (the same name, or the
// same subject under another heading: "event:zoe-pickup" tomorrow and "trip:zoe-pickup" now,
// "alert:trust-transfer" and "message:trust-transfer"). Of two about one thing, the sooner one
// shows when both have a time a while apart (today's pickup, not tomorrow's), else the more useful.
function subjectKeys(c) {
  var out = [], n = String(c.name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (n.length >= 5 && !/^the (calendar|trip to )/.test(n)) out.push('n:' + n);
  var a = String(c.about || '').split(':').slice(1).join(':').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (a.length >= 5) out.push('s:' + a);
  return out;
}
function sooner(a, b) { return a.when && b.when && a.when + 3600000 < b.when; }
function distinct(cards) {
  var seen = {}, kept = [];
  cards.slice().sort(function (a, b) { return b.prio - a.prio; }).forEach(function (c) {
    var g = c.glance && String(c.glance.value || '').toLowerCase();
    var b = String(c.body || '').toLowerCase();
    var keys = [g && g.length >= 3 ? 'v:' + g : null, b.length > 12 ? 'b:' + b : null].filter(Boolean);
    if (keys.some(function (k) { return seen[k]; })) return;
    var subj = subjectKeys(c), other = null;
    subj.forEach(function (k) { if (seen[k] && !other) other = seen[k]; });
    if (other && other !== true) {
      if (!sooner(c, other)) return;
      kept[kept.indexOf(other)] = c;   // the sooner one takes its place
    } else kept.push(c);
    keys.concat(subj).forEach(function (k) { seen[k] = c; });
  });
  return kept;
}

// Where each card was, for the next pack's "stay put".
function positions(cards) {
  var out = {};
  (cards || []).forEach(function (c) { out[c.id] = { col: c.col, row: c.row, size: c.size }; });
  return out;
}

// A placed card in the form that reads best where it is, ready to send.
function shortForm(c, platform) {
  if (c.size === SIZE.FULL || !UNITS[c.size]) return c;
  var b = bestAt(c, c.size, c.col || 0, c.row || 0, typeof platform === 'string' ? platform : 'gabbro');
  var f = formsAt(c, c.size, c.col || 0, c.row || 0), d = (f[b.i] || f[0] || { d: c }).d;
  return d === c ? c : Object.assign({}, d, { size: c.size, col: c.col, row: c.row });
}

module.exports = { fitNeed: fitNeed, room: room, spotKey: spotKey, FIT_OK: FIT_OK, pack: pack, distinct: distinct, positions: positions, fit: fit, shownAt: shownAt, dress: dress, forms: forms, splitParts: splitParts, sizesFor: sizesFor,
                   shortForm: shortForm, glance: glance, UNITS: UNITS, ORDER: ORDER, READABLE: READABLE };

// ---- budgets: how many characters each form holds -------------------------------------------------
// Measured, not guessed: ordinary words are put into each form at each spot it can take, and the
// most that shows in full at a typical spot (the median) is the budget the composer writes to.
var SAMPLE = 'Leave at ten for the dentist with Zoe and bring the new patient form plus her insurance card ' +
             'then pick up the REI package before eight because it needs a signature at the front door today';
var budgetMemo = {};
var DIGITS = '10:45pm 38°F 12,400 3h 20m 7.2mi 45% 9:05';
function most(make, z, partName, platform, sample) {
  sample = sample || SAMPLE;
  var all = spots(z).map(function (s) {
    var lo = 0, hi = sample.length;
    while (lo < hi) {
      var n = Math.ceil((lo + hi) / 2), t = sample.slice(0, n);
      var p = measure.card(make(t), z, s[0], s[1], platform).parts.filter(function (x) { return x.name === partName; })[0];
      if (p && p.fate === 'fit' && !p.cramped) lo = n; else hi = n - 1;
    }
    return lo;
  }).sort(function (a, b) { return a - b; });
  return all[Math.floor(all.length / 2)];
}
function budgets(platform) {
  platform = platform === 'emery' ? 'emery' : 'gabbro';
  if (budgetMemo[platform]) return budgetMemo[platform];
  var T = KIND.TEXT;
  var b = {
    title: most(function (t) { return { kind: T, title: t, body: 'x' }; }, SIZE.S, 'title', platform),
    line: most(function (t) { return { kind: T, title: 'x', body: t }; }, SIZE.S, 'body', platform),
    head: most(function (t) { return { kind: T, title: t, body: 'x' }; }, SIZE.M, 'title', platform),
    value: most(function (t) { return { kind: T, title: 'x', body: t }; }, SIZE.Q, 'value', platform, DIGITS),
    label: most(function (t) { return { kind: T, title: t, body: '1' }; }, SIZE.Q, 'label', platform),
    tiny: most(function (t) { return { kind: T, title: '', body: t }; }, SIZE.T, 'line', platform),
    M: most(function (t) { return { kind: T, title: 'x', body: t }; }, SIZE.M, 'body', platform),
    L: most(function (t) { return { kind: T, title: 'x', body: t }; }, SIZE.L, 'body', platform)
  };
  return (budgetMemo[platform] = b);
}
module.exports.budgets = budgets;
