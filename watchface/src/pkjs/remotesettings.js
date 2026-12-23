// The face's settings in Billy Companion's own tab (docs/SETTINGS-SYNC.md). The face stays the owner:
// it describes its settings (SCHEMA), checks every change Billy sends and applies it exactly as its
// own settings page does. Billy only ever sees what's in SCHEMA: no keys, tokens, sign-ins, cookies or
// connector links, and anything not in SCHEMA is refused. Messages go through companion.js (kind 6).

var store = require('./store');

// The face's own settings page (config.html), section by section, with only what a plain toggle,
// choice, number or text box can show. Left out: colours, the three widgets, card kinds and their
// scores, situations, places, About you, models, the battery's own mix, and every key and sign-in.
var SCHEMA = { title: 'AdaptiveInfo', sections: [
  { title: 'Clock', items: [
    { key: 'clockFont', type: 'choice', label: 'Typeface', options: [['leco', 'LECO'], ['sans', 'Sans (Figtree)'], ['serif', 'Serif (EB Garamond)']] },
    { key: 'hoursBold', type: 'toggle', label: 'Bold hours' },
    { key: 'minutesBold', type: 'toggle', label: 'Bold minutes' },
    { key: 'hourFormat', type: 'choice', label: 'Hours', options: [['watch', 'As the watch is set'], ['12', '12-hour'], ['24', '24-hour']] },
    { key: 'ampm', type: 'toggle', label: 'AM / PM (12-hour)', if: { key: 'hourFormat', in: ['watch', '12'] } },
    { key: 'leadingZero', type: 'toggle', label: 'Leading zero (09)' },
    { key: 'clockAlign', type: 'choice', label: 'Line up', options: [['right', 'Right, against the rail'], ['center', 'Centred']] },
    { key: 'anim', type: 'toggle', label: 'Animations' }
  ] },
  { title: 'With no cards', help: 'Colours and widgets are on the face\'s own settings page.', items: [
    { key: 'statusIcons', type: 'toggle', label: 'Show when the phone is away or quiet time is on' },
    { key: 'restfulSleep', type: 'toggle', label: 'Sleep widget counts restful sleep only' },
    { key: 'worldName', type: 'text', label: 'World clock label', max: 7 },
    { key: 'worldZone', type: 'text', label: 'World clock time zone', help: 'e.g. Europe/London', max: 40 },
    { key: 'worldOffset', type: 'number', label: 'Or hours from UTC', min: -12, max: 14, step: 0.5, unit: 'h' }
  ] },
  { title: 'Cards', items: [
    { key: 'idleCards', type: 'choice', label: 'With nothing to show', options: [['none', 'Just the time'], ['weather', 'Weather'], ['next', 'Next event'], ['both', 'Weather + next event']] },
    { key: 'signals', type: 'toggle', label: 'Where you are and what\'s coming', help: 'Tides, exchange rates abroad, rain soon, air quality, your parked car' },
    { key: 'feed', type: 'toggle', label: 'Ideas picked for you', help: 'Recipes, places, a next step for a project: only today' },
    { key: 'stepGoal', type: 'number', label: 'Daily step goal', min: 1000, max: 50000, step: 500, unit: 'steps' },
    { key: 'runLoopKm', type: 'number', label: 'Running loop length', min: 1, max: 42, step: 1, unit: 'km' },
    { key: 'units', type: 'choice', label: 'Units', options: [['auto', 'Automatic'], ['imperial', 'Imperial'], ['metric', 'Metric']] },
    { key: 'workStart', type: 'number', label: 'Work starts', min: 0, max: 23, step: 1, unit: 'h' },
    { key: 'workEnd', type: 'number', label: 'Work ends', min: 1, max: 24, step: 1, unit: 'h' }
  ] },
  { title: 'Driving', items: [
    { key: 'driveMode', type: 'toggle', label: 'Driving mode', help: 'The map and directions take the screen while you drive. Off: your cards stay' }
  ] },
  { title: 'Shake menu and buzzes', items: [
    { key: 'shakeMenu', type: 'toggle', label: 'Shake menu', help: 'Off: a shake only lights the watch' },
    { key: 'vibe', type: 'toggle', label: 'Buzz when you choose', if: { key: 'shakeMenu', eq: true } },
    { key: 'voiceOn', type: 'toggle', label: 'Offer Dictate', if: { key: 'shakeMenu', eq: true }, help: 'Speak, then pause: it sends by itself' },
    { key: 'btVibe', type: 'toggle', label: 'Buzz when the phone disconnects' },
    { key: 'hourlyVibe', type: 'choice', label: 'Chime', options: [['off', 'Off'], ['hour', 'Every hour'], ['half', 'Every half hour']] }
  ] },
  { title: 'Battery', help: 'How often the watch and phone wake up', items: [
    { key: 'battery', type: 'choice', label: 'Battery', options: [['saver', 'Saver'], ['normal', 'Normal'], ['aggressive', 'Aggressive'], ['custom', 'Custom']] },
    { type: 'note', text: 'Custom is your own mix, set on the face\'s own settings page.' }
  ] },
  { title: 'AI and models', items: [
    { key: 'apiSource', type: 'choice', label: 'Google services', options: [['auto', 'Auto'], ['hub', 'Watch Hub'], ['own', 'My own keys']] },
    { key: 'agentProvider', type: 'choice', label: 'Who', help: 'Only one you have a key or sign-in for can answer',
      options: [['auto', 'Automatic'], ['mygemini', 'Your Gemini account (signed in)'], ['claude', 'Claude (Anthropic)'], ['openai', 'ChatGPT (OpenAI)'], ['gemini', 'Gemini API (Google)'], ['hub', 'Watch Hub (hosted)']] },
    { key: 'gatherPace', type: 'choice', label: 'AI usage', help: 'More gets news onto your watch sooner; less costs less',
      options: [['light', 'Less'], ['normal', 'Normal'], ['often', 'More']] },
    { key: 'composer', type: 'toggle', label: 'Your AI scores and words the cards', help: 'Off: the rules\' own scores and words' },
    { key: 'agentDailyLimit', type: 'number', label: 'Max AI calls per day', min: 0, max: 500, step: 1 }
  ] },
  { title: 'Your Gemini account', items: [
    { key: 'myGemini', type: 'toggle', label: 'Use my Gemini account (pasted cookies)', help: 'Not needed when Billy shares your Gemini with the face' },
    { key: 'aiAccountFirst', type: 'toggle', label: 'Write the cards with it first (free)', help: 'Your API key or Watch Hub only when it can\'t' },
    { key: 'myGeminiChats', type: 'choice', label: 'Its chats in your Gemini history', if: { key: 'myGemini', eq: true },
      options: [['delete', 'Delete after each answer'], ['temporary', 'Temporary chats'], ['keep', 'Keep them']] }
  ] },
  { title: 'Connector for ChatGPT or Claude', help: 'Links are made on the face\'s own settings page.', items: [
    { key: 'relayOn', type: 'toggle', label: 'Use the connector' },
    { key: 'relayShare', type: 'toggle', label: 'Also tell it roughly where I am and what I\'m doing' }
  ] },
  { title: 'Troubleshooting', items: [
    { key: 'demo', type: 'toggle', label: 'Demo mode', help: 'Cycles every situation with made-up data' }
  ] }
] };

var ITEMS = {};   // key -> its schema item
SCHEMA.sections.forEach(function (sec) { sec.items.forEach(function (it) { if (it.key && it.type !== 'note') ITEMS[it.key] = it; }); });
var KEYS = Object.keys(ITEMS).sort();

// FNV-1a over the UTF-16 code units, as 8 hex digits: stable, and the same on any JS engine.
function hash(text) {
  var h = 0x811c9dc5;
  for (var i = 0; i < text.length; i++) {
    h = (h ^ text.charCodeAt(i)) >>> 0;
    h = (h + (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24)) >>> 0;   // h * 16777619, mod 2^32
  }
  return ('0000000' + h.toString(16)).slice(-8);
}

// Changes whenever SCHEMA does (the number is for changes in meaning that keep the same JSON).
var sv = '1.' + hash(JSON.stringify(SCHEMA));

function values() {
  var s = store.get(), out = {};
  KEYS.forEach(function (k) { out[k] = s[k] !== undefined ? s[k] : store.DEFAULTS[k]; });
  return out;
}
function vhOf(v) { return hash(JSON.stringify(v, Object.keys(v).sort())); }
function vh() { return vhOf(values()); }

// One value from Billy: what to store, or undefined when it isn't valid for that key.
function check(key, v) {
  var it = Object.prototype.hasOwnProperty.call(ITEMS, key) ? ITEMS[key] : null;
  if (!it) return undefined;
  if (it.type === 'toggle') return typeof v === 'boolean' ? v : undefined;
  if (it.type === 'choice') {
    if (typeof v !== 'string' && typeof v !== 'number') return undefined;
    for (var i = 0; i < it.options.length; i++) if (String(it.options[i][0]) === String(v)) return it.options[i][0];
    return undefined;
  }
  if (it.type === 'number') {
    if (typeof v !== 'number' || !isFinite(v) || v < it.min || v > it.max) return undefined;
    var step = it.step || 1, n = it.min + Math.round((v - it.min) / step) * step;
    n = Math.round(n * 1e6) / 1e6;   // 0.1 + 0.2: no float crumbs in settings
    return Math.min(it.max, Math.max(it.min, n));
  }
  if (it.type === 'text') return typeof v === 'string' ? v.trim().slice(0, it.max || 200) : undefined;
  return undefined;
}

// How a change takes effect: set by the face to the code its own settings page saves with.
var apply = function (patch) { store.set(patch); };
function init(applyFn) { if (applyFn) apply = applyFn; }

function reply(withSchema) {
  var v = values(), r = { t: 'settings', sv: sv, vh: vhOf(v), values: v };
  if (withSchema) r.schema = SCHEMA;
  return r;
}

function hi() { return { t: 'hi', sv: sv, vh: vh() }; }

// A message from Billy. Returns the answer to send back, or null for anything else.
function handle(msg) {
  if (!msg || typeof msg !== 'object') return null;
  if (msg.t === 'get') return reply(msg.have !== sv);
  if (msg.t === 'set') {
    var want = msg.values && typeof msg.values === 'object' && !Array.isArray(msg.values) ? msg.values : {};
    var patch = {}, ok = [], bad = [];
    Object.keys(want).forEach(function (k) {
      var v = check(k, want[k]);
      if (v === undefined) bad.push(k); else { patch[k] = v; ok.push(k); }
    });
    if (ok.length) apply(patch);
    var r = reply(false);
    r.ok = ok; r.bad = bad;
    return r;
  }
  return null;
}

module.exports = { SCHEMA: SCHEMA, sv: sv, values: values, vh: vh, handle: handle, hi: hi, settings: function () { return reply(false); },
  init: init, check: check, _hash: hash };
