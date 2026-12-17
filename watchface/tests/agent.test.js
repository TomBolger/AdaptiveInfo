const test = require('node:test');
const assert = require('node:assert');

global.localStorage = { _d: {}, getItem(k) { return this._d[k] || null; }, setItem(k, v) { this._d[k] = String(v); } };
const net = require('../src/pkjs/net');
const store = require('../src/pkjs/store');
const agent = require('../src/pkjs/agent');

function fake(replies) {
  const sent = [];
  net.request = (method, url, opts) => {
    sent.push({ url, headers: opts.headers, body: JSON.parse(opts.body) });
    const r = replies.shift();
    return Promise.resolve({ status: r.status || 200, text: JSON.stringify(r.json), headers: '' });
  };
  return sent;
}

const DECL = { name: 'ask_my_gemini', description: 'Ask my Gemini.',
  parameters: { type: 'OBJECT', properties: { question: { type: 'STRING' } }, required: ['question'] } };

test('the provider follows your choice, else the first key you added', () => {
  store.set({ geminiKey: '', claudeKey: '', openaiKey: '', agentProvider: 'auto' });
  assert.equal(agent.ready(), false);
  store.set({ openaiKey: 'sk-o' });
  assert.equal(agent.provider(), 'openai');
  store.set({ claudeKey: 'sk-a' });
  assert.equal(agent.provider(), 'claude');
  store.set({ agentProvider: 'openai' });
  assert.equal(agent.name(), 'ChatGPT');
  store.set({ agentProvider: 'gemini' });          // chosen, but no Gemini key: the first key you have
  assert.equal(agent.provider(), 'claude');
});

test('Claude: Messages API, web search, low effort, refusal fallbacks', async () => {
  store.set({ agentProvider: 'claude', claudeKey: 'sk-a', claudeModel: 'claude-opus-5-5' });
  const sent = fake([
    { json: { stop_reason: 'pause_turn', content: [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'x' } }] } },
    { json: { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '', signature: 'z' }, { type: 'text', text: '{"cards":[{"title":"Hi","body":"There"}]}' }] } }
  ]);
  const r = await agent.ask('sys', 'what now', { search: true });
  assert.equal(r.cards[0].title, 'Hi');
  assert.equal(sent.length, 2);                     // a paused search turn is sent back once
  const b = sent[0];
  assert.equal(b.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(b.headers['x-api-key'], 'sk-a');
  assert.equal(b.headers['anthropic-version'], '2026-10-21');
  assert.equal(b.headers['anthropic-beta'], 'server-side-fallback-2026-07-01');
  assert.equal(b.body.fallbacks, 'default');
  assert.equal(b.body.model, 'claude-opus-5-5');
  assert.deepEqual(b.body.output_config, { effort: 'low' });
  assert.equal(b.body.thinking, undefined);
  assert.equal(b.body.system, 'sys');
  assert.deepEqual(b.body.messages, [{ role: 'user', content: 'what now' }]);
  assert.equal(b.body.tools[0].type, 'web_search_20260318');
  assert.equal(sent[1].body.messages[1].role, 'assistant');
  assert.equal(sent[1].body.messages[1].content[0].type, 'server_tool_use');

  fake([{ json: { stop_reason: 'refusal', content: [] } }]);
  await assert.rejects(agent.ask('sys', 'x', {}), /declined/);
  fake([{ status: 401, json: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } }]);
  await assert.rejects(agent.ask('sys', 'x', {}), /Claude: invalid x-api-key/);
  store.set({ claudeModel: 'claude-haiku-5-5' });   // no server-side fallbacks there: don't send them
  const h = fake([{ json: { stop_reason: 'end_turn', content: [{ type: 'text', text: '{}' }] } }]);
  await agent.ask('sys', 'x', {});
  assert.equal(h[0].body.fallbacks, undefined);
  assert.equal(h[0].headers['anthropic-beta'], undefined);
  store.set({ claudeModel: 'claude-opus-5-5' });
});

test('Claude: a tool call goes out and its result comes back as tool_result, the reply unchanged', async () => {
  store.set({ agentProvider: 'claude', claudeKey: 'sk-a' });
  const reply = [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'tool_use', id: 'toolu_1', name: 'ask_my_gemini', input: { question: 'When?' } }];
  const sent = fake([{ json: { stop_reason: 'tool_use', content: reply } }, { json: { stop_reason: 'end_turn', content: [{ type: 'text', text: '{"trip":null}' }] } }]);
  const contents = [{ role: 'user', parts: [{ text: 'plan' }] }];
  const c = await agent.turn('sys', contents, [DECL], {});
  assert.deepEqual(c.parts[0].functionCall, { id: 'toolu_1', name: 'ask_my_gemini', args: { question: 'When?' } });
  assert.deepEqual(sent[0].body.tools[0], { name: 'ask_my_gemini', description: 'Ask my Gemini.',
    input_schema: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'] } });
  contents.push(c);
  contents.push({ role: 'user', parts: [{ functionResponse: { id: 'toolu_1', name: 'ask_my_gemini', response: { status: 'ok' } } }] });
  await agent.turn('sys', contents, [], {});
  const m = sent[1].body.messages;
  assert.deepEqual(m[1], { role: 'assistant', content: reply });
  assert.deepEqual(m[2], { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '{"status":"ok"}' }] });
});

test('ChatGPT: Responses API, web search, function call round trip', async () => {
  store.set({ agentProvider: 'openai', openaiKey: 'sk-o', openaiModel: 'gpt-6.2-sol' });
  const out = [{ type: 'reasoning', id: 'rs_1', summary: [] }, { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'ask_my_gemini', arguments: '{"question":"When?"}' }];
  const sent = fake([
    { json: { output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '{"cards":[{"title":"A","body":"B"}]}' }] }] } },
    { json: { output: out } },
    { json: { output: [{ type: 'message', content: [{ type: 'output_text', text: '{"trip":null}' }] }] } }
  ]);
  const r = await agent.ask('sys', 'what now', { search: true });
  assert.equal(r.cards[0].body, 'B');
  assert.equal(sent[0].url, 'https://api.openai.com/v1/responses');
  assert.equal(sent[0].headers.Authorization, 'Bearer sk-o');
  assert.equal(sent[0].body.instructions, 'sys');
  assert.deepEqual(sent[0].body.input, [{ role: 'user', content: 'what now' }]);
  assert.deepEqual(sent[0].body.tools, [{ type: 'web_search' }]);

  const contents = [{ role: 'user', parts: [{ text: 'plan' }] }];
  const c = await agent.turn('sys', contents, [DECL], {});
  assert.deepEqual(c.parts[0].functionCall, { id: 'call_1', name: 'ask_my_gemini', args: { question: 'When?' } });
  assert.equal(sent[1].body.tools[0].type, 'function');
  assert.equal(sent[1].body.tools[0].parameters.type, 'object');
  contents.push(c);
  contents.push({ role: 'user', parts: [{ functionResponse: { id: 'call_1', name: 'ask_my_gemini', response: { status: 'ok' } } }] });
  await agent.turn('sys', contents, [], {});
  assert.deepEqual(sent[2].body.input, [{ role: 'user', content: 'plan' }].concat(out, [{ type: 'function_call_output', call_id: 'call_1', output: '{"status":"ok"}' }]));
});

test('Gemini: the newest full Flash model, never Lite; settings saved with the old Lite default move to it once', () => {
  assert.equal(agent.pickGemini(['gemini-3.1-flash-lite', 'gemini-3.1-flash', 'gemini-3.1-pro', 'gemini-2.5-flash', 'gemini-3.1-flash-image']), 'gemini-3.1-flash');
  assert.equal(agent.pickGemini([{ id: 'gemini-3.5-flash-preview-11-2026' }, { id: 'gemini-3.5-flash' }, { id: 'gemini-3.1-flash' }]), 'gemini-3.5-flash');
  assert.equal(agent.pickGemini(['gemini-3.1-flash-lite']), null);
  const path = require.resolve('../src/pkjs/store');
  const keep = localStorage.getItem('ai.settings.v1');
  const fresh = () => { delete require.cache[path]; return require('../src/pkjs/store').get(); };
  try {
    localStorage.setItem('ai.settings.v1', JSON.stringify({ geminiModel: 'gemini-3.1-flash-lite', geminiKey: 'k' }));
    assert.equal(fresh().geminiModel, '', 'old default becomes automatic');
    localStorage.setItem('ai.settings.v1', JSON.stringify({ geminiModel: 'gemini-3.1-flash-lite', modelsV: 2 }));
    assert.equal(fresh().geminiModel, 'gemini-3.1-flash-lite', 'chosen after v2: kept');
    localStorage.setItem('ai.settings.v1', JSON.stringify({ geminiModel: 'gemini-3.1-pro' }));
    assert.equal(fresh().geminiModel, 'gemini-3.1-pro', 'a model you picked: kept');
  } finally {
    if (keep) localStorage.setItem('ai.settings.v1', keep); else delete localStorage._d['ai.settings.v1'];
    delete require.cache[path]; require.cache[path] = { id: path, filename: path, loaded: true, exports: store };
  }
});

test('Gemini answers stream in: words joined, thoughts left out, calls and signatures kept', async () => {
  const sse = [
    { candidates: [{ content: { role: 'model', parts: [{ text: 'Planning the list', thought: true }] } }] },
    { candidates: [{ content: { role: 'model', parts: [{ text: '{"items":[' }] } }] },
    { candidates: [{ content: { role: 'model', parts: [{ text: '{"about":"package:rei"}]}', thoughtSignature: 'sig1' }] } }] }
  ].map(c => 'data: ' + JSON.stringify(c)).join('\r\n\r\n');
  assert.deepEqual(agent.geminiParts(sse), [{ text: '{"items":[{"about":"package:rei"}]}', thoughtSignature: 'sig1' }]);
  const call = 'data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ functionCall: { name: 'ask_my_gemini', args: { question: 'q' } }, thoughtSignature: 's' }] } }] });
  assert.deepEqual(agent.geminiParts(call), [{ functionCall: { name: 'ask_my_gemini', args: { question: 'q' } }, thoughtSignature: 's' }]);
  assert.throws(() => agent.geminiParts('data: {"error":{"message":"quota exceeded"}}'), /Gemini: quota exceeded/);

  store.set({ geminiKey: 'k', agentProvider: 'gemini', geminiModel: 'gemini-3.8-flash' });
  let sent = null;
  net.request = (method, url, opts) => { sent = { url, body: JSON.parse(opts.body), timeoutMs: opts.timeoutMs }; return Promise.resolve({ status: 200, text: sse, headers: '' }); };
  const j = await agent.ask('sys', 'make the list', { uncounted: true });
  assert.deepEqual(j, { items: [{ about: 'package:rei' }] });
  assert.match(sent.url, /gemini-3\.8-flash:streamGenerateContent\?alt=sse$/);
  assert.deepEqual(sent.body.generationConfig.thinkingConfig, { includeThoughts: true, thinkingLevel: 'low' }, 'it thinks little, as Claude and ChatGPT are asked to');
  assert.equal(sent.body.generationConfig.maxOutputTokens, 700 + 8192, 'thinking gets its own room on top of the answer');
  const cut = 'data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"items":[{"about":"pack' }] }, finishReason: 'MAX_TOKENS' }] });
  net.request = () => Promise.resolve({ status: 200, text: cut, headers: '' });
  await assert.rejects(agent.ask('sys', 'x', { uncounted: true }), /cut off at its length limit/);
  net.request = () => Promise.resolve({ status: 400, text: '[{"error":{"message":"API key not valid"}}]', headers: '' });
  await assert.rejects(agent.ask('sys', 'x', { uncounted: true }), /Gemini: API key not valid/);
  store.set({ geminiKey: '', agentProvider: 'auto', geminiModel: '' });
});

test('a key out of credit is left alone for an hour (no more refused calls), until the key is saved again', async () => {
  store.set({ geminiKey: 'k-pause', claudeKey: '', openaiKey: '', agentProvider: 'gemini', geminiModel: 'gemini-3.8-flash', agentDailyLimit: 500 });
  agent.unpause();
  let calls = 0;
  net.request = () => { calls++; return Promise.resolve({ status: 429, text: JSON.stringify({ error: { message: 'Your prepayment credits are depleted. Please go to AI Studio.' } }), headers: '' }); };
  await assert.rejects(agent.ask('sys', 'q', {}), /prepayment credits are depleted/);
  assert.equal(calls, 1);
  const z = agent.paused();
  assert.ok(z && z.billing && z.until - Date.now() > 55 * 60000, 'paused about an hour');
  await assert.rejects(agent.ask('sys', 'q', {}), /paused until/);
  assert.equal(calls, 1, 'nothing sent while paused');
  store.set({ geminiKey: 'k-new' });
  assert.equal(agent.paused(), null, 'a new key is asked at once');
  store.set({ geminiKey: 'k-pause' });
  assert.ok(agent.paused(), 'the old key stays paused');
  agent.unpause();
  assert.equal(agent.paused(), null);
});

test('a rate limit waits a few minutes; a model that refuses the thinking setting is asked without it', async () => {
  store.set({ geminiKey: 'k-rate', agentProvider: 'gemini', geminiModel: 'gemini-3.8-flash' });
  agent.unpause();
  net.request = () => Promise.resolve({ status: 429, text: JSON.stringify({ error: { message: 'Resource has been exhausted (e.g. check quota).', status: 'RESOURCE_EXHAUSTED' } }), headers: '' });
  await assert.rejects(agent.ask('sys', 'q', {}));
  const z = agent.paused();
  assert.ok(z && !z.billing && z.until - Date.now() <= 3 * 60000);
  agent.unpause();
  store.set({ geminiModel: 'gemini-3.9-odd' });
  const bodies = [];
  const ok = 'data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"a":1}' }] }, finishReason: 'STOP' }],
                                         usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 30, thoughtsTokenCount: 50 } });
  net.request = (m, u, o) => {
    const body = JSON.parse(o.body);
    bodies.push(body);
    if (body.generationConfig.thinkingConfig.thinkingLevel) return Promise.resolve({ status: 400, text: JSON.stringify({ error: { message: 'Thinking level is not supported for this model.' } }), headers: '' });
    return Promise.resolve({ status: 200, text: ok, headers: '' });
  };
  const before = agent.usage();
  assert.deepEqual(await agent.ask('sys', 'q', {}), { a: 1 });
  assert.equal(bodies.length, 2);
  assert.equal(agent.usage() - before, 1, 'the refused try is not counted twice');
  assert.equal(agent.paused(), null);
  await agent.ask('sys', 'q', {});
  assert.equal(bodies.length, 3, 'asked without it from then on');
});

test('each answer\'s tokens are counted by what it was for', async () => {
  const stats = require('../src/pkjs/stats');
  stats._reset();
  store.set({ geminiKey: 'k-tok', agentProvider: 'gemini', geminiModel: 'gemini-3.8-flash' });
  agent.unpause();
  const ok = 'data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"a":1}' }] }, finishReason: 'STOP' }],
                                         usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 40, thoughtsTokenCount: 200 } });
  net.request = () => Promise.resolve({ status: 200, text: ok, headers: '' });
  await agent.ask('sys', 'q', { purpose: 'screen' });
  await agent.ask('sys', 'q', { purpose: 'screen' });
  await agent.ask('sys', 'q', { purpose: 'fit' });
  const d = stats.summary(Date.now(), 24);
  assert.deepEqual(d.tok.screen, { calls: 2, in: 2000, out: 480, think: 400 });
  assert.equal(d.tok.fit.calls, 1);
  assert.equal(d.ai.key, 3, 'one per request sent');
});
