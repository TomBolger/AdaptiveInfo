// The pictures in settings (Cards: each kind of card in each shape it can take): one sample card of
// each kind, alone on the face in each shape where it reads well, drawn by the real watch code.
//   node lab/cardshots.js [platform...]      (the emulator must be running: lab/README.md)
// Writes docs/cards/<platform>/<kind>/<shape>.png and src/pkjs/cardshapes.json (the shapes each
// kind can take, which the face sends to settings).
var fs = require('fs'), path = require('path'), cp = require('child_process');
var P = require('../src/pkjs/protocol');
var pack = require('../src/pkjs/pack');
var R = require('../src/pkjs/ratings');
var S = require('./scenarios');
var J = require('./jobs');
var SIZE = P.SIZE;

var platforms = process.argv.slice(2).length ? process.argv.slice(2) : ['gabbro', 'emery'];
var ROOT = path.join(__dirname, '..', '..', 'docs', 'cards');
var MANIFEST = path.join(__dirname, '..', 'src', 'pkjs', 'cardshapes.json');
var PY = path.join(process.env.HOME, '.local/share/uv/tools/pebble-tool/bin/python');

// The picture a kind of card goes by: its own, or for the AI's own topics and your assistant's
// items, the family's (idea, know) when that topic has none.
function pic(rate) { return rate.replace(/[^a-z0-9.-]/gi, '_'); }

// One sample of each kind: the most useful one the moments make.
var samples = {};
for (var i = 1; i < 3000; i++) {
  var m = S.moment(i);
  (m.cands || []).forEach(function (c) {
    if (!c.rate || c.kind === P.KIND.NAV || c.kind === P.KIND.MAP && c.rate !== 'trip') return;
    if (!samples[c.rate] || c.prio > samples[c.rate].prio) samples[c.rate] = c;
  });
}
samples.idea = samples.idea || samples['idea.recipe'] || samples['idea.outing'];
samples.know = samples.know || samples['know.package'];

// The shapes it reads well in, wherever it goes, and the spot it reads best at in each.
function shapes(c, platform) {
  var out = [];
  pack.sizesFor(c).forEach(function (z) {
    var u = pack.UNITS[z], best = null;
    for (var row = 0; row + u[1] <= 4; row++) for (var col = 0; col + u[0] <= 2; col++) {
      var s = pack.shownAt(c, z, col, row, platform);
      if (!best || s > best.s + 1e-9) best = { z: z, col: col, row: row, s: s };
    }
    if (best && best.s >= pack.READABLE) out.push(best);
  });
  return out;
}

var manifest = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : {};
platforms.forEach(function (platform) {
  var tmp = path.join(__dirname, 'out', 'cardshots-' + platform);
  fs.mkdirSync(tmp, { recursive: true });
  fs.readdirSync(tmp).forEach(function (f) { fs.unlinkSync(path.join(tmp, f)); });
  var jobs = [], names = [], kinds = {};
  Object.keys(samples).sort().forEach(function (rate) {
    var c = samples[rate], list = shapes(c, platform);
    kinds[rate] = list.map(function (o) { return R.SHAPES.filter(function (x) { return x[1] === o.z; })[0][0]; });
    list.forEach(function (o) {
      var d = Object.assign({}, pack.dress(c, o.z) || c);
      d.size = o.z; d.col = o.col; d.row = o.row;
      var id = pic(rate) + '__' + R.SHAPES.filter(function (x) { return x[1] === o.z; })[0][0];
      names.push(id);
      jobs.push(JSON.stringify(J.job(id, { ctx: P.CTX.DESK, railColor: P.COLOR.cerulean, calm: false, cards: [pack.shortForm(d, platform)] }, null, { wait: 1200 })));
    });
  });
  fs.writeFileSync(path.join(tmp, 'jobs.jsonl'), jobs.join('\n') + '\n');
  console.log(platform + ': ' + jobs.length + ' pictures of ' + Object.keys(kinds).length + ' kinds');
  cp.execFileSync(PY, [path.join(__dirname, 'render.py'), platform, path.join(tmp, 'jobs.jsonl'), tmp], { stdio: 'inherit' });
  // Small 64-colour PNGs (the watch has 64 colours), one folder per kind.
  cp.execFileSync(PY, ['-c', [
    'import os, sys', 'from PIL import Image',
    'src, dst = sys.argv[1], sys.argv[2]',
    'for f in os.listdir(src):',
    '  if not f.endswith(".png") or "__" not in f: continue',
    '  kind, shape = f[:-4].split("__")',
    '  os.makedirs(os.path.join(dst, kind), exist_ok=True)',
    '  Image.open(os.path.join(src, f)).convert("RGB").quantize(64).save(os.path.join(dst, kind, shape + ".png"), optimize=True)'
  ].join('\n'), tmp, path.join(ROOT, platform)], { stdio: 'inherit' });
  manifest[platform] = kinds;
});
fs.writeFileSync(MANIFEST, JSON.stringify(manifest));
console.log('wrote ' + MANIFEST);
