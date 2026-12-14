// The layout lab on the phone: only in the lab's debug build (lab/build-phone.sh copies this in as
// src/pkjs/labloop.js, with the relay and the lab's secret filled in). While the face runs, it
// asks the relay for composer prompts the lab wants tried, answers each with your own AI (as the
// face's composer would, not counted against its daily budget), and sends the answers back. It
// also sends what the face's own composer was asked, so the lab can try variations of your real
// moments. Your keys stay on the phone; the relay keeps the rest a day at most.
var agent = require('./agent');
var net = require('./net');
var RELAY = '__RELAY__', SECRET = '__SECRET__';
var MAX_A_DAY = 300;
var busy = false, idle = 0, count = { day: '', n: 0 };

function post(op, body) {
  return net.request('POST', RELAY + '/lab/' + SECRET + '/' + op, { headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}), timeoutMs: 20000, full: true }).then(function (r) { return JSON.parse(r.text); });
}

function today() { return new Date().toDateString(); }

function answer(job) {
  var t0 = Date.now(), who = agent.name() || 'none';
  var opts = { quick: !(job.opts && job.opts.quick === false), maxTokens: 2500, uncounted: true };
  return agent.turn(job.system, [{ role: 'user', parts: [{ text: job.user }] }], [], opts).then(function (c) {
    return post('result', { id: job.id, text: agent.textOf(c.parts), ms: Date.now() - t0, agent: who });
  }, function (e) {
    return post('result', { id: job.id, error: String(e && e.message || e), ms: Date.now() - t0, agent: who });
  });
}

function tick() {
  if (busy) return;
  if (count.day !== today()) count = { day: today(), n: 0 };
  if (!agent.ready() || count.n >= MAX_A_DAY) { post('ping', { agent: agent.ready() ? 'limit' : 'none' }).catch(function () {}); return later(120000); }
  busy = true;
  post('take', { agent: agent.name() }).then(function (r) {
    var jobs = (r && r.jobs) || [];
    idle = jobs.length ? 0 : idle + 1;
    var chain = Promise.resolve();
    jobs.forEach(function (j) { chain = chain.then(function () { count.n++; return answer(j); }); });
    return chain;
  }).catch(function (e) { console.log('lab: ' + e.message); idle++; }).then(function () {
    busy = false;
    later(idle ? Math.min(60000, 10000 * idle) : 1000);
  });
}

var timer = null;
function later(ms) { clearTimeout(timer); timer = setTimeout(tick, ms); }

// What the face's composer was asked just now, and how its sources stand (diag: the check-in's
// status and ideas, what's known; never keys).
function sample(input, platform, diag) {
  post('sample', { input: Object.assign({}, input, { diag: diag || null }), platform: platform }).catch(function () {});
}

module.exports = { start: function () { console.log('lab: on'); later(3000); }, sample: sample };
