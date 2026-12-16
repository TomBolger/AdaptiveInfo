// The packer: cards onto the watch's 2×4 grid. Pure; runs in Node tests.
//
// Nothing here guesses at what a size shows. Each card is tried at every size and spot it could
// take, in the form it would show there (dress), and measured the way the watch will draw it
// (measure.js: the watch's own fonts, round rows and line breaking). Then every arrangement is
// scored (the grid is small) and the best is kept:
//   - a card is worth its usefulness times how much of what it says reads at a glance there;
//     words cut off or gliding by count for little, a card left off for nothing;
//   - a size or spot where a card can't be read is never tried: a cell left empty, or a
//     neighbour grown into it, beats "Zoe d…";
//   - an empty cell costs more than any card: a low card fills it, or a neighbour grows into it;
//     only room nothing can use is left, and then at the top, where the clock grows into it;
//   - when there are temporary cards (life.js: an email, an idea, where you just arrived), at
//     least one of them is on: the long-lived ones (weather, calendar) make room;
//   - a card bigger than it needs costs a little, so cards only grow into room nobody else wants,
//     unless it's the one that matters most now (hero), which is worth the room;
//   - a size the composer chose (want) is the size, unless the words don't read there: then the
//     card takes the size where its shorter forms do;
//   - the more useful cards read first, and a card stays where it was when nothing better comes
//     up, so the screen doesn't reshuffle every minute.
// A screen-filling card (driving, a full map) takes the whole screen.
var P = require('./protocol');
var measure = require('./measure');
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
  if (c.kind === KIND.HOURLY && z !== SIZE.S) return tall.concat([{ d: c, info: 1 }]);
  var base = z === SIZE.S ? { kind: KIND.TEXT, items: '' } : {};
  var out = [];
  if (z === SIZE.S && c.line && c.line !== c.body) out.push({ d: Object.assign({}, c, base, { body: c.line }), info: 0.9 });
  // A card that is only a value and its label says them in its line.
  var body = String(c.body || '') || (c.kind === KIND.TEXT || !c.kind ? String(c.line || '') || (g ? (g.value + ' ' + (g.label || '')).trim() : '') : '');
  out.push({ d: Object.assign({}, c, base, { body: body }), info: 1 });
  var parts = splitParts(body);
  for (var n = parts.length - 1; n >= 1; n--) {
    var kept = parts.slice(0, n).join('');
    out.push({ d: Object.assign({}, c, base, { body: kept.replace(/\s*[·,;]\s*$/, '').trim() }), info: 0.6 + 0.4 * kept.length / body.length });
  }
  // An hour-by-hour forecast in one row is only its first line: the hours are left off.
  if (c.kind === KIND.HOURLY) out.forEach(function (f) { f.info *= 0.7; });
  return tall.concat(out);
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
  if (c.minSize != null && UNITS[c.minSize]) list = list.filter(function (z) { return cells(z) >= cells(c.minSize); });
  if (c.pinSize != null && UNITS[c.pinSize] && list.indexOf(c.pinSize) < 0) list.push(c.pinSize);   // pinned in this shape (ratings.js)
  return list;
}

// ---- measuring, remembered --------------------------------------------------------------------
var memo = {}, memoN = 0;
function key(c, z, col, row, platform) {
  return [platform, z, col, row, c.kind, c.title, c.body, c.items, c.line, c.glance && c.glance.value, c.glance && c.glance.label].join('\u0001');
}
// The form that reads best at size z at this spot, and how much of the card reads there (0..1).
function bestAt(c, z, col, row, platform) {
  var k = key(c, z, col, row, platform || 'gabbro');
  if (memo[k]) return memo[k];
  if (memoN > 4000) { memo = {}; memoN = 0; }
  memoN++;
  // Remembered by the words alone: which form, and how well it reads (never the card itself,
  // which another card with the same words would get back).
  var best = { i: -1, s: 0 };
  forms(c, z).forEach(function (f, i) {
    if (f.info <= best.s) return;
    var m = measure.card(f.d, z, col, row, platform), s = f.info * m.shown;
    // A one-cell value (or one standing under its picture) is only worth its cell when both halves read at a glance: "now" under a
    // label gliding by, or a time cut short, says nothing.
    if (z === SIZE.T || z === SIZE.Q || f.d.vizGlance) m.parts.forEach(function (p) {
      if (p.fate !== 'fit' && p.fate !== 'empty') s *= p.name === 'label' ? 0.55 : 0.4;
    });
    if (s > best.s + 1e-9) best = { i: i, s: s };
  });
  return (memo[k] = best);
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
var READABLE = 0.62;   // below this a card mostly can't be read where it is: a one-row body gliding by
// An empty cell costs more than a card of least use is worth anywhere (fillers are worth ~1-3);
// whole empty rows at the top cost little: the clock grows into them (arrange: calm).
var EMPTY_CELL = 6, EMPTY_TOP = 3, NO_TEMP = 16, FILLER_OVER = 6;
var EMPTY_ROW = 2.5, OMIT = 0.8, OVERSIZE = 0.15, HERO = 0.12, INVERT = 0.35, STAY = 0.4, MAX_CARDS = 6;
// A whole screen of one thing (not the driving view, a mode) is worth this many cards of its
// usefulness: it reads at once, nothing else to look past. It must beat what the screen would hold
// instead, so one card a point more useful than four others doesn't take the room of all four.
var FULL_WORTH = 2;
var SHAPE = 0.08, PINNED = 6;   // per point of your shape score (+9: more than the composer's wish); a pinned shape
var WANT = 0.6;   // the composer's size, by the card's worth: more than growing or shrinking a step
function worth(c, platform) { return Math.max(0.5, c.prio + 1) * (0.3 + 0.7 * shownAt(c, c.size, c.col || 0, c.row || 0, platform)); }

// cards: { id, prio, kind, title, body, items, glance?, line?, size?, minSize?, fixed?, hero?, small? };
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
  list = list.slice(0, MAX_CARDS);
  var prev = opts.prev || {};

  // Every size and spot worth trying for each card, with its worth there.
  var opt = list.map(function (c) {
    var w = Math.max(0.5, c.prio + 1), all = [];
    sizesFor(c).forEach(function (z) {
      spots(z).forEach(function (s) { all.push({ z: z, u: UNITS[z], col: s[0], row: s[1], s: shownAt(c, z, s[0], s[1], platform) }); });
    });
    var top = all.reduce(function (m, o) { return Math.max(m, o.s); }, 0);
    // The smallest size at which it says as much as it ever will.
    var need = all.filter(function (o) { return o.s >= top - 0.03; }).reduce(function (m, o) { return Math.min(m, cells(o.z)); }, 8);
    var floor = c.fixed || c.pinSize != null ? -1 : Math.min(READABLE, top - 0.03);   // a card that never reads well: its best spots only
    var sh = c.shapes || {};
    return all.filter(function (o) { return o.s >= floor && !(sh[o.z] <= -10); }).map(function (o) {
      var v = w * (0.3 + 0.7 * o.s), extra = cells(o.z) - need;
      if (sh[o.z]) v += SHAPE * w * sh[o.z];   // your score for this shape (settings)
      // Pinned: on screen over anything it could push off, in its shape unless the screen can't hold it.
      if (c.pinSize != null) v += (o.z === c.pinSize ? PINNED : PINNED / 2) * w;
      if (c.want != null && o.z === c.want) v += WANT * w;   // the room the composer gave it
      else if (extra > 0) v -= (c.hero ? -HERO : OVERSIZE * (c.small ? 2 : 1)) * w * extra / 2;
      if (o.z === c.size) v += 0.05 * w;   // the size its maker thought best, all else equal
      var p = prev[c.id];
      if (p && p.col === o.col && p.row === o.row && p.size === o.z) v += STAY * Math.max(1, c.prio / 3);
      o.v = v;
      return o;
    }).sort(function (a, b) { return b.v - a.v; });
  });
  var hasTemp = list.some(function (c, i) { return c.temp && opt[i].length; });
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
    var s = score, emptyRows = 0, top = 0;
    for (var r = 0; r < ROWS; r++) {
      var e = 0;
      for (var c = 0; c < COLS; c++) if (grid[r * COLS + c] === -2) e++;
      if (e === COLS && top === r) { top++; s -= EMPTY_TOP; continue; }   // the clock's
      s -= e * EMPTY_CELL;
      if (e === COLS) emptyRows++;
    }
    if (top === ROWS) s -= ROWS * COLS * EMPTY_CELL;   // nothing at all
    s -= emptyRows * EMPTY_ROW;
    // Fillers (cards the composer didn't choose) only take room its cards can't use.
    var fill = 0, out = 0;
    for (var q = 0; q < used.length; q++) {
      if (list[q].filler) { if (used[q]) fill++; } else if (!used[q] && opt[q].length && !shut(q)) out++;
    }
    if (fill && out) s -= FILLER_OVER * Math.min(fill, out);
    // Room for something temporary, when there is something: one at least is on.
    if (hasTemp && !used.some(function (x, i) { return x && list[i].temp; })) s -= NO_TEMP;
    // A column left blank beside the cards reads as half a screen missing, like an empty row.
    for (var cc = 0; cc < COLS; cc++) {
      var blank = true;
      for (var rr = top; rr < ROWS; rr++) if (grid[rr * COLS + cc] !== -2) { blank = false; break; }
      if (blank && top < ROWS) s -= EMPTY_ROW;
    }
    // The more useful card reads first: each less useful card above a more useful one costs.
    for (var i = 0; i < used.length; i++) for (var j = 0; j < used.length; j++) {
      var a = used[i], b = used[j];
      if (!a || !b || list[i].prio >= list[j].prio) continue;
      if (a.row < b.row || a.row === b.row && a.col < b.col) s -= INVERT * (list[j].prio - list[i].prio + 0.5);
    }
    // A card left off while a less useful one is on costs too: the room goes to what matters.
    for (var k = 0; k < used.length; k++) {
      if (used[k] || !opt[k].length || shut(k)) continue;   // its category is on already: not left off by choice
      for (var m = 0; m < used.length; m++) if (used[m] && list[m].prio < list[k].prio) s -= OMIT * (list[k].prio - list[m].prio + 0.5);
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
  // Reading order (top to bottom), which is also the rail icon order.
  placed.sort(function (a, b) { return a.row - b.row || a.col - b.col; });
  return placed;
}

// One card per thing: of two cards showing the same value ("10:50pm" on a bedtime card and on
// the composer's own card about it) or the same words, the more useful stays.
function distinct(cards) {
  var seen = {};
  return cards.slice().sort(function (a, b) { return b.prio - a.prio; }).filter(function (c) {
    var g = c.glance && String(c.glance.value || '').toLowerCase();
    var b = String(c.body || '').toLowerCase();
    var keys = [g && g.length >= 3 ? 'v:' + g : null, b.length > 12 ? 'b:' + b : null].filter(Boolean);
    if (keys.some(function (k) { return seen[k]; })) return false;
    keys.forEach(function (k) { seen[k] = true; });
    return true;
  });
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
  var f = forms(c, c.size), d = (f[b.i] || f[0] || { d: c }).d;
  return d === c ? c : Object.assign({}, d, { size: c.size, col: c.col, row: c.row });
}

module.exports = { pack: pack, distinct: distinct, positions: positions, fit: fit, shownAt: shownAt, dress: dress, forms: forms, splitParts: splitParts, sizesFor: sizesFor,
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
