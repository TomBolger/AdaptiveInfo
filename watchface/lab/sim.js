#!/usr/bin/env node
// The layout lab's run: many moments through the face's real pipeline, each screen judged by the
// critic (lint.js), and the worst and a random few drawn by the real watch code (render.py) onto
// one contact sheet to look at.
//
//   node lab/sim.js [platform] [count] [--render N] [--seed S]
//
// Prints how many screens had each kind of defect and the worst examples. With --render, draws the
// N worst screens and N random ones into lab/out/sim-<platform>/ and sheet.png there.
var fs = require('fs');
var path = require('path');
var cp = require('child_process');
var S = require('./scenarios');
var lint = require('./lint');
var jobs = require('./jobs');
var P = require('../src/pkjs/protocol');

var args = process.argv.slice(2);
function flag(n, d) { var i = args.indexOf(n); if (i < 0) return d; var v = args[i + 1]; args.splice(i, 2); return v; }
var renderN = +flag('--render', 0), seed0 = +flag('--seed', 1);
var platform = args[0] || 'gabbro', count = +(args[1] || 500);

var t0 = Date.now(), all = [], tally = {}, screens = {};
for (var i = 0; i < count; i++) {
  var m = S.moment(seed0 + i);
  var r = S.layout(m, platform);
  var issues = lint.lint(r.layout, { platform: platform, left: r.left });
  var codes = {};
  issues.forEach(function (x) { tally[x.code] = (tally[x.code] || 0) + 1; codes[x.code] = 1; });
  Object.keys(codes).forEach(function (c) { screens[c] = (screens[c] || 0) + 1; });
  all.push({ seed: seed0 + i, name: m.name, plan: !!m.plan, layout: r.layout, left: r.left, issues: issues, score: lint.score(issues) });
}
var ms = Date.now() - t0;
var clean = all.filter(function (a) { return !a.issues.length; }).length;
console.log(platform + ': ' + count + ' screens in ' + ms + ' ms (' + (ms / count).toFixed(1) + ' ms each); ' + clean + ' without a defect');
Object.keys(tally).sort(function (a, b) { return tally[b] - tally[a]; }).forEach(function (k) {
  console.log('  ' + (k + '          ').slice(0, 11) + screens[k] + ' screens, ' + tally[k] + ' times');
});
// What the defects are, grouped (names and numbers left out).
var kinds = {};
all.forEach(function (a) { a.issues.forEach(function (x) {
  var k = x.code + ' ' + x.msg.replace(/"[^"]*"/g, '').replace(/[\d.]+/g, '#').replace(/^: /, '');
  kinds[k] = (kinds[k] || 0) + 1;
}); });
console.log('kinds:');
Object.keys(kinds).sort(function (a, b) { return kinds[b] - kinds[a]; }).slice(0, 14).forEach(function (k) { console.log('  ' + kinds[k] + '  ' + k); });
var worst = all.slice().sort(function (a, b) { return b.score - a.score; });
console.log('worst:');
worst.slice(0, 12).forEach(function (a) {
  console.log('  #' + a.seed + ' ' + a.name + (a.plan ? ' (plan)' : '') + ': ' + a.layout.cards.map(function (c) {
    return lint.name(c.size) + '@' + c.col + c.row + ' ' + JSON.stringify(String(c.title || '').slice(0, 18));
  }).join(', '));
  a.issues.forEach(function (x) { console.log('      ' + x.code + ' ' + x.msg); });
});

if (renderN) {
  var out = path.join(__dirname, 'out', 'sim-' + platform);
  fs.mkdirSync(out, { recursive: true });
  var r = S.rng(seed0 * 7 + 3), pickRandom = [];
  while (pickRandom.length < renderN && pickRandom.length < all.length) {
    var a = all[Math.floor(r() * all.length)];
    if (pickRandom.indexOf(a) < 0 && worst.slice(0, renderN).indexOf(a) < 0) pickRandom.push(a);
  }
  var chosen = worst.slice(0, renderN).concat(pickRandom);
  var lines = chosen.map(function (a) { return JSON.stringify(jobs.job('s' + a.seed, a.layout, null, { wait: 1200 })); });
  var jf = path.join(out, 'jobs.jsonl');
  fs.writeFileSync(jf, lines.join('\n') + '\n');
  fs.writeFileSync(path.join(out, 'captions.json'), JSON.stringify(chosen.map(function (a) {
    return { id: 's' + a.seed, title: '#' + a.seed + ' ' + a.name + (a.plan ? ' · plan' : ''),
             issues: a.issues.map(function (x) { return x.code + ' ' + x.msg; }) };
  })));
  var py = process.env.PEBBLE_PY || path.join(process.env.HOME, '.local/share/uv/tools/pebble-tool/bin/python');
  cp.execFileSync(py, [path.join(__dirname, 'render.py'), platform, jf, out], { stdio: 'inherit' });
  cp.execFileSync(py, [path.join(__dirname, 'sheet.py'), out], { stdio: 'inherit' });
}
