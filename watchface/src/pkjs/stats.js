// What the face costs the watch's battery, counted per hour: how often the screen was redrawn and
// how many messages the watch heard (both counted on the watch, sent with its heartbeat), what the
// phone sent by kind, how often each AI was asked, and the battery level over time. Shown in
// settings ("What used the battery") and in the debug build's diagnostics. Nothing leaves the phone.
var store = require('./store');

var KEY = 'ai.stats', HOURS = 24, HOUR = 3600000;

function load() { var s = store.getJson(KEY, null); return s && Array.isArray(s.hours) ? s : { hours: [], batt: [] }; }
var S = null, dirty = 0;
function st() { return S || (S = load()); }
function save(force) { if (S && (force || ++dirty >= 10)) { dirty = 0; store.setJson(KEY, S); } }

function bucket(t) {
  var s = st(), h = Math.floor(t / HOUR) * HOUR, b = s.hours[s.hours.length - 1];
  if (!b || b.h !== h) {
    b = { h: h, hb: 0, frames: 0, msgsIn: 0, sent: {}, ai: {}, starts: 0 };
    s.hours.push(b);
    if (s.hours.length > HOURS) s.hours.shift();
  }
  return b;
}

// The watch's heartbeat: its counts since the last one, and its battery level.
function heartbeat(t, p) {
  var b = bucket(t);
  b.hb++;
  b.frames += p.frames || 0;
  b.msgsIn += p.msgsIn || 0;
  if (p.batt != null) {
    var s = st(), last = s.batt[s.batt.length - 1];
    if (!last || last.pct !== p.batt) { s.batt.push({ t: t, pct: p.batt }); if (s.batt.length > 60) s.batt.shift(); save(true); }
  }
  save();
}
function sent(t, group) { var b = bucket(t), g = group || 'other'; b.sent[g] = (b.sent[g] || 0) + 1; save(); }
function ai(t, who) { var b = bucket(t); b.ai[who] = (b.ai[who] || 0) + 1; save(); }
// Tokens each answer used, by what it was for: { calls, in, out (answer and thinking), think }.
function tokens(t, what, u) {
  if (!u) return;
  var b = bucket(t), tok = b.tok || (b.tok = {}), x = tok[what] || (tok[what] = { calls: 0, in: 0, out: 0, think: 0 });
  x.calls++; x.in += u.in || 0; x.out += u.out || 0; x.think += u.think || 0;
  save();
}
function start(t) { bucket(t).starts++; save(true); }

// The last `n` hours, added up, and how fast the battery fell while it wasn't charging.
function summary(t, n) {
  var s = st(), since = t - (n || 1) * HOUR, out = { hours: 0, hb: 0, frames: 0, msgsIn: 0, sent: {}, ai: {}, tok: {}, starts: 0 };
  s.hours.forEach(function (b) {
    if (b.h + HOUR <= since) return;
    out.hours++;
    ['hb', 'frames', 'msgsIn', 'starts'].forEach(function (k) { out[k] += b[k] || 0; });
    Object.keys(b.sent).forEach(function (k) { out.sent[k] = (out.sent[k] || 0) + b.sent[k]; });
    Object.keys(b.ai).forEach(function (k) { out.ai[k] = (out.ai[k] || 0) + b.ai[k]; });
    Object.keys(b.tok || {}).forEach(function (k) {
      var x = out.tok[k] || (out.tok[k] = { calls: 0, in: 0, out: 0, think: 0 });
      ['calls', 'in', 'out', 'think'].forEach(function (f) { x[f] += b.tok[k][f] || 0; });
    });
  });
  out.drain = drain(s.batt, t);
  return out;
}
// % an hour over the latest stretch without charging (needs two readings at least an hour apart).
function drain(list, t) {
  var run = [];
  for (var i = list.length - 1; i >= 0; i--) {
    if (run.length && list[i].pct < run[0].pct) break;   // it was charging before this
    run.unshift(list[i]);
  }
  if (run.length < 2) return null;
  var a = run[0], z = run[run.length - 1], hrs = (z.t - a.t) / HOUR;
  if (hrs < 1) return null;
  return { from: a.pct, to: z.pct, hours: Math.round(hrs * 10) / 10, perDay: Math.round((a.pct - z.pct) / hrs * 24) };
}

module.exports = { heartbeat: heartbeat, sent: sent, ai: ai, tokens: tokens, start: start, summary: summary, _drain: drain,
                   _reset: function () { S = null; store.setJson(KEY, null); } };
