// The packer: cards onto the watch's 2×4 grid. Pure; runs in Node tests.
//
// It tries every arrangement (the grid is small) and keeps the best by one score:
//   - each card is worth its usefulness (prio) times how much of what it has to say fits at that
//     size; a card left off is worth nothing;
//   - an empty cell costs, an empty row costs more: no blank space while a card could use it;
//   - a card bigger than it needs costs a little, so cards only grow into space nobody else wants;
//   - the more useful cards read first, and a card stays where it was when nothing better comes up,
//     so the screen doesn't reshuffle every minute;
//   - a size asked for (the composer's choice) is worth keeping;
//   - a size where the card can't say what it's for ("Zoe d…" in a one-cell card) is never tried:
//     a cell left empty, or a neighbour grown into it, beats a card nobody can read.
// A screen-filling card (driving, a full map) takes the whole screen.
var P = require('./protocol');
var SIZE = P.SIZE, KIND = P.KIND;

var UNITS = {};
UNITS[SIZE.T] = [1, 1]; UNITS[SIZE.Q] = [1, 2]; UNITS[SIZE.S] = [2, 1]; UNITS[SIZE.M] = [2, 2];
UNITS[SIZE.L] = [2, 3]; UNITS[SIZE.V3] = [1, 3]; UNITS[SIZE.V4] = [1, 4];
var COLS = 2, ROWS = 4;

// What each size really shows, as ui.c draws it on the round face (Gabbro: a grid cell is about
// 95 x 46 px, a half-width column some 10 characters of Gothic 18 wide):
//   S   a title line and one line of body (about 22 characters, scrolling past that)
//   M   a title, then about 3 lines of 21 characters; L about 6
//   T   one short line: a value, 8 characters or so, and nothing else
//   Q   an icon, one big value (about 7 characters: "4°", "8:40", "12k") and a two-line label
//   V3  a title (10 characters show, the rest scrolls), then about 4 lines of 10 characters; V4 6
// So a half-width card is for a value with a label, or a few short words: not a sentence.
var WIDE = 21, NARROW_W = 10;
var LINES = {};
LINES[SIZE.M] = 3; LINES[SIZE.L] = 6; LINES[SIZE.V3] = 4; LINES[SIZE.V4] = 6;

// How many rows of a list, and how many numbers of a metrics card, each size shows.
var LIST_ROOM = {};
LIST_ROOM[SIZE.T] = 0.3; LIST_ROOM[SIZE.Q] = 1; LIST_ROOM[SIZE.S] = 1; LIST_ROOM[SIZE.M] = 2; LIST_ROOM[SIZE.L] = 4; LIST_ROOM[SIZE.V3] = 2; LIST_ROOM[SIZE.V4] = 4;
var METRIC_ROOM = {};
METRIC_ROOM[SIZE.T] = 0.6; METRIC_ROOM[SIZE.Q] = 1; METRIC_ROOM[SIZE.S] = 2; METRIC_ROOM[SIZE.M] = 4; METRIC_ROOM[SIZE.L] = 6; METRIC_ROOM[SIZE.V3] = 2; METRIC_ROOM[SIZE.V4] = 3;

// Lines a text takes at this many characters a line, wrapping at words.
function wrap(t, width) {
  var words = String(t || '').split(/\s+/).filter(Boolean), lines = 0, at = width + 1;
  words.forEach(function (w) {
    var n = Math.min(w.length, width);
    if (at + 1 + n > width) { lines++; at = n; } else at += 1 + n;
    if (w.length > width) lines += Math.ceil(w.length / width) - 1;
  });
  return lines;
}

// A card's short form for a half-width card: one value and a label ("4°" / "Cloudy"). Cards can
// carry one (c.glance); a card whose body is already that short has one.
function glance(c) {
  if (c.glance && c.glance.value) return c.glance;
  var b = String(c.body || '');
  return b && b.length <= 7 ? { value: b, label: c.title || '' } : null;
}

// The sizes worth trying for a card, from the one it asks for: smaller ones it can live with,
// and bigger ones it could use.
var NEAR = {};
NEAR[SIZE.T] = [SIZE.Q, SIZE.S];
NEAR[SIZE.Q] = [SIZE.T, SIZE.S, SIZE.M, SIZE.V3];
NEAR[SIZE.S] = [SIZE.T, SIZE.Q, SIZE.M];
NEAR[SIZE.M] = [SIZE.S, SIZE.L, SIZE.Q, SIZE.V3];
NEAR[SIZE.L] = [SIZE.M, SIZE.S];
NEAR[SIZE.V3] = [SIZE.Q, SIZE.T, SIZE.V4, SIZE.L];
NEAR[SIZE.V4] = [SIZE.V3, SIZE.Q];
var ORDER = [SIZE.T, SIZE.Q, SIZE.S, SIZE.V3, SIZE.M, SIZE.V4, SIZE.L];   // by area, small first

function cells(size) { var u = UNITS[size]; return u ? u[0] * u[1] : 8; }

function sizesFor(c) {
  var want = UNITS[c.size] ? c.size : SIZE.M;
  var list = [want].concat(NEAR[want] || []);
  // The composer's size, when it suits what the card says (a sentence in a half-width card doesn't).
  if (c.asked != null && UNITS[c.asked] && fit(c, c.asked) >= 0.7) list.unshift(c.asked);
  if (c.kind === KIND.MAP) list = list.filter(function (z) { return z === SIZE.M || z === SIZE.L || z === SIZE.S && want === SIZE.S; });
  if (c.kind === KIND.METRICS || c.kind === KIND.HOURLY) list = list.filter(function (z) { return z !== SIZE.V3 && z !== SIZE.V4; });
  if (c.minSize != null && UNITS[c.minSize]) list = list.filter(function (z) { return cells(z) >= cells(c.minSize); });
  if (c.fixed) list = [want];
  var seen = {};
  return list.filter(function (z) { if (seen[z]) return false; seen[z] = true; return true; });
}

// 0..1: how much of the card shows at this size.
function fit(c, z) {
  if (c.kind === KIND.MAP) return z === SIZE.L ? 1 : z === SIZE.M ? 0.85 : 0.4;
  var lines = String(c.items || '').split('\n').filter(Boolean).length;
  if (c.kind === KIND.METRICS) return Math.min(1, (METRIC_ROOM[z] || 2) / Math.max(1, lines));
  if (c.kind === KIND.LIST) return Math.min(1, (LIST_ROOM[z] || 1) / Math.max(1, lines)) * (ONE_COL.indexOf(z) >= 0 ? 0.85 : 1);
  var g = glance(c);
  // In one row the hours lose their times (and on the round face only two or three fit), so an S
  // hourly card says less than its own short form at Q: the sky and the temperature, labelled.
  if (c.kind === KIND.HOURLY) return z === SIZE.L || z === SIZE.M ? 1 : g && z === SIZE.Q ? 0.75 : z === SIZE.S ? 0.6 : 0.2;
  if (c.kind === KIND.RICH && c.photo) return z === SIZE.L || z === SIZE.M ? 1 : z === SIZE.S ? 0.7 : 0.3;
  var title = String(c.title || ''), body = String(c.body || '');
  if (z === SIZE.T) {
    if (g && g.value.length <= 8) return 0.7;   // the value alone: its label is lost
    var shown = body || title;
    return !(body && title) && shown.length <= 9 ? 0.9 : 0.05;
  }
  if (z === SIZE.Q) {
    if (!g || g.value.length > 7) return 0.05;   // a sentence cut to its first few letters
    return wrap(g.label, 13) <= 2 ? 1 : 0.85;
  }
  if (z === SIZE.S) {
    if (!body) return title.length <= 22 ? 1 : 22 / title.length;
    return (body.length <= 22 ? 1 : Math.max(0.3, 22 / body.length)) * (title.length <= 28 ? 1 : 0.9);
  }
  var narrow = z === SIZE.V3 || z === SIZE.V4, cap = LINES[z] || 3;
  var need = wrap(body, narrow ? NARROW_W : WIDE);
  if (!need) return title.length <= (narrow ? NARROW_W + 1 : 22) ? 1 : 0.8;
  var f = Math.min(1, cap / need);
  if (narrow) {
    f *= 0.9;
    if (title.length > NARROW_W + 1) f *= 0.75;   // the title scrolls in a column
    if (body.split(/\s+/).some(function (w) { return w.length > NARROW_W; })) f *= 0.8;
  } else if (title.length > 22) f *= 0.9;
  return f;
}

// The smallest size at which the card says all it has to say (or as much as it ever will).
function enough(c, list) {
  var best = null, bestFit = -1;
  list.slice().sort(function (a, b) { return cells(a) - cells(b); }).forEach(function (z) {
    var f = fit(c, z);
    if (f > bestFit + 0.02) { bestFit = f; best = z; }
  });
  return best;
}

// The sizes at which the card shows at least half of what it has to say; if none, its best one.
var READABLE = 0.5;
function readable(c, list) {
  if (c.fixed) return list;
  var ok = list.filter(function (z) { return fit(c, z) >= READABLE; });
  return ok.length ? ok : [enough(c, list)];
}

var EMPTY_CELL = 1.2, EMPTY_ROW = 2.5, OVERSIZE = 0.15, INVERT = 0.35, STAY = 0.4, ASKED = 0.25, OWN = 0.1;
var ONE_COL = [SIZE.T, SIZE.Q, SIZE.V3, SIZE.V4];

// cards: { id, size, prio, kind, body, items, minSize?, fixed?, asked? }; opts.prev: { id: {col,row,size} }.
// Returns the placed cards (size, col, row set) in reading order; cards that don't fit are left off.
function pack(cards, opts) {
  opts = opts || {};
  var list = cards.slice().sort(function (a, b) { return b.prio - a.prio; });
  var full = list.filter(function (c) { return c.size === SIZE.FULL; })[0];
  if (full) { full.col = 0; full.row = 0; return [full]; }
  list = list.slice(0, 6);   // six cards is a crowded watch already; past that it's only search time
  var prev = opts.prev || {};
  var opt = list.map(function (c) {
    var sz = readable(c, sizesFor(c)), need = enough(c, sz), w = Math.max(0.5, c.prio + 1);
    return sz.map(function (z) {
      var v = w * (0.35 + 0.65 * fit(c, z));
      if (c.asked != null && z === c.asked && fit(c, z) >= 0.7) v += ASKED * w;   // the composer's call: room on purpose
      else if (cells(z) > cells(need)) v -= OVERSIZE * w * (cells(z) - cells(need)) / 2;
      if (z === c.size) v += OWN * w;   // the size its maker thought best, all else equal
      return { z: z, u: UNITS[z], v: v };
    });
  });

  var grid = [];
  for (var i = 0; i < ROWS * COLS; i++) grid.push(-1);   // -1 open, -2 left empty, else card index
  var used = list.map(function () { return null; });
  var best = { s: -Infinity, at: null };

  function free(col, row, u) {
    if (col + u[0] > COLS || row + u[1] > ROWS) return false;
    for (var y = row; y < row + u[1]; y++) for (var x = col; x < col + u[0]; x++) if (grid[y * COLS + x] !== -1) return false;
    return true;
  }
  function mark(col, row, u, v) { for (var y = row; y < row + u[1]; y++) for (var x = col; x < col + u[0]; x++) grid[y * COLS + x] = v; }

  function finish(score) {
    var s = score, emptyRows = 0;
    for (var r = 0; r < ROWS; r++) {
      var e = 0;
      for (var c = 0; c < COLS; c++) if (grid[r * COLS + c] === -2) e++;
      s -= e * EMPTY_CELL;
      if (e === COLS) emptyRows++;
    }
    s -= emptyRows * EMPTY_ROW;
    // The more useful card reads first: each less useful card above a more useful one costs.
    for (var i = 0; i < used.length; i++) for (var j = 0; j < used.length; j++) {
      var a = used[i], b = used[j];
      if (!a || !b || list[i].prio >= list[j].prio) continue;
      if (a.row < b.row || a.row === b.row && a.col < b.col) s -= INVERT * (list[j].prio - list[i].prio + 0.5);
    }
    // Blank rows at the very bottom read as a calm screen; blank rows between cards read as a gap.
    if (s > best.s) best = { s: s, at: used.map(function (x) { return x && { col: x.col, row: x.row, z: x.z }; }) };
  }

  function step(cell, score) {
    while (cell < ROWS * COLS && grid[cell] !== -1) cell++;
    if (cell >= ROWS * COLS) { finish(score); return; }
    var col = cell % COLS, row = (cell - col) / COLS;
    for (var k = 0; k < list.length; k++) {
      if (used[k]) continue;
      var c = list[k];
      for (var j = 0; j < opt[k].length; j++) {
        var o = opt[k][j];
        if (!free(col, row, o.u)) continue;
        var v = o.v;
        var p = prev[c.id];
        if (p && p.col === col && p.row === row && p.size === o.z) v += STAY * Math.max(1, c.prio / 3);
        mark(col, row, o.u, k);
        used[k] = { col: col, row: row, z: o.z };
        step(cell + 1, score + v);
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
  // Reading order (top to bottom), which is also the rail icon order.
  placed.sort(function (a, b) { return a.row - b.row || a.col - b.col; });
  return placed;
}

// Where each card was, for the next pack's "stay put".
function positions(cards) {
  var out = {};
  (cards || []).forEach(function (c) { out[c.id] = { col: c.col, row: c.row, size: c.size }; });
  return out;
}

// A card going into a half-width cell shows its short form there: the value in the body, the
// label as its title (Q draws the body big and the title under it; T draws the body alone).
function shortForm(c) {
  // An hour-by-hour forecast in one row would be two or three discs without their times: there
  // it says the temperature and sky in its title and what's coming in its line ("Snow from 3pm").
  if (c.kind === KIND.HOURLY && c.size === SIZE.S) return Object.assign({}, c, { kind: KIND.TEXT, items: '' });
  if (c.size !== SIZE.Q && c.size !== SIZE.T) return c;
  var g = c.glance && c.glance.value ? c.glance : null;
  if (!g || c.kind === KIND.METRICS || c.kind === KIND.LIST) return c;
  return Object.assign({}, c, { kind: KIND.TEXT, body: g.value, title: g.label || c.title, items: '' });
}

module.exports = { pack: pack, positions: positions, fit: fit, sizesFor: sizesFor, shortForm: shortForm, glance: glance, wrap: wrap, UNITS: UNITS, ORDER: ORDER };
