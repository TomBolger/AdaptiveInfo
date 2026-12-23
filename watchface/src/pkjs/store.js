// Settings and small persistent state in localStorage (shared with nothing else; per-app).

var KEY = 'ai.settings.v1';

var DEFAULTS = {
  anim: true,
  vibe: true,
  // clock
  clockFont: 'leco',       // leco | sans | serif
  hoursBold: true,
  minutesBold: true,
  leadingZero: false,
  hourFormat: 'watch',     // watch | 12 | 24
  ampm: true,
  clockAlign: 'right',     // right | center
  hourColor: '',           // '#RRGGBB' from the Pebble palette; '' = text colour
  minuteColor: '',
  bgColor: '#FFFFFF',
  railColor: '',           // '' = follow the context
  // with no cards
  widgets: ['weather', 'date', 'battery'],
  statusIcons: true,
  worldName: '',
  worldZone: '',           // IANA zone, e.g. Europe/London
  worldOffset: 0,          // hours from UTC, used when the zone can't be resolved
  // buzzes
  btVibe: true,
  hourlyVibe: 'off',       // off | hour | half
  restfulSleep: false,
  dbl: 'auto',             // auto | always | never  (double-shake to open the menu)
  units: 'auto',           // auto | metric | imperial
  idleCards: 'none',       // none | weather | next | both
  feed: true,              // ideas picked for you in quiet moments (Gather's life pass, ideas.js)
  signals: true,           // cards about where you are and what's coming (signals.js)
  stepGoal: 8000,
  home: null,              // {lat, lon}
  work: null,
  workStart: 8,
  workEnd: 18,
  contexts: { desk: true, run: true, walk: true, ski: true, venue: true, sleep: true },
  geminiKey: '',
  geminiModel: '',         // '' = the newest full Flash your key offers (agent.js geminiModel)
  modelsV: 2,              // settings saved before v2 hold the old default, Flash-Lite: see load()
  agentProvider: 'auto',   // auto | mygemini | gemini | claude | openai: who checks in and writes the cards
  gatherPace: 'normal',    // AI usage (settings): often | normal | light. Paces Gather (knowledge.js PASSES), screen plans and wording (index.js)
  claudeKey: '',
  claudeModel: 'claude-opus-5-5',
  openaiKey: '',
  openaiModel: 'gpt-6.2-sol',
  claudeQuickModel: 'claude-haiku-5-5',  // the shake menu's questions: fast; '' = the main model
  openaiQuickModel: '',    // e.g. a mini model; '' = the main model at low effort
  shakeMenu: true,         // two shakes open the menu; off: a shake only lights the watch
  driveMode: true,         // the driving map and directions take the screen while you drive
  voiceOn: true,           // "Dictate" in the shake menu (dictation, where the watch has a microphone)
  agentDailyLimit: 120,
  composer: true,          // your AI lays out the screen (composer.js); off: the rules do
  relayOn: true,           // use the connector (relay) when one is set up; off: ask your Gemini account instead
  graphhopperKey: '',
  apiSource: 'auto',       // Google services: auto (own keys, else Watch Hub) | hub (Watch Hub) | own (own keys only)
  mapsKey: '',             // Google Maps Platform (Routes + Geocoding): traffic on trip cards
  places: '',              // 'Name: address' per line
  profile: '',             // 'About you' for the planner and the AI, up to PROFILE_MAX characters
  ratings: {},             // your score for each type of card, -10..+10 (ratings.js); 0 when absent
  myGemini: false,         // link to your own Gemini account (unofficial, see mygemini.js)
  aiAccountFirst: true,    // the face's background writing asks your Gemini account first (free); the API is the fallback
  myGeminiChats: 'delete', // the chats its questions start: 'delete' after each answer, 'temporary', or 'keep'
  myGeminiCookies: '',     // pasted gemini.google.com cookies; never shown back in settings
  runLoopKm: 5,
  battery: 'normal',       // saver | normal | aggressive | custom (power.js)
  power: {},               // custom: each of power.js's knobs
  relayUrl: 'https://adaptiveinfo-relay.tombolger.workers.dev',  // the AdaptiveInfo relay (knowledge.js): where your assistant's knowledge arrives
  relayShare: false,       // also tell the relay roughly where you are and what you're doing, for your assistant
  demo: false
};

function clone(o) { return JSON.parse(JSON.stringify(o)); }

function load() {
  var s = clone(DEFAULTS);
  try {
    var saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    if (saved.theme === 'dark' && !saved.bgColor) saved.bgColor = '#000000';
    // Before v2 every saved settings held the default 'gemini-3.1-flash-lite', Google's smallest model,
    // which wrote weak cards and made things up. That default becomes automatic once.
    if ((saved.modelsV || 0) < 2) { if (saved.geminiModel === 'gemini-3.1-flash-lite') saved.geminiModel = ''; saved.modelsV = 2; }
    // Before Gather one interval ruled every check-in; it becomes a pace once.
    if (saved.gatherPace == null && saved.checkinMin != null) {
      var m = Number(saved.checkinMin);
      saved.gatherPace = m <= 20 ? 'often' : m >= 60 ? 'light' : 'normal';
    }
    delete saved.checkinMin;
    // Driving was one of the situations; it's its own setting now.
    if (saved.contexts && saved.contexts.drive === false && saved.driveMode == null) saved.driveMode = false;
    if (saved.contexts) delete saved.contexts.drive;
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

var PROFILE_MAX = 4000;

module.exports = { PROFILE_MAX: PROFILE_MAX, get: get, set: set, DEFAULTS: DEFAULTS, getJson: getJson, setJson: setJson };
