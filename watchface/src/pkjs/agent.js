// The AI agent: your own Gemini, Claude or OpenAI API key (BYO-API), or, with no key of your own,
// Watch Hub's Gemini (the hosted service, linked by Billy Companion: provider 'hub'). Called when the context changes or content
// goes stale, never on every heartbeat. It writes card *content*; it never positions anything.
var net = require('./net');
var store = require('./store');
var stats = require('./stats');

// The watch's "thinking" dots are not shown here: only for a new screen you're waiting on (index.js).
function post(url, body, opts) { return net.postJson(url, body, opts); }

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

// Each request sent on your key: the daily budget and the per-hour counts (stats.js) count the same
// thing, retries included.
function spend() {
  var u = store.getJson(USAGE_KEY, { day: '', n: 0 });
  if (u.day !== today()) u = { day: today(), n: 0 };
  u.n++;
  store.setJson(USAGE_KEY, u);
  stats.ai(Date.now(), 'key');
  return u.n;
}

// A key the company won't take right now (out of prepaid credit, no billing, over a rate limit) is
// left alone for a while: every pass, plan and menu asking again only makes more refused calls. Out
// of credit waits an hour (or until you change the key); a rate limit a few minutes. Remembered by
// key, so a new key is asked at once.
var PAUSE_KEY = 'ai.agent.pause', BILLING_PAUSE = 60 * 60000, RATE_PAUSE = 3 * 60000;
var BILLING = /credits? (are |is )?(depleted|exhausted|used up)|credit balance|billing|insufficient.?quota|exceeded your current quota|payment|prepa(id|yment)|spend(ing)? limit|usage limit/i;
var RATE = /rate.?limit|RESOURCE_EXHAUSTED|too many requests|HTTP 429|quota/i;
function hashOf(t) { var h = 0; t = String(t || ''); for (var i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
function keySig() {
  var p = provider();
  if (p === 'hub') return 'hub:' + hashOf(hubLink().token);   // a new link is asked at once
  return p ? p + ':' + hashOf(store.get()[KEYS[p]]) : '';
}
function paused() {
  var z = store.getJson(PAUSE_KEY, null);
  return z && z.until > Date.now() && z.sig === keySig() ? z : null;
}
function notePause(e) {
  var m = String(e && e.message || ''), billing = !!(e && e.credits) || BILLING.test(m), ms = billing ? BILLING_PAUSE : RATE.test(m) ? RATE_PAUSE : 0;
  if (!ms) return;
  store.setJson(PAUSE_KEY, { until: Date.now() + ms, sig: keySig(), billing: billing, credits: !!(e && e.credits), why: m.slice(0, 160) });
}
function unpause() { store.setJson(PAUSE_KEY, null); }
function pauseError(z) {
  var d = new Date(z.until), hm = d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes();
  if (z.credits) return new Error(CREDITS_TEXT + ': AI waits until ' + hm + ' (top up at Watch Hub).');
  return new Error((z.billing ? 'AI on your key is paused until ' + hm + ': ' : 'AI on your key waits until ' + hm + ' (rate limit): ') + z.why);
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
var NAMES = { gemini: 'Gemini', claude: 'Claude', openai: 'ChatGPT', hub: 'Watch Hub' };
var KEYS = { gemini: 'geminiKey', claude: 'claudeKey', openai: 'openaiKey' };

// ---- Watch Hub: the hosted AI, for people without a key of their own ----
// Billy Companion signs you in to Watch Hub and hands the face a link (its address and a device
// token) over the watch. The link lives here, under its own key: never in the settings (they go
// to the settings page), never in a log. Your own key always wins; with none, Watch Hub answers,
// and what it gets is public or a label (privacy.js). The Google services setting (apiSource) can
// prefer Watch Hub even with a key, or never use it.
var HUB_KEY = 'ai.hub', CREDITS_TEXT = 'Your Watch Hub credits ran out';
function hubLink() {
  var h = store.getJson(HUB_KEY, null);
  return h && typeof h.url === 'string' && /^https:\/\/[^\s\/]+/.test(h.url) && typeof h.token === 'string' && h.token ? h : null;
}
// Companion's hello: {url, token} links (or changes the link); anything else (null, or a link that
// isn't https with a token) unlinks.
function setHub(link) {
  var url = String(link && link.url || '').replace(/\/+$/, ''), token = String(link && link.token || '');
  if (!/^https:\/\/[^\s\/]+/.test(url) || !token || /\s/.test(token)) { if (store.getJson(HUB_KEY, null)) store.setJson(HUB_KEY, null); return; }
  var was = hubLink();
  if (was && was.url === url && was.token === token) return;
  store.setJson(HUB_KEY, { url: url, token: token, at: Date.now() });
}
// For settings: linked or not, and the host only (never the token).
function hubStatus() {
  var h = hubLink();
  return h ? { linked: true, host: h.url.replace(/^https:\/\//, '').split('/')[0], active: provider() === 'hub' } : { linked: false };
}

// apiSource (Google services): 'hub' prefers Watch Hub over your own Gemini key (a Claude or ChatGPT
// you picked by name still wins); 'own' never uses Watch Hub; 'auto' uses it only with no key.
function provider() {
  var s = store.get(), want = s.agentProvider, src = s.apiSource, h = src === 'own' ? null : hubLink();
  if (want === 'hub' && h) return 'hub';
  var named = want && KEYS[want] && s[KEYS[want]];
  if (src === 'hub' && h && !(named && want !== 'gemini')) return 'hub';
  if (named) return want;
  for (var i = 0; i < ORDER.length; i++) if (s[KEYS[ORDER[i]]]) return ORDER[i];
  return h ? 'hub' : null;
}
// The AI is Watch Hub's: private things go to it as labels only (privacy.js).
function hosted() { return provider() === 'hub'; }
function ready() { return !!provider(); }
function name() { var p = provider(); return p ? NAMES[p] : null; }

function textOf(parts) { return (parts || []).map(function (p) { return p.text || ''; }).join(''); }

// The provider's own error message ("invalid x-api-key", "model not found") beats "HTTP 400".
function apiPost(who, url, body, headers, timeoutMs) {
  headers['Content-Type'] = 'application/json';
  return net.request('POST', url, { headers: headers, body: JSON.stringify(body), timeoutMs: timeoutMs, full: true, retry: 1 }).then(function (r) {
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
var GEM_AUTO = 'ai.geminiAuto', HUB_AUTO = 'ai.hubAuto', FALLBACK_GEMINI = 'gemini-3.1-flash-lite';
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
// Watch Hub picks the same way, from the models its proxy lists (kept apart: your key may offer others).
function geminiModel(hub) {
  var s = store.get(), who = hub ? 'hub' : 'gemini', at = hub ? HUB_AUTO : GEM_AUTO;
  if (s.geminiModel && !hub) return String(s.geminiModel).replace(/\s+/g, '');
  var hit = store.getJson(at, null);
  var can = hub ? !!hubLink() : !!s.geminiKey;
  if ((!hit || Date.now() - hit.at > 86400000) && !geminiModel.asking[who] && can) {
    geminiModel.asking[who] = true;
    models(who).then(function (list) {
      var id = pickGemini(list);
      if (id) store.setJson(at, { at: Date.now(), id: id });
    }, function () {}).then(function () { geminiModel.asking[who] = false; });
  }
  return hit && hit.id || FALLBACK_GEMINI;
}
geminiModel.asking = {};
// Which model each part uses now, for settings and the debug build.
function using() {
  var p = provider(), s = store.get();
  if (!p) return null;
  if (p === 'gemini') return { who: 'Gemini', main: geminiModel(), quick: geminiModel(), picked: !!s.geminiModel };
  if (p === 'hub') return { who: 'Watch Hub', main: geminiModel(true), quick: geminiModel(true), hosted: true };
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
  Object.defineProperty(parts, 'usage', { value: null, writable: true, enumerable: false });  // tokens, from the last chunk
  chunks.forEach(function (ch) {
    if (ch && ch.error) throw new Error('Gemini: ' + String(ch.error.message || ch.error.status || 'error').slice(0, 120));
    var u = ch && ch.usageMetadata;
    if (u) parts.usage = { in: u.promptTokenCount || 0, out: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0), think: u.thoughtsTokenCount || 0 };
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

// How hard a Gemini model thinks: low, as Claude and ChatGPT are asked (effort low). Left to itself a
// Gemini 3 model thinks hard on every call, and its thinking is billed as output: most of what a
// short JSON answer cost. 2.5 models take a token budget instead. A model that refuses the setting
// is asked without it from then on.
var noLevel = {};
function thinkingConfig(model, opts) {
  var tc = { includeThoughts: true };
  if (noLevel[model]) return tc;
  if (/^gemini-2\.5/.test(model)) tc.thinkingBudget = opts.think === 'high' ? 4096 : 1024;
  else tc.thinkingLevel = opts.think || 'low';
  return tc;
}

// Where a Gemini call goes: Google with your key, or Watch Hub's proxy with its device token (the
// same API, the same answers; the hub adds its own key on the way).
function geminiDirect() {
  return { who: 'Gemini', base: 'https://generativelanguage.googleapis.com/', headers: { 'x-goog-api-key': store.get().geminiKey }, model: geminiModel() };
}
function geminiHub() {
  var h = hubLink() || { url: '', token: '' };
  return { who: 'Watch Hub', base: h.url + '/p/gemini/', headers: { Authorization: 'Bearer ' + h.token }, model: geminiModel(true), hub: true };
}

// Watch Hub out of credit answers 402 in Google's error shape with status CREDITS: AI pauses as
// for a key out of credit, and says so in its own words.
function creditsError() { var e = new Error(CREDITS_TEXT); e.credits = true; return e; }

function gemini(system, contents, declarations, opts) { return geminiAt(geminiDirect(), system, contents, declarations, opts); }
function hub(system, contents, declarations, opts) { return geminiAt(geminiHub(), system, contents, declarations, opts); }

function geminiAt(via, system, contents, declarations, opts) {
  var model = via.model;
  var body = {
    systemInstruction: { parts: [{ text: system }] },
    // Only what Gemini takes: a turn handed back from an earlier answer also carries `finish`.
    contents: contents.map(function (c) { return { role: c.role, parts: c.parts }; }),
    generationConfig: { temperature: 0.4, maxOutputTokens: opts.maxTokens || 700 }
  };
  // A Gemini model that thinks counts its thinking against maxOutputTokens: the limits here are for
  // the answer, so thinking gets its own room on top, or the answer is cut off mid-list.
  if (thinks(model)) {
    body.generationConfig.thinkingConfig = thinkingConfig(model, opts);
    body.generationConfig.maxOutputTokens += THINKING_ROOM;
  }
  var tools = [];
  if (opts.search) tools.push({ google_search: {} });
  if (declarations && declarations.length) tools.push({ functionDeclarations: declarations });
  if (tools.length) body.tools = tools;
  var url = via.base + 'v1beta/models/' + encodeURIComponent(model) + ':streamGenerateContent?alt=sse';
  if (!opts.uncounted) spend();
  return net.request('POST', url, { headers: Object.assign({ 'Content-Type': 'application/json' }, via.headers),
                                    body: JSON.stringify(body), timeoutMs: opts.timeoutMs || 60000, full: true, retry: 1 })
    .then(function (r) {
      if (r.status < 200 || r.status >= 300) {
        var j = null;
        try { j = JSON.parse(r.text); } catch (e) {}
        if (Array.isArray(j)) j = j[0];
        if (via.hub && r.status === 402 && j && j.error && j.error.status === 'CREDITS') throw creditsError();
        var msg = j && j.error && (j.error.message || j.error.status);
        var tc = body.generationConfig.thinkingConfig;
        if (r.status === 400 && tc && (tc.thinkingLevel || tc.thinkingBudget) && /think/i.test(String(msg || ''))) {
          noLevel[model] = true;   // refused, not billed: once more without it
          return geminiAt(via, system, contents, declarations, Object.assign({}, opts, { uncounted: true }));
        }
        throw new Error(via.who + ': ' + (msg ? String(msg).slice(0, 120) : 'HTTP ' + r.status));
      }
      var parts = geminiParts(r.text);
      return { role: 'model', parts: parts, finish: parts.finish, usage: parts.usage };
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
      var u = r.usage || {};
      return { role: 'model', parts: parts, raw: { provider: 'claude', content: r.content },
               usage: { in: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), out: u.output_tokens || 0, think: 0 } };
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
    var u = r.usage || {};
    return { role: 'model', parts: parts, raw: { provider: 'openai', output: r.output || [] },
             usage: { in: u.input_tokens || 0, out: u.output_tokens || 0, think: (u.output_tokens_details && u.output_tokens_details.reasoning_tokens) || 0 } };
  });
}

var IMPL = { gemini: gemini, claude: claude, openai: openai, hub: hub };

// One turn with function calling. contents: the conversation so far in Gemini's format
// ({role:'user'|'model', parts:[{text}|{functionCall:{id,name,args}}|{functionResponse:{id,name,response}}]}).
// Resolves the model's content in that format; push it back verbatim. For Claude and ChatGPT it
// also carries the provider's own reply (raw), which goes back unchanged on the next turn.
// opts.uncounted: not against the daily budget (the layout lab's debug build only).
// opts.quick: the fast model you chose for the shake menu (Claude and ChatGPT; Gemini's usual model is
// already quick), retried once on your main model if the quick one fails.
// opts.purpose: what it's for ('screen', 'fit', 'gather', 'list', 'menu', 'chat'), for the token counts.
function turn(system, contents, declarations, opts) {
  var p = provider();
  opts = opts || {};
  if (!p) return Promise.reject(new Error('no AI key'));
  if (!opts.uncounted && budgetLeft() <= 0) return Promise.reject(new Error('daily agent limit reached'));
  var z = paused();
  if (z && !opts.uncounted) return Promise.reject(pauseError(z));
  if (opts.uncounted) stats.ai(Date.now(), 'lab');
  var s = store.get(), quickModel = p === 'claude' ? s.claudeQuickModel : p === 'openai' ? s.openaiQuickModel : '';
  function run(o) {
    return IMPL[p](system, contents, declarations, o).then(function (c) {
      stats.tokens(Date.now(), opts.uncounted ? 'lab' : opts.purpose || 'other', c.usage);
      return c;
    }, function (e) { notePause(e); throw e; });
  }
  if (!opts.quick || !quickModel) return run(Object.assign({}, opts, { quick: false }));
  return run(opts).catch(function (e) {
    if (/limit reached/.test(e.message) || paused()) throw e;   // the main model would be refused too
    return run(Object.assign({}, opts, { quick: false }));
  });
}

// ---- Your Gemini account first (free) ----------------------------------------------------------
// The face's background writing (the screen plan, card wording, Gather's lists) is plain text in and
// JSON out, so your own Gemini account can do it (through Billy Companion's sign-in, or pasted cookies;
// mygemini.js) at no cost per call. Your API key or Watch Hub is only the fallback: when the account
// can't answer, answers without usable JSON, or has had a busy day. The chat keeps the API: it needs
// function calling. It's your own Google account, so private details may go to it in full; Watch Hub
// still only ever gets labels (opts.onHub builds that version of the prompt when it's needed).
var WEB_PURPOSES = { screen: true, fit: true, gather: true, list: true };
var WEB_DAY_KEY = 'ai.agent.web', WEB_PAUSE_KEY = 'ai.agent.webpause';
var WEB_DAILY = 200;              // gentle on the consumer site: past this, the rest of the day uses the API
var WEB_PAUSE = 10 * 60000;       // after the account fails, the API answers for a while
function account() { return require('./mygemini'); }   // required late: mygemini -> companion -> agent
function webUsage() {
  var u = store.getJson(WEB_DAY_KEY, { day: '', n: 0, ok: 0, fail: 0 });
  return u.day === today() ? u : { day: today(), n: 0, ok: 0, fail: 0 };
}
function webFirst(purpose) {
  if (store.get().aiAccountFirst === false) return false;
  if (purpose && !WEB_PURPOSES[purpose]) return false;
  var z = store.getJson(WEB_PAUSE_KEY, 0);
  if (z && z > Date.now()) return false;
  if (webUsage().n >= WEB_DAILY) return false;
  var m = account();
  return m.enabled() && m.status().state === 'working';
}
function webAsk(system, prompt, opts) {
  var u = webUsage(); u.n++; store.setJson(WEB_DAY_KEY, u);
  var timeout = opts.webTimeoutMs || 150000, timer;
  var late = new Promise(function (_, reject) { timer = setTimeout(function () { reject(new Error('Your Gemini account took too long.')); }, timeout); });
  return Promise.race([account().ask(system + '\n\n' + prompt, { full: true }), late]).then(function (r) {
    clearTimeout(timer);
    var j = extractJson(r && r.text);
    if (!j) throw new Error('Your Gemini account answered without the JSON asked for.');
    var v = webUsage(); v.ok++; store.setJson(WEB_DAY_KEY, v);
    stats.tokens(Date.now(), 'account', {});
    return j;
  }, function (e) {
    clearTimeout(timer);
    var v = webUsage(); v.fail++; store.setJson(WEB_DAY_KEY, v);
    store.setJson(WEB_PAUSE_KEY, Date.now() + WEB_PAUSE);
    throw e;
  });
}
// Ready to write: an API (your key or Watch Hub), or your Gemini account for this purpose.
function canAsk(purpose) { return ready() || webFirst(purpose); }

function apiAsk(system, prompt, opts) {
  return turn(system, [{ role: 'user', parts: [{ text: prompt }] }], [], opts).then(function (c) {
    var j = extractJson(textOf(c.parts));
    if (!j && /MAX_TOKENS/.test(c.finish || '')) throw new Error('The answer was cut off at its length limit.');
    return j;
  });
}

// Any JSON answer under a system prompt. Your Gemini account first for the background purposes
// (above); the API counts against the daily budget. Resolves the answer's JSON, or null. An answer
// cut off at the token limit says so instead.
// opts.onHub(): the labels-only prompt for Watch Hub's AI, when the prompt given holds private details
// meant for your Gemini account. Without it, a private prompt never falls back to Watch Hub.
// opts.private: the prompt holds private details (set by callers that built it for your account).
function ask(system, prompt, opts) {
  opts = opts || {};
  function fallback(e) {
    if (!ready()) return Promise.reject(e || new Error('no AI key'));
    if (hosted() && opts.private) {
      if (!opts.onHub) return Promise.reject(e || new Error('Not sent to Watch Hub: it holds private details.'));
      var pub = opts.onHub();
      if (!pub) return Promise.reject(e || new Error('Nothing here can go to Watch Hub.'));
      return apiAsk(system, pub, opts);
    }
    return apiAsk(system, prompt, opts);
  }
  if (!opts.uncounted && webFirst(opts.purpose)) return webAsk(system, prompt, opts).catch(fallback);
  if (hosted() && opts.private) return fallback(null);
  return apiAsk(system, prompt, opts);
}

function call(prompt, opts) {
  return ask(SYSTEM, prompt, opts).then(validate);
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
      if (who === 'hub' && r.status === 402 && j && j.error && j.error.status === 'CREDITS') throw creditsError();
      throw new Error(NAMES[who] + ': ' + (j && j.error && j.error.message ? String(j.error.message).slice(0, 120) : 'HTTP ' + r.status));
    });
  };
  var geminiList = function (j) {
    return (j.models || []).filter(function (m) {
      return (m.supportedGenerationMethods || []).indexOf('generateContent') >= 0 && !NOT_CHAT.test(m.name);
    }).map(function (m) { return { id: String(m.name).replace(/^models\//, ''), name: m.displayName || m.name }; });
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
    p = get('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { 'x-goog-api-key': s.geminiKey }).then(geminiList);
  } else if (who === 'hub' && hubLink()) {
    var h = hubLink();
    p = get(h.url + '/p/gemini/v1beta/models?pageSize=200', { Authorization: 'Bearer ' + h.token }).then(geminiList);
  } else return Promise.reject(new Error('no ' + (NAMES[who] || who) + ' key'));
  return p.then(function (list) { modelCache[who] = { at: Date.now(), list: list.slice(0, 60) }; return modelCache[who].list; });
}

module.exports = { webFirst: webFirst, canAsk: canAsk, webUsage: webUsage, hosted: hosted, hubLink: hubLink, setHub: setHub, hubStatus: hubStatus, CREDITS_TEXT: CREDITS_TEXT, geminiParts: geminiParts, using: using, pickGemini: pickGemini, geminiModel: geminiModel, models: models, ask: ask, turn: turn, textOf: textOf, provider: provider, ready: ready, name: name, NAMES: NAMES, test: test, usage: usage, budgetLeft: budgetLeft, paused: paused, unpause: unpause, validate: validate, extractJson: extractJson };
