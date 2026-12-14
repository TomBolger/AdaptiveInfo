#!/usr/bin/env node
// The layout lab with the real model: composer prompts go to the lab's debug build on the
// wearer's phone (through the relay: lab/phone.js), which answers them with the wearer's own AI;
// the answers come back here and go through the face's real pipeline (clean, apply, pack), the
// critic, and the real watch code's drawing.
//
//   node lab/run.js send [platform] [count] [--seed S] [--samples]   queue prompts; prints the run id
//   node lab/run.js collect <run> [--wait MIN] [--render N]          judge the answers (and draw them)
//   node lab/run.js status | wipe
//
// Prompts are made now from the composer's current instructions (composer.system), so editing
// composer.js and sending again tries the new prompt with nothing to install. --samples also
// sends the moments the face's own composer met on the phone lately.
var fs = require('fs');
var path = require('path');
var cp = require('child_process');
var S = require('./scenarios');
var lint = require('./lint');
var jobs = require('./jobs');
var composer = require('../src/pkjs/composer');
var agent = require('../src/pkjs/agent');
var pack = require('../src/pkjs/pack');
var C = require('../src/pkjs/compose');
var P = require('../src/pkjs/protocol');

var cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'secret.json'), 'utf8'));
var args = process.argv.slice(2);
function flag(n, d) { var i = args.indexOf(n); if (i < 0) return d; var v = args[i + 1]; args.splice(i, 2); return v; }
function bool(n) { var i = args.indexOf(n); if (i < 0) return false; args.splice(i, 1); return true; }

function relay(op, body) {
  return fetch(cfg.relay + '/lab/' + cfg.secret + '/' + op, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) })
    .then(function (r) { return r.json(); });
}
function outDir(run) { return path.join(__dirname, 'out', 'real-' + run); }

// What the face's composer is told about a made-up moment (index.js's maybePlan, without the phone).
function inputOf(m) {
  var d = m.data, w = d.weather;
  return { now: d.now, twelve: !!d.twelveHour, cands: m.cands, about: [], likes: [], dislikes: [], previous: [],
           situation: { ctx: P.CTX_NAMES ? P.CTX_NAMES[d.ctx] : String(d.ctx), place: '', moving: '', weather: w ? w.temp + '° ' + w.text : '' } };
}

async function send() {
  var platform = args[1] || 'gabbro', count = +(args[2] || 20), seed = +flag('--seed', Date.now() % 100000), withSamples = bool('--samples');
  var run = new Date().toISOString().replace(/[-:T]/g, '').slice(4, 12) + '-' + platform;
  var system = composer.system(platform), items = [];
  for (var i = 0; i < count; i++) {
    var m = S.moment(seed + i);
    if (!m.cands.length) continue;
    items.push({ id: run + '-m' + (seed + i), kind: 'moment', seed: seed + i, input: inputOf(m), ctx: m.data.ctx, name: m.name });
  }
  if (withSamples) {
    ((await relay('samples')).samples || []).forEach(function (s, k) {
      if (s.input && s.input.cands && s.input.cands.length) items.push({ id: run + '-p' + k, kind: 'sample', input: s.input, ctx: P.CTX.DESK, name: 'your moment ' + new Date(s.input.now).toLocaleString() });
    });
  }
  fs.mkdirSync(outDir(run), { recursive: true });
  fs.writeFileSync(path.join(outDir(run), 'manifest.json'), JSON.stringify({ run: run, platform: platform, system: system, items: items }));
  var q = await relay('jobs', { jobs: items.map(function (it) { return { id: it.id, system: system, user: composer.prompt(it.input), opts: { quick: true } }; }) });
  console.log('run ' + run + ': queued ' + q.queued + ' of ' + items.length + ' prompts. Then: node lab/run.js collect ' + run + ' --wait 20');
}

// How the model's raw answer used the forms, before the face cleaned it.
function rawChecks(json, b) {
  var out = [];
  if (!json) return ['no JSON'];
  if (!Array.isArray(json.cards)) return ['no cards'];
  if (json.cards.length > 5) out.push(json.cards.length + ' cards');
  var heroes = 0;
  json.cards.forEach(function (x) {
    var f = x && (x.own || x);
    if (!f) return;
    if (x.hero) heroes++;
    var name = '"' + String(f.title || x.ref || '').slice(0, 18) + '"';
    if (f.title && f.title.length > b.head) out.push(name + ' title ' + f.title.length + '>' + b.head);
    if (f.line && f.line.length > b.line) out.push(name + ' line ' + f.line.length + '>' + b.line);
    if (f.value && String(f.value).length > b.value) out.push(name + ' value "' + f.value + '"');
    if (f.value && !f.label && x.own) out.push(name + ' value without label');
    if (f.body && f.body.length > b.L) out.push(name + ' body ' + f.body.length + '>' + b.L);
    if (x.size) out.push(name + ' still sizes (' + x.size + ')');
  });
  if (heroes > 1) out.push(heroes + ' heroes');
  return out;
}

async function collect() {
  var run = args[1], wait = +flag('--wait', 0), renderN = +flag('--render', 0);
  var man = JSON.parse(fs.readFileSync(path.join(outDir(run), 'manifest.json'), 'utf8'));
  var b = pack.budgets(man.platform), got = {}, until = Date.now() + wait * 60000;
  var have = path.join(outDir(run), 'answers.json');
  if (fs.existsSync(have)) got = JSON.parse(fs.readFileSync(have, 'utf8'));
  for (;;) {
    ((await relay('results', { drop: true })).results || []).forEach(function (r) { got[r.id] = r; });
    fs.writeFileSync(have, JSON.stringify(got));
    var missing = man.items.filter(function (it) { return !got[it.id]; }).length;
    if (!missing || Date.now() > until) break;
    var st = await relay('status');
    process.stdout.write('\r' + (man.items.length - missing) + ' of ' + man.items.length + ' answered; phone ' +
      (st.seen ? 'seen ' + Math.round((Date.now() - st.seen.at) / 1000) + 's ago (' + st.seen.agent + ')' : 'not seen yet') + '   ');
    await new Promise(function (ok) { setTimeout(ok, 15000); });
  }
  console.log('');
  var rows = [], tally = {}, ms = [];
  man.items.forEach(function (it) {
    var r = got[it.id];
    if (!r) return;
    if (r.error) { rows.push({ it: it, error: r.error }); tally.error = (tally.error || 0) + 1; return; }
    ms.push(r.ms);
    var json = agent.extractJson(r.text), raw = rawChecks(json, b);
    var plan = composer.clean(json, it.input.cands, it.input.now, man.platform, (it.input.about || []).concat([(it.input.situation || {}).weather || '']));
    if (!plan) { rows.push({ it: it, raw: raw, error: 'no usable plan', text: r.text }); tally.unusable = (tally.unusable || 0) + 1; return; }
    var cands = it.input.cands.map(function (c) { return Object.assign({}, c); });
    var L = C.arrange({ ctx: it.ctx, plan: plan, platform: man.platform }, cands);
    var on = {};
    L.cards.forEach(function (c) { on[c.id] = true; });
    var wanted = composer.apply(plan, it.input.cands.map(function (c) { return Object.assign({}, c); }), C.card);
    var issues = lint.lint(L, { platform: man.platform, left: wanted.filter(function (c) { return !on[c.id]; }) });
    raw.forEach(function (x) { tally['form: ' + x.replace(/"[^"]*"/, '').replace(/\d+/g, '#').trim()] = (tally['form: ' + x.replace(/"[^"]*"/, '').replace(/\d+/g, '#').trim()] || 0) + 1; });
    issues.forEach(function (x) { tally[x.code] = (tally[x.code] || 0) + 1; });
    rows.push({ it: it, plan: plan, json: json, layout: L, raw: raw, issues: issues, score: lint.score(issues) + raw.length });
  });
  ms.sort(function (a, b) { return a - b; });
  console.log(run + ': ' + rows.length + ' answers (' + (rows.length ? rows[0].it && got[rows[0].it.id].agent : '') + ', median ' + (ms[ms.length >> 1] / 1000).toFixed(1) + ' s); ' +
              rows.filter(function (r) { return r.layout && !r.issues.length && !r.raw.length; }).length + ' clean');
  Object.keys(tally).sort(function (x, y) { return tally[y] - tally[x]; }).forEach(function (k) { console.log('  ' + tally[k] + '  ' + k); });
  rows.slice().sort(function (x, y) { return (y.score || 99) - (x.score || 99); }).slice(0, 10).forEach(function (r) {
    console.log('- ' + r.it.name + (r.error ? ': ' + r.error : ''));
    if (r.plan) console.log('    ' + r.plan.situation + ' · ' + r.layout.cards.map(function (c) { return lint.name(c.size) + ' ' + JSON.stringify(c.title) + (c.glance ? ' [' + c.glance.value + ']' : ''); }).join(', '));
    (r.raw || []).concat((r.issues || []).map(function (x) { return x.code + ' ' + x.msg; })).forEach(function (x) { console.log('      ' + x); });
  });
  fs.writeFileSync(path.join(outDir(run), 'judged.json'), JSON.stringify(rows.map(function (r) {
    return { id: r.it.id, name: r.it.name, error: r.error, json: r.json, raw: r.raw, issues: r.issues, cards: r.layout && r.layout.cards };
  }), null, 1));
  if (renderN) {
    var drawn = rows.filter(function (r) { return r.layout && r.layout.cards.length; })
      .sort(function (x, y) { return y.score - x.score; }).slice(0, renderN);
    var out = outDir(run), jf = path.join(out, 'jobs.jsonl');
    fs.writeFileSync(jf, drawn.map(function (r) { return JSON.stringify(jobs.job(r.it.id, r.layout, null, { wait: 1200 })); }).join('\n') + '\n');
    fs.writeFileSync(path.join(out, 'captions.json'), JSON.stringify(drawn.map(function (r) {
      return { id: r.it.id, title: r.it.name + ' · ' + (r.plan.situation || ''), issues: r.raw.concat(r.issues.map(function (x) { return x.code + ' ' + x.msg; })) };
    })));
    var py = process.env.PEBBLE_PY || path.join(process.env.HOME, '.local/share/uv/tools/pebble-tool/bin/python');
    cp.execFileSync(py, [path.join(__dirname, 'render.py'), man.platform, jf, out], { stdio: 'inherit' });
    cp.execFileSync(py, [path.join(__dirname, 'sheet.py'), out], { stdio: 'inherit' });
  }
}

var cmd = args[0];
(cmd === 'send' ? send() : cmd === 'collect' ? collect() : cmd === 'status' ? relay('status').then(console.log) :
 cmd === 'wipe' ? relay('wipe').then(console.log) : Promise.resolve(console.log('send | collect <run> | status | wipe')))
  .catch(function (e) { console.error(e.message); process.exit(1); });
