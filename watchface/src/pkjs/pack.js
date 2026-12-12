// The packer: cards onto the watch's 2×4 grid. Pure; runs in Node tests.
//
// It tries every arrangement (the grid is small) and keeps the best by one score:
//   - each card is worth its usefulness (prio) times how much of what it has to say fits at that
//     size; a card left off is worth nothing;
//   - an empty cell costs, an empty row costs more: no blank space while a card could use it;
//   - a card bigger than it needs costs a little, so cards only grow into space nobody else wants;
//   - the more useful cards read first, and a card stays where it was when nothing better comes up,
//     so the screen doesn't reshuffle every minute;
//   - a size asked for (the composer's choice) is worth keeping.
// A screen-filling card (driving, a full map) takes the whole screen.
var P = require('./protocol');
var SIZE = P.SIZE, KIND = P.KIND;

var UNITS = {};
UNITS[SIZE.T] = [1, 1]; UNITS[SIZE.Q] = [1, 2]; UNITS[SIZE.S] = [2, 1]; UNITS[SIZE.M] = [2, 2];
UNITS[SIZE.L] = [2, 3]; UNITS[SIZE.V3] = [1, 3]; UNITS[SIZE.V4] = [1, 4];
var COLS = 2, ROWS = 4;

// About how many characters of body each size shows (Gothic 18 on the round face's mandorla).
var ROOM = {};
ROOM[SIZE.T] = 10; ROOM[SIZE.Q] = 30; ROOM[SIZE.S] = 24; ROOM[SIZE.M] = 75; ROOM[SIZE.L] = 150; ROOM[SIZE.V3] = 50; ROOM[SIZE.V4] = 70;

// How many rows of a list, and how many numbers of a metrics card, each size shows.
var LIST_ROOM = {};
LIST_ROOM[SIZE.T] = 0.5; LIST_ROOM[SIZE.Q] = 2; LIST_ROOM[SIZE.S] = 1; LIST_ROOM[SIZE.M] = 2; LIST_ROOM[SIZE.L] = 4; LIST_ROOM[SIZE.V3] = 3; LIST_ROOM[SIZE.V4] = 4;
var METRIC_ROOM = {};
METRIC_ROOM[SIZE.T] = 1; METRIC_ROOM[SIZE.Q] = 2; METRIC_ROOM[SIZE.S] = 2; METRIC_ROOM[SIZE.M] = 4; METRIC_ROOM[SIZE.L] = 6; METRIC_ROOM[SIZE.V3] = 3; METRIC_ROOM[SIZE.V4] = 4;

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
  if (c.asked != null && UNITS[c.asked]) list.unshift(c.asked);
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
  if (c.kind === KIND.LIST) return Math.min(1, (LIST_ROOM[z] || 1) / Math.max(1, lines));
  if (c.kind === KIND.HOURLY) return z === SIZE.L ? 1 : z === SIZE.M ? 1 : z === SIZE.S ? 0.8 : 0.4;
  if (c.kind === KIND.RICH && c.photo) return z === SIZE.L || z === SIZE.M ? 1 : z === SIZE.S ? 0.7 : 0.4;
  var n = String(c.body || '').length + String(c.items || '').length + Math.min(12, String(c.title || '').length / 2);
  if (n <= 0) return 1;
  return Math.min(1, (ROOM[z] || 24) / n);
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

var EMPTY_CELL = 1.2, EMPTY_ROW = 2.5, OVERSIZE = 0.15, INVERT = 0.35, STAY = 0.4, ASKED = 0.25, OWN = 0.1, NARROW = 0.08;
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
    var sz = sizesFor(c), need = enough(c, sz), w = Math.max(0.5, c.prio + 1);
    return sz.map(function (z) {
      var v = w * (0.35 + 0.65 * fit(c, z));
      if (c.asked != null && z === c.asked) v += ASKED * w;   // the composer's call: room on purpose
      else if (cells(z) > cells(need)) v -= OVERSIZE * w * (cells(z) - cells(need)) / 2;
      if (z === c.size) v += OWN * w;   // the size its maker thought best, all else equal
      // Words in one column of a round face wrap early: wide shapes read better.
      if ((c.kind === KIND.TEXT || c.kind === KIND.LIST) && ONE_COL.indexOf(z) >= 0) v -= NARROW * w;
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

module.exports = { pack: pack, positions: positions, fit: fit, sizesFor: sizesFor, UNITS: UNITS, ROOM: ROOM, ORDER: ORDER };
