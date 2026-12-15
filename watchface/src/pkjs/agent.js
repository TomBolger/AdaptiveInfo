// The AI agent: your own Gemini, Claude or OpenAI API key (BYO-API). Called when the context changes or content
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
  return (store.get().agentDailyLimit || 120) - u.n;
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

// ---- Which AI: your own key for Gemini, Claude or ChatGPT (OpenAI). ----
// agentProvider 'auto' (or a choice whose key is missing) uses the first key you added, in this order.
var ORDER = ['gemini', 'claude', 'openai'];
var NAMES = { gemini: 'Gemini', claude: 'Claude', openai: 'ChatGPT' };
var KEYS = { gemini: 'geminiKey', claude: 'claudeKey', openai: 'openaiKey' };

function provider() {
  var s = store.get(), want = s.agentProvider;
  if (want && KEYS[want] && s[KEYS[want]]) return want;
  for (var i = 0; i < ORDER.length; i++) if (s[KEYS[ORDER[i]]]) return ORDER[i];
  return null;
}
function ready() { return !!provider(); }
function name() { var p = provider(); return p ? NAMES[p] : null; }

function textOf(parts) { return (parts || []).map(function (p) { return p.text || ''; }).join(''); }

// The provider's own error message ("invalid x-api-key", "model not found") beats "HTTP 400".
function apiPost(who, url, body, headers, timeoutMs) {
  headers['Content-Type'] = 'application/json';
  return busy.track(net.request('POST', url, { headers: headers, body: JSON.stringify(body), timeoutMs: timeoutMs, full: true, retry: 1 })).then(function (r) {
    var j = null;
    try { j = JSON.parse(r.text); } catch (e) {}
    if (r.status >= 200 && r.status < 300 && j) return j;
    var msg = j && j.error && (j.error.message || j.error.type);
    throw new Error(who + ': ' + (msg ? String(msg).slice(0, 120) : 'HTTP ' + r.status));
  });
}

// Gemini's function declarations use OBJECT/STRING; JSON Schema wants object/string.
function schema(o) {
  if (Array.isArray(o)) return o.map(schema);
  if (!o || typeof o !== 'object') return o;
  var out = {};
  Object.keys(o).forEach(function (k) { out[k] = k === 'type' && typeof o[k] === 'string' ? o[k].toLowerCase() : schema(o[k]); });
  return out;
}

// The Gemini model: yours if you picked one in settings, else the newest full Flash model your key
// offers (not Lite; a stable release beats a preview of the same version), looked up once a day. Until that list
// arrives, the last one picked, or Flash-Lite on a first run.
var GEM_AUTO = 'ai.geminiAuto', FALLBACK_GEMINI = 'gemini-3.1-flash-lite';
function pickGemini(list) {
  var best = null;
  (list || []).forEach(function (m) {
    var id = String(m.id || m), v = /^gemini-(\d+(?:\.\d+)?)-flash(-[a-z0-9.-]+)?$/.exec(id);
    if (!v || /lite|image|tts|audio|live|thinking|8b/.test(id)) return;
    var rank = Number(v[1]) * 10 + (v[2] && /preview|exp/.test(v[2]) ? 0 : 1) - (v[2] && !/preview|exp/.test(v[2]) ? 0.5 : 0);
    if (!best || rank > best.rank) best = { id: id, rank: rank };
  });
  return best ? best.id : null;
}
function geminiModel() {
  var s = store.get();
  if (s.geminiModel) return String(s.geminiModel).replace(/\s+/g, '');
  var hit = store.getJson(GEM_AUTO, null);
  if ((!hit || Date.now() - hit.at > 86400000) && !geminiModel.asking && s.geminiKey) {
    geminiModel.asking = true;
    models('gemini').then(function (list) {
      var id = pickGemini(list);
      if (id) store.setJson(GEM_AUTO, { at: Date.now(), id: id });
    }, function () {}).then(function () { geminiModel.asking = false; });
  }
  return hit && hit.id || FALLBACK_GEMINI;
}
// Which model each part uses now, for settings and the debug build.
function using() {
  var p = provider(), s = store.get();
  if (!p) return null;
  if (p === 'gemini') return { who: 'Gemini', main: geminiModel(), quick: geminiModel(), picked: !!s.geminiModel };
  if (p === 'claude') return { who: 'Claude', main: s.claudeModel || 'claude-opus-5-5', quick: s.claudeQuickModel || s.claudeModel || 'claude-opus-5-5' };
  return { who: 'ChatGPT', main: s.openaiModel || 'gpt-6.2-sol', quick: s.openaiQuickModel || s.openaiModel || 'gpt-6.2-sol' };
}

// -- Gemini (streamGenerateContent). Contents in Gemini's own format are the common currency here.
// Streamed, with thinking summaries on: the phone app drops a request that hears nothing for about
// 10 seconds, and a whole answer at once is silence until the model has thought and written it all.
function thinks(model) { return /^gemini-(2\.5|[3-9])/.test(model); }
var THINKING_ROOM = 8192;

// The streamed chunks ("data: {...}" lines, or one JSON reply) as one answer's parts: the words
// joined, thoughts left out, function calls and thought signatures kept as they came.
function geminiParts(text) {
  var chunks = [], t = String(text || '').trim();
  if (/^data:/m.test(t)) {
    t.split('\n').forEach(function (line) {
      if (line.indexOf('data:') !== 0) return;
      try { chunks.push(JSON.parse(line.slice(5))); } catch (e) {}
    });
  } else {
    try { var j = JSON.parse(t); chunks = Array.isArray(j) ? j : [j]; } catch (e) {}
  }
  var parts = [];
  Object.defineProperty(parts, 'finish', { value: '', writable: true, enumerable: false });   // why it stopped, not a part
  chunks.forEach(function (ch) {
    if (ch && ch.error) throw new Error('Gemini: ' + String(ch.error.message || ch.error.status || 'error').slice(0, 120));
    var cand = ch && ch.candidates && ch.candidates[0], c = cand && cand.content;
    if (cand && cand.finishReason) parts.finish = cand.finishReason;
    ((c && c.parts) || []).forEach(function (p) {
      if (p.thought) return;
      var last = parts[parts.length - 1];
      if (p.text != null && !p.functionCall && last && last.text != null && !last.functionCall) {
        last.text += p.text;
        if (p.thoughtSignature) last.thoughtSignature = p.thoughtSignature;
      } else parts.push(Object.assign({}, p));
    });
  });
  return parts;
}

function gemini(system, contents, declarations, opts) {
  var s = store.get(), model = geminiModel();
  var body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: contents,
    generationConfig: { temperature: 0.4, maxOutputTokens: opts.maxTokens || 700 }
  };
  // A Gemini model that thinks counts its thinking against maxOutputTokens: the limits here are for
  // the answer, so thinking gets its own room on top, or the answer is cut off mid-list.
  if (thinks(model)) {
    body.generationConfig.thinkingConfig = { includeThoughts: true };
    body.generationConfig.maxOutputTokens += THINKING_ROOM;
  }
  var tools = [];
  if (opts.search) tools.push({ google_search: {} });
  if (declarations && declarations.length) tools.push({ functionDeclarations: declarations });
  if (tools.length) body.tools = tools;
  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':streamGenerateContent?alt=sse';
  if (!opts.uncounted) spend();
  return busy.track(net.request('POST', url, { headers: { 'x-goog-api-key': s.geminiKey, 'Content-Type': 'application/json' },
                                               body: JSON.stringify(body), timeoutMs: opts.timeoutMs || 60000, full: true, retry: 1 }))
    .then(function (r) {
      if (r.status < 200 || r.status >= 300) {
        var j = null;
        try { j = JSON.parse(r.text); } catch (e) {}
        if (Array.isArray(j)) j = j[0];
        var msg = j && j.error && (j.error.message || j.error.status);
        throw new Error('Gemini: ' + (msg ? String(msg).slice(0, 120) : 'HTTP ' + r.status));
      }
      var parts = geminiParts(r.text);
      return { role: 'model', parts: parts, finish: parts.finish };
    });
}

// -- Claude (Messages API, raw HTTP: PKJS can't load the SDK and this face has no dependencies).
var CLAUDE_FALLBACKS = /^claude-(fable-5-[12]|opus-5(-5)?|sonnet-5-5)$/;   // models that take server-side refusal fallbacks

function claudeMessages(contents) {
  return contents.map(function (c) {
    if (c.role === 'model') {
      if (c.raw && c.raw.provider === 'claude') return { role: 'assistant', content: c.raw.content };   // unchanged, thinking included
      return { role: 'assistant', content: (c.parts || []).map(function (p) {
        return p.functionCall ? { type: 'tool_use', id: p.functionCall.id, name: p.functionCall.name, input: p.functionCall.args || {} }
                              : { type: 'text', text: p.text || '' };
      }) };
    }
    var blocks = (c.parts || []).map(function (p) {
      return p.functionResponse ? { type: 'tool_result', tool_use_id: p.functionResponse.id, content: JSON.stringify(p.functionResponse.response) }
                                : { type: 'text', text: p.text || '' };
    });
    return { role: 'user', content: blocks.length === 1 && blocks[0].type === 'text' ? blocks[0].text : blocks };
  });
}

function claude(system, contents, declarations, opts) {
  var s = store.get();
  var model = ((opts.quick && s.claudeQuickModel) || s.claudeModel || 'claude-opus-5-5').replace(/\s+/g, '');
  var body = {
    model: model,
    max_tokens: opts.quick ? 4000 : 16000,   // a ceiling; it thinks a little, then writes a short answer
    system: system,
    messages: claudeMessages(contents),
    output_config: { effort: 'low' }         // short glanceable cards; effort sets how much it thinks
  };
  // The shake menu is waited on at the wrist: a Haiku answers fastest with no thinking at all.
  if (opts.quick && /^claude-haiku-/.test(model)) body.thinking = { type: 'disabled' };
  var tools = [];
  if (opts.search) tools.push({ type: 'web_search_20260318', name: 'web_search', max_uses: 3 });
  (declarations || []).forEach(function (d) {
    tools.push({ name: d.name, description: d.description, input_schema: schema(d.parameters) });
  });
  if (tools.length) body.tools = tools;
  var headers = {
    'x-api-key': s.claudeKey,
    'anthropic-version': '2026-10-21',
    'anthropic-dangerous-direct-browser-access': 'true'   // your own key, called from your own phone
  };
  if (CLAUDE_FALLBACKS.test(model)) {
    headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
    body.fallbacks = 'default';     // if it declines, the API retries on another model in the same call
  }
  function send(n) {
    if (!opts.uncounted) spend();
    return apiPost('Claude', 'https://api.anthropic.com/v1/messages', body, Object.assign({}, headers), opts.timeoutMs || 90000).then(function (r) {
      if (r.stop_reason === 'refusal') throw new Error('Claude declined to answer');
      // A long web search can pause the turn; send it back and it carries on.
      if (r.stop_reason === 'pause_turn' && n < 2) {
        body.messages = body.messages.concat([{ role: 'assistant', content: r.content }]);
        return send(n + 1);
      }
      var parts = [];
      (r.content || []).forEach(function (b) {
        if (b.type === 'text') parts.push({ text: b.text });
        else if (b.type === 'tool_use') parts.push({ functionCall: { id: b.id, name: b.name, args: b.input || {} } });
      });
      return { role: 'model', parts: parts, raw: { provider: 'claude', content: r.content } };
    });
  }
  return send(0);
}

// -- ChatGPT (OpenAI Responses API).
function openaiInput(contents) {
  var items = [];
  contents.forEach(function (c) {
    if (c.role === 'model') {
      if (c.raw && c.raw.provider === 'openai') { items = items.concat(c.raw.output); return; }
      (c.parts || []).forEach(function (p) {
        if (p.functionCall) items.push({ type: 'function_call', call_id: p.functionCall.id, name: p.functionCall.name, arguments: JSON.stringify(p.functionCall.args || {}) });
        else if (p.text) items.push({ role: 'assistant', content: p.text });
      });
      return;
    }
    (c.parts || []).forEach(function (p) {
      if (p.functionResponse) items.push({ type: 'function_call_output', call_id: p.functionResponse.id, output: JSON.stringify(p.functionResponse.response) });
      else if (p.text) items.push({ role: 'user', content: p.text });
    });
  });
  return items;
}

function openai(system, contents, declarations, opts) {
  var s = store.get();
  var body = {
    model: ((opts.quick && s.openaiQuickModel) || s.openaiModel || 'gpt-6.2-sol').replace(/\s+/g, ''),
    instructions: system,
    input: openaiInput(contents),
    max_output_tokens: opts.quick ? 4000 : 16000,
    reasoning: { effort: 'low' }
  };
  var tools = [];
  if (opts.search) tools.push({ type: 'web_search' });
  (declarations || []).forEach(function (d) {
    tools.push({ type: 'function', name: d.name, description: d.description, parameters: schema(d.parameters) });
  });
  if (tools.length) body.tools = tools;
  if (!opts.uncounted) spend();
  return apiPost('ChatGPT', 'https://api.openai.com/v1/responses', body, { Authorization: 'Bearer ' + s.openaiKey }, opts.timeoutMs || 90000).then(function (r) {
    var parts = [];
    (r.output || []).forEach(function (o) {
      if (o.type === 'message') (o.content || []).forEach(function (c) {
        if (c.type === 'output_text') parts.push({ text: c.text });
        else if (c.type === 'refusal') parts.push({ text: '' });
      });
      else if (o.type === 'function_call') {
        var args = {};
        try { args = JSON.parse(o.arguments || '{}'); } catch (e) {}
        parts.push({ functionCall: { id: o.call_id, name: o.name, args: args } });
      }
    });
    return { role: 'model', parts: parts, raw: { provider: 'openai', output: r.output || [] } };
  });
}

var IMPL = { gemini: gemini, claude: claude, openai: openai };

// One turn with function calling. contents: the conversation so far in Gemini's format
// ({role:'user'|'model', parts:[{text}|{functionCall:{id,name,args}}|{functionResponse:{id,name,response}}]}).
// Resolves the model's content in that format; push it back verbatim. For Claude and ChatGPT it
// also carries the provider's own reply (raw), which goes back unchanged on the next turn.
// opts.uncounted: not against the daily budget (the layout lab's debug build only).
// opts.quick: the fast model you chose for the shake menu (Claude and ChatGPT; Gemini's usual model is
// already quick), retried once on your main model if the quick one fails.
function turn(system, contents, declarations, opts) {
  var p = provider();
  opts = opts || {};
  if (!p) return Promise.reject(new Error('no AI key'));
  if (!opts.uncounted && budgetLeft() <= 0) return Promise.reject(new Error('daily agent limit reached'));
  var s = store.get(), quickModel = p === 'claude' ? s.claudeQuickModel : p === 'openai' ? s.openaiQuickModel : '';
  if (!opts.quick || !quickModel) return IMPL[p](system, contents, declarations, Object.assign({}, opts, { quick: false }));
  return IMPL[p](system, contents, declarations, opts).catch(function (e) {
    if (/limit reached/.test(e.message)) throw e;
    return IMPL[p](system, contents, declarations, Object.assign({}, opts, { quick: false }));
  });
}

// Any JSON answer under a system prompt; counts against the daily budget.
// Resolves the answer's JSON, or null. An answer cut off at the token limit says so instead.
function ask(system, prompt, opts) {
  return turn(system, [{ role: 'user', parts: [{ text: prompt }] }], [], opts).then(function (c) {
    var j = extractJson(textOf(c.parts));
    if (!j && /MAX_TOKENS/.test(c.finish || '')) throw new Error('The answer was cut off at its length limit.');
    return j;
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

// ---- The models each company offers you, listed live from its API with your key (for settings) ----
var modelCache = {};
var NOT_CHAT = /audio|realtime|tts|transcribe|image|embedding|moderation|search|dall|whisper|babbage|davinci|instruct|computer|codex/i;
function models(who) {
  var s = store.get(), hit = modelCache[who];
  if (hit && Date.now() - hit.at < 3600000) return Promise.resolve(hit.list);
  var get = function (url, headers) {
    return net.request('GET', url, { headers: headers, timeoutMs: 15000, full: true }).then(function (r) {
      var j = null;
      try { j = JSON.parse(r.text); } catch (e) {}
      if (r.status >= 200 && r.status < 300 && j) return j;
      throw new Error(NAMES[who] + ': ' + (j && j.error && j.error.message ? String(j.error.message).slice(0, 120) : 'HTTP ' + r.status));
    });
  };
  var p;
  if (who === 'claude' && s.claudeKey) {
    p = get('https://api.anthropic.com/v1/models?limit=100', { 'x-api-key': s.claudeKey, 'anthropic-version': '2026-10-21',
                                                               'anthropic-dangerous-direct-browser-access': 'true' })
      .then(function (j) { return (j.data || []).map(function (m) { return { id: m.id, name: m.display_name || m.id }; }); });
  } else if (who === 'openai' && s.openaiKey) {
    p = get('https://api.openai.com/v1/models', { Authorization: 'Bearer ' + s.openaiKey }).then(function (j) {
      return (j.data || []).filter(function (m) { return /^(gpt|o\d|chatgpt)/.test(m.id) && !NOT_CHAT.test(m.id); })
        .sort(function (a, b) { return (b.created || 0) - (a.created || 0); }).map(function (m) { return { id: m.id, name: m.id }; });
    });
  } else if (who === 'gemini' && s.geminiKey) {
    p = get('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { 'x-goog-api-key': s.geminiKey }).then(function (j) {
      return (j.models || []).filter(function (m) {
        return (m.supportedGenerationMethods || []).indexOf('generateContent') >= 0 && !NOT_CHAT.test(m.name);
      }).map(function (m) { return { id: String(m.name).replace(/^models\//, ''), name: m.displayName || m.name }; });
    });
  } else return Promise.reject(new Error('no ' + (NAMES[who] || who) + ' key'));
  return p.then(function (list) { modelCache[who] = { at: Date.now(), list: list.slice(0, 60) }; return modelCache[who].list; });
}

module.exports = { geminiParts: geminiParts, using: using, pickGemini: pickGemini, geminiModel: geminiModel, models: models, ask: ask, turn: turn, textOf: textOf, provider: provider, ready: ready, name: name, NAMES: NAMES, cards: cards, test: test, usage: usage, budgetLeft: budgetLeft, validate: validate, extractJson: extractJson };
