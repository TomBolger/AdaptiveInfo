// The AI agent: your own Gemini API key (BYO-API). Called when the context changes or content
// goes stale, never on every heartbeat. It writes card *content*; it never positions anything.
var net = require('./net');
var store = require('./store');
var busy = require('./busy');

// Every call to the model shows the watch's "thinking" dots until it answers.
function post(url, body, opts) { return busy.track(net.postJson(url, body, opts)); }

var USAGE_KEY = 'ai.agent.usage';
var CACHE_KEY = 'ai.agent.cache';
var ICONS = ['spark', 'calendar', 'sun', 'cloud', 'rain', 'snow', 'run', 'walk', 'car', 'mountain', 'fork', 'briefcase', 'home', 'pin', 'alert', 'lift', 'clock', 'wind'];

var SYSTEM = [
  'You write cards for a smartwatch face that adapts to what its wearer is doing right now.',
  'Cards are glanceable: a title of at most 24 characters and a body of at most 110 characters.',
  'Be specific and practical. No greetings, no filler, no emoji, no markdown.',
  'Reply with JSON only: {"cards":[{"title":"...","body":"...","icon":"<one of ' + ICONS.join('|') + '>","size":"S|M|L"}]}',
  'Return at most 2 cards. If you have nothing genuinely useful, return {"cards":[]}.'
].join(' ');

function today() { var d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }

function budgetLeft() {
  var u = store.getJson(USAGE_KEY, { day: '', n: 0 });
  if (u.day !== today()) u = { day: today(), n: 0 };
  return (store.get().agentDailyLimit || 60) - u.n;
}

function spend() {
  var u = store.getJson(USAGE_KEY, { day: '', n: 0 });
  if (u.day !== today()) u = { day: today(), n: 0 };
  u.n++;
  store.setJson(USAGE_KEY, u);
  return u.n;
}

function usage() {
  var u = store.getJson(USAGE_KEY, { day: '', n: 0 });
  return u.day === today() ? u.n : 0;
}

function extractJson(text) {
  if (!text) return null;
  var start = text.indexOf('{'), end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)); } catch (e) { return null; }
}

function validate(obj) {
  if (!obj || !Array.isArray(obj.cards)) return [];
  return obj.cards.filter(function (c) { return c && c.title && c.body; }).slice(0, 2).map(function (c) {
    return {
      title: String(c.title).slice(0, 31),
      body: String(c.body).slice(0, 127),
      icon: ICONS.indexOf(String(c.icon || '').toLowerCase()) >= 0 ? String(c.icon).toLowerCase() : 'spark',
      size: c.size === 'S' || c.size === 'L' ? c.size : 'M'
    };
  });
}

// Any JSON answer under a system prompt; counts against the daily budget.
function ask(system, prompt, opts) {
  var s = store.get();
  if (!s.geminiKey) return Promise.reject(new Error('no Gemini key'));
  if (budgetLeft() <= 0) return Promise.reject(new Error('daily agent limit reached'));
  var body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.4, maxOutputTokens: (opts && opts.maxTokens) || 700 }
  };
  if (opts && opts.search) body.tools = [{ google_search: {} }];
  var model = (s.geminiModel || 'gemini-3.1-flash-lite').replace(/\s+/g, '');
  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
  spend();
  return post(url, body, { headers: { 'x-goog-api-key': s.geminiKey }, timeoutMs: 30000 }).then(function (r) {
    var parts = (r.candidates && r.candidates[0] && r.candidates[0].content && r.candidates[0].content.parts) || [];
    var text = parts.map(function (p) { return p.text || ''; }).join('');
    return extractJson(text);
  });
}

// One turn with function calling. contents: Gemini API contents so far. Resolves the model's
// content ({role, parts}), which may hold functionCall parts; send it back verbatim (Gemini 3
// needs its thought signatures returned).
function turn(system, contents, declarations, opts) {
  var s = store.get();
  if (!s.geminiKey) return Promise.reject(new Error('no Gemini key'));
  if (budgetLeft() <= 0) return Promise.reject(new Error('daily agent limit reached'));
  var body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: contents,
    generationConfig: { temperature: 0.4, maxOutputTokens: (opts && opts.maxTokens) || 700 }
  };
  if (declarations && declarations.length) body.tools = [{ functionDeclarations: declarations }];
  var model = (s.geminiModel || 'gemini-3.1-flash-lite').replace(/\s+/g, '');
  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
  spend();
  return post(url, body, { headers: { 'x-goog-api-key': s.geminiKey }, timeoutMs: 30000 }).then(function (r) {
    var c = r.candidates && r.candidates[0] && r.candidates[0].content;
    return c && c.parts ? { role: 'model', parts: c.parts } : { role: 'model', parts: [] };
  });
}

function call(prompt, opts) {
  return ask(SYSTEM, prompt, opts).then(validate);
}

// key: what this content is about (e.g. "venue:node/123"); ttlMin: how long it stays good.
function cards(key, prompt, opts) {
  var cache = store.getJson(CACHE_KEY, {});
  var hit = cache[key];
  if (hit && hit.until > Date.now()) return Promise.resolve(hit.cards);
  if (budgetLeft() <= 0) return Promise.reject(new Error('daily agent limit reached'));
  return call(prompt, opts).then(function (list) {
    cache = store.getJson(CACHE_KEY, {});
    // keep the cache small
    var keys = Object.keys(cache);
    if (keys.length > 30) keys.sort(function (a, b) { return cache[a].until - cache[b].until; }).slice(0, keys.length - 30).forEach(function (k) { delete cache[k]; });
    cache[key] = { until: Date.now() + ((opts && opts.ttlMin) || 120) * 60000, cards: list };
    store.setJson(CACHE_KEY, cache);
    return list;
  });
}

function test() {
  return call('Say hello as one card titled "Agent ready" with a 6-word body.', {});
}

module.exports = { ask: ask, turn: turn, cards: cards, test: test, usage: usage, budgetLeft: budgetLeft, validate: validate, extractJson: extractJson };
