// Holds src/pkjs/measure.js to the watch: random cards at every size and place, drawn by the real
// watch code in the emulator (lab/render.py, with the LAB_TRACE build), and every text part's
// width and line count the watch reports compared with what measure.js predicted.
//   node lab/check.js [platform] [count]      (the emulator must be running: lab/README.md)
var fs = require('fs'), path = require('path'), cp = require('child_process');
var P = require('../src/pkjs/protocol');
var M = require('../src/pkjs/measure');
var J = require('./jobs');
var text = require('../src/pkjs/text');
var SIZE = P.SIZE, KIND = P.KIND;

var platform = process.argv[2] || 'gabbro', count = +(process.argv[3] || 40);
var OUT = path.join(__dirname, 'out', 'check-' + platform);
var WORDS = ('the quick brown fox dentist appointment 7:50am bed by 10:50pm UA123 SFO JFK package arrives today signature ' +
  'needed Café crème 33° 45m Zoe form tonight Wind advisory gusts to 45 mph snow from 3pm H 36° L 28° · rain 20% ' +
  'leave at 2:50 for school traffic heavy on I-5 Tavolata pasta Thursday birthday Mom 12,345 steps — “quoted”').split(' ');
var seed = 7;
function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
function pick(a) { return a[Math.floor(rnd() * a.length)]; }
function words(n) { var o = []; for (var i = 0; i < n; i++) o.push(pick(WORDS)); return o.join(' '); }

// A random screen: cards placed in free cells, sizes of every kind.
var SIZES = [SIZE.T, SIZE.Q, SIZE.S, SIZE.M, SIZE.L, SIZE.V3, SIZE.V4];
function screen(k) {
  var grid = {}, cards = [], id = 1;
  for (var tries = 0; tries < 30 && cards.length < 5; tries++) {
    var z = pick(SIZES), u = M.UNITS[z], col = Math.floor(rnd() * (3 - u[0])), row = Math.floor(rnd() * (5 - u[1]));
    var free = true;
    for (var y = row; y < row + u[1]; y++) for (var x = col; x < col + u[0]; x++) if (grid[x + ',' + y]) free = false;
    if (!free) continue;
    for (y = row; y < row + u[1]; y++) for (x = col; x < col + u[0]; x++) grid[x + ',' + y] = 1;
    var t = text.fitBytes(words(1 + Math.floor(rnd() * 5)), 31);
    var b = rnd() < 0.3 ? words(1) : words(2 + Math.floor(rnd() * 16));
    if (z === SIZE.Q && rnd() < 0.7) b = pick(['33°', '45m', '10:50pm', '12k', 'now', '8:40']);
    var c = { id: id++, kind: KIND.TEXT, size: z, col: col, row: row, icon: 1, color: P.COLOR.cerulean, title: t,
              body: text.fitBytes(b, 255), items: '' };
    // Pictures: one down the margin, or a value standing tall with its ring or the sky.
    var r = rnd();
    if (r < 0.15) c.vz = { approach: { fill: rnd(), live: rnd() < 0.3 } };
    else if (r < 0.22) c.vz = { sun: rnd() };
    else if (r < 0.28) c.vz = { moon: Math.floor(rnd() * 360) };
    else if (r < 0.36) c.vz = { wx: { cond: Math.floor(rnd() * 9), moon: -1 } };   // the sky at a one-row card's right end
    if ((z === SIZE.V3 || z === SIZE.V4 || z === SIZE.Q) && rnd() < 0.5) {
      c.body = pick(['33°', '45m', '10:50pm', '12k', 'now', '8:40']);
      c.vizGlance = true;
      c.vz = rnd() < 0.5 ? { ring: rnd() } : { wx: { cond: Math.floor(rnd() * 9), moon: -1 } };
    }
    cards.push(c);
  }
  if (k % 9 === 0) cards = [{ id: 1, kind: KIND.TEXT, size: SIZE.FULL, col: 0, row: 0, icon: 1, color: P.COLOR.cerulean,
                              title: text.fitBytes(words(3), 31), body: text.fitBytes(words(30), 255), items: '' }];
  return { ctx: P.CTX.DESK, railColor: P.COLOR.cerulean, calm: false, cards: cards };
}

// measure.js's predictions, in the trace's terms: per card, the lines (need/room in px) and
// paragraphs (lines/rows) in drawing order.
function predicted(c) {
  var r = M.card(c, c.size, c.col, c.row, platform), out = [];
  r.parts.forEach(function (p) {
    if (!p.text || p.fate === 'hidden') return;
    if (p.lines) out.push('para ' + p.need + ' ' + p.room);
    else out.push('line ' + p.need + ' ' + p.room);
  });
  return out;
}

function main() {
  fs.mkdirSync(OUT, { recursive: true });
  var screens = [], jobs = [];
  for (var k = 0; k < count; k++) {
    var s = screen(k);
    screens.push(s);
    jobs.push(JSON.stringify(J.job('c' + k, s, { icon: 3, temp: 33, high: 36, low: 28 }, { wait: 900 })));
  }
  fs.writeFileSync(path.join(OUT, 'jobs.jsonl'), jobs.join('\n') + '\n');
  cp.execFileSync(path.join(process.env.HOME, '.local/share/uv/tools/pebble-tool/bin/python'),
                  [path.join(__dirname, 'render.py'), platform, path.join(OUT, 'jobs.jsonl'), OUT], { stdio: 'inherit' });
  var bad = 0, total = 0;
  screens.forEach(function (s, k) {
    var lines = fs.readFileSync(path.join(OUT, 'c' + k + '.trace'), 'utf8').split('\n');
    s.cards.forEach(function (c) {
      var got = lines.filter(function (l) { return l.indexOf('LAB ' + c.id + ' ') === 0; })
        .map(function (l) { var f = l.split(' '); return f[2] + ' ' + f[4] + ' ' + f[5]; });
      var want = predicted(c);
      total++;
      if (got.join('|') !== want.join('|')) {
        bad++;
        if (bad <= 15) console.log('c' + k, 'card', c.id, 'size', c.size, '@', c.col, c.row, JSON.stringify(c.title), '\n   watch ', got.join(' | '), '\n   mine  ', want.join(' | '));
      }
    });
  });
  console.log(platform + ': ' + (total - bad) + ' of ' + total + ' cards measured exactly');
  process.exit(bad ? 1 : 0);
}
main();
