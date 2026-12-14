// The layout lab's critic: what's wrong with a screen, as a person glancing at it would see it.
// Works on compose.arrange's output (the cards as sent, sizes and places set) with the same
// measurement the packer uses, so anything it finds is a real defect on the glass, not a guess.
//
//   unreadable   a card shows too little of itself where it is
//   lost         a card's body, value or label is cut off, glides by, or isn't drawn
//   cramped      a sentence in a column a word or two wide
//   gap          an empty row between cards, or empty cells while a card was left off
//   dup          two cards showing the same value or the same words
//   untitled     a card with a header and nothing in it
//   hollow       a card with a title and nothing under it
//   sendsoff     a card that sends you off to find something out
//   dropped      a planned card left off while a less important one is on
var P = require('../src/pkjs/protocol');
var measure = require('../src/pkjs/measure');
var pack = require('../src/pkjs/pack');
var text = require('../src/pkjs/text');
var SIZE = P.SIZE, KIND = P.KIND;

var BAD = { hollow: 4, unreadable: 5, lost: 2, cramped: 2, gap: 3, dup: 3, untitled: 4, sendsoff: 4, dropped: 2 };

function lint(layout, opts) {
  opts = opts || {};
  var platform = opts.platform || 'gabbro', out = [];
  var cards = layout.cards || [];
  function add(code, c, msg) { out.push({ code: code, id: c && c.id, msg: (c ? '"' + (c.title || c.body || '').slice(0, 24) + '": ' : '') + msg }); }
  if (!cards.length || cards[0].size === SIZE.FULL) return out;

  cards.forEach(function (c) {
    var m = measure.card(c, c.size, c.col, c.row, platform);
    if (m.shown < pack.READABLE && c.kind !== KIND.MAP) add('unreadable', c, 'shows ' + Math.round(m.shown * 100) + '% at ' + name(c.size));
    m.parts.forEach(function (p) {
      if (p.cramped) add('cramped', c, p.name + ' in ' + (p.lines || []).length + ' lines');
      if (p.fate === 'fit' || p.fate === 'empty') return;
      if (p.name === 'title' && p.fate === 'scroll') return;   // a long title glides in its header: by design
      if (p.name === 'items' && c.kind === KIND.LIST && p.room >= 2) return;   // the rest of a list scrolls
      add('lost', c, p.name + ' ' + p.fate + ' (' + p.need + '/' + p.room + ')');
    });
    var header = c.size !== SIZE.T && c.size !== SIZE.Q && c.kind !== KIND.MAP && c.kind !== KIND.NAV;
    if (header && !String(c.title || '').trim() && c.kind !== KIND.METRICS) add('untitled', c, 'no title at ' + name(c.size));
    if (header && (c.kind === KIND.TEXT || !c.kind) && !String(c.body || '').trim()) add('hollow', c, 'nothing under its title at ' + name(c.size));
    if (text.sendsOff && text.sendsOff(c.title, c.body)) add('sendsoff', c, 'sends you off');
  });

  // Empty space: a row with nothing between cards, or cells left while a card waited.
  var grid = [[0, 0], [0, 0], [0, 0], [0, 0]];
  cards.forEach(function (c) {
    var u = pack.UNITS[c.size] || [2, 4];
    for (var y = c.row; y < c.row + u[1]; y++) for (var x = c.col; x < c.col + u[0]; x++) if (grid[y]) grid[y][x] = c.id || 1;
  });
  var rows = grid.map(function (r) { return r[0] || r[1] ? (r[0] && r[1] ? 2 : 1) : 0; });
  var last = rows.reduce(function (m, n, i) { return n ? i : m; }, -1), first = rows.indexOf(rows.filter(Boolean)[0]);
  if (!layout.calm) rows.forEach(function (n, i) { if (!n && i > first && i < last) add('gap', null, 'empty row ' + i + ' between cards'); });
  var emptyCells = rows.reduce(function (s, n) { return s + 2 - n; }, 0);
  if (!layout.calm && emptyCells && (opts.left || []).length) add('gap', null, emptyCells + ' empty cells while ' + opts.left.length + ' card(s) were left off');

  // The same thing twice.
  var seen = {};
  cards.forEach(function (c) {
    [c.glance && c.glance.value, c.size === SIZE.Q || c.size === SIZE.T ? c.body : null, c.body && c.body.length > 12 ? c.body : null].forEach(function (v) {
      if (!v) return;
      var k = String(v).toLowerCase();
      if (seen[k] && seen[k] !== c.id) add('dup', c, 'shows "' + v + '" like card ' + seen[k]);
      seen[k] = c.id;
    });
  });

  // A planned card left off while a less important one is on.
  (opts.left || []).forEach(function (l) {
    if (!l.planned) return;
    var lower = cards.filter(function (c) { return c.prio < l.prio; });
    if (lower.length) add('dropped', l, 'left off (prio ' + l.prio.toFixed(1) + ') for "' + (lower[0].title || '').slice(0, 20) + '"');
  });
  return out;
}

function score(issues) { return issues.reduce(function (s, i) { return s + (BAD[i.code] || 1); }, 0); }

var NAMES = {};
Object.keys(SIZE).forEach(function (k) { NAMES[SIZE[k]] = k; });
function name(z) { return NAMES[z] || String(z); }

module.exports = { lint: lint, score: score, name: name, BAD: BAD };
