// Settings and small persistent state in localStorage (shared with nothing else; per-app).

var KEY = 'ai.settings.v1';

var DEFAULTS = {
  theme: 'light',          // light | dark
  anim: true,
  showDate: true,
  vibe: true,
  dbl: 'auto',             // auto | always | never  (double-shake to open the menu)
  units: 'auto',           // auto | metric | imperial
  idleCards: 'none',       // none | weather | next | both
  home: null,              // {lat, lon}
  work: null,
  workStart: 8,
  workEnd: 18,
  contexts: { desk: true, run: true, walk: true, drive: true, ski: true, venue: true, sleep: true },
  geminiKey: '',
  geminiModel: 'gemini-3.1-flash-lite',
  agentDailyLimit: 60,
  graphhopperKey: '',
  runLoopKm: 5,
  demo: false
};

function clone(o) { return JSON.parse(JSON.stringify(o)); }

function load() {
  var s = clone(DEFAULTS);
  try {
    var saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    Object.keys(saved).forEach(function (k) {
      if (k === 'contexts') Object.keys(saved.contexts || {}).forEach(function (c) { s.contexts[c] = saved.contexts[c]; });
      else s[k] = saved[k];
    });
  } catch (e) {}
  return s;
}

var current = null;
function get() { if (!current) current = load(); return current; }

function set(patch) {
  var s = get();
  Object.keys(patch || {}).forEach(function (k) {
    if (k === 'contexts') Object.keys(patch.contexts || {}).forEach(function (c) { s.contexts[c] = !!patch.contexts[c]; });
    else s[k] = patch[k];
  });
  localStorage.setItem(KEY, JSON.stringify(s));
  return s;
}

function getJson(key, def) {
  try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : def; } catch (e) { return def; }
}
function setJson(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {} }

module.exports = { get: get, set: set, DEFAULTS: DEFAULTS, getJson: getJson, setJson: setJson };
