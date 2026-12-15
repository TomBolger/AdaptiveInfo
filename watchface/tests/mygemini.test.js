const test = require('node:test');
const assert = require('node:assert');
global.localStorage = { _d: {}, getItem(k) { return this._d[k] || null; }, setItem(k, v) { this._d[k] = String(v); } };
const net = require('../src/pkjs/net');
const store = require('../src/pkjs/store');
const G = require('../src/pkjs/mygemini');

// A StreamGenerate body shaped like the website's: )]}' then length-prefixed frames of envelopes.
function streamBody(texts, extra) {
  const frames = texts.map(t => {
    const cand = ['rc_1', [t]];
    cand[12] = [null, { '2': [[[['https://encrypted-tbn1.gstatic.com/images?q=web']]]] }];
    const inner = [null, ['c_1', 'r_1'], null, null, [cand]];
    if (extra) inner.push(extra);
    return JSON.stringify([['wrb.fr', null, JSON.stringify(inner)]]);
  });
  return ")]}'\n\n" + frames.map(f => f.length + '\n' + f).join('\n');
}

test('cookies parse from a cURL command, a header, and a JSON export', () => {
  const curl = "curl 'https://gemini.google.com/app' -H 'accept: */*' -H 'cookie: NID=1; __Secure-1PSID=abc.def; __Secure-1PSIDTS=sidts-x' -H 'x: y'";
  assert.deepEqual(G.parseCookies(curl), { NID: '1', '__Secure-1PSID': 'abc.def', '__Secure-1PSIDTS': 'sidts-x' });
  assert.deepEqual(G.parseCookies('Cookie: __Secure-1PSID=a; __Secure-1PSIDTS=b'), { '__Secure-1PSID': 'a', '__Secure-1PSIDTS': 'b' });
  assert.deepEqual(G.parseCookies('[{"name":"__Secure-1PSID","value":"a"}]'), { '__Secure-1PSID': 'a' });
  const bash = "curl 'https://gemini.google.com/_/BardChatUi/data/batchexecute?rpcids=x' \\\n  -H 'accept: */*' \\\n  -b '__Secure-1PSID=g.a0-x_y; __Secure-1PSIDTS=sidts-Cj' \\\n  --data-raw 'f.req=1'";
  assert.deepEqual(G.parseCookies(bash), { '__Secure-1PSID': 'g.a0-x_y', '__Secure-1PSIDTS': 'sidts-Cj' });
  const cmd = 'curl ^"https://gemini.google.com/app^" ^\n  -H ^"accept: text/html^" ^\n  -b ^"__Secure-1PSID=g.a0^%^3D; __Secure-1PSIDTS=sidts-Cj^" ^\n  -H ^"x: y^"';
  assert.deepEqual(G.parseCookies(cmd), { '__Secure-1PSID': 'g.a0%3D', '__Secure-1PSIDTS': 'sidts-Cj' });
});

test('Set-Cookie refreshes known cookies, despite commas in Expires', () => {
  const jar = { '__Secure-1PSID': 'a', '__Secure-1PSIDTS': 'old' };
  const h = 'content-type: text/html\r\nset-cookie: __Secure-1PSIDTS=new; expires=Thu, 01-Jan-2027 00:00:00 GMT; path=/, foo=bar; path=/, __Secure-1PSIDCC=cc; path=/\r\n';
  assert.ok(G.mergeSetCookie(jar, h));
  assert.equal(jar['__Secure-1PSIDTS'], 'new');
  assert.equal(jar['__Secure-1PSIDCC'], 'cc');
  assert.equal(jar.foo, undefined);
  assert.equal(jar.path, undefined);
});

test('reply parser keeps the last full text, cleans it, ranks pictures', () => {
  const extra = ['https://lh3.googleusercontent.com/pw/AP1abc', 'https://lh3.googleusercontent.com/a/avatar', 'https://example.com/x.png'];
  const body = streamBody(['Pick up', 'Pick up Ava at 3:15 [cite: 1] <elicitation = x>\n\n\n\nfrom school. http://googleusercontent.com/card/0\n'], extra);
  const p = G.parse(body);
  assert.equal(p.text, 'Pick up Ava at 3:15 \n\nfrom school.');
  assert.deepEqual(p.images, ['https://lh3.googleusercontent.com/pw/AP1abc', 'https://encrypted-tbn1.gstatic.com/images?q=web']);
  assert.equal(G.plain('**Ava** at [school](https://x)\n## Later'), 'Ava at school\nLater');
});

test('request matches the website layout', () => {
  const r = G.buildRequest('hi', 'en', { token: 'TOK', bl: 'boq_x', sid: '-123', uuid: 'U' }, { id: 'm1', number: 2, capacity: 1, field: 12, label: 'Fast' });
  assert.match(r.url, /StreamGenerate\?hl=en&_reqid=\d{5}&rt=c&bl=boq_x&f\.sid=-123$/);
  const f = new URLSearchParams(r.body);
  assert.equal(f.get('at'), 'TOK');
  const inner = JSON.parse(JSON.parse(f.get('f.req'))[1]);
  assert.equal(inner.length, 81);
  assert.deepEqual(inner[0], ['hi', 0, null, null, null, null, 0]);
  assert.equal(inner[79], 2);
  assert.equal(r.headers['x-goog-ext-525005358-jspb'], '["' + inner[59] + '",1]');
  assert.deepEqual(JSON.parse(r.headers['x-goog-ext-525001261-jspb']), [1, null, null, null, 'm1', null, null, 0, [4, 5, 6, 8], null, null, 1, null, null, 2, 1, 'U']);
});

test('fast model is picked from the account list', () => {
  const models = [['p', 'Pro'], ['t', 'Thinking'], ['f', 'Fast']];
  models[2][17] = 3;
  const m = G.chooseModel([...Array(15).fill(null), models, [8], []]);
  assert.deepEqual([m.id, m.number, m.capacity], ['f', 3, 2]);
  assert.equal(G.chooseModel([]), null);
});

test('ask: rotates, reads the page tokens, picks the model, asks; failures need attention', async () => {
  const seen = [];
  net.request = (method, url, opts) => {
    seen.push([method, url.split('?')[0], opts.headers.Cookie]);
    if (/RotateCookies/.test(url)) return Promise.resolve({ status: 200, text: '', headers: 'set-cookie: __Secure-1PSIDTS=rot; path=/\r\n' });
    if (/\/app$/.test(url)) return Promise.resolve({ status: 200, text: '<script>WIZ_global_data={"SNlM0e":"TOK","cfb2h":"boq","FdrFJe":"-9"}</script>', headers: '' });
    if (/batchexecute/.test(url)) return Promise.resolve({ status: 200, text: ")]}'\n" + JSON.stringify([['wrb.fr', 'otAQ7b', JSON.stringify([...Array(15).fill(null), [['f', 'Flash']]])]]), headers: '' });
    return Promise.resolve({ status: 200, text: streamBody(['You leave at 2:50 for school.']), headers: '' });
  };
  store.set({ myGemini: true, myGeminiCookies: '__Secure-1PSID=a; __Secure-1PSIDTS=b' });
  const r = await G.ask('What is next?');
  assert.equal(r.text, 'You leave at 2:50 for school.');
  assert.equal(r.model, 'Flash');
  await new Promise(r => setTimeout(r, 0));   // the chat is deleted after the answer, in the background
  assert.deepEqual(seen.map(s => s[1].split('/').pop()), ['RotateCookies', 'app', 'batchexecute', 'StreamGenerate', 'batchexecute']);
  assert.equal(G.status().deleted, 1);
  assert.equal(G.status().toDelete, 0);
  assert.match(seen[1][2], /__Secure-1PSIDTS=rot/);
  assert.equal(G.status().state, 'working');

  net.request = (m, url) => Promise.resolve(/\/app$/.test(url) ? { status: 200, text: 'signed out page', headers: '' } : { status: 401, text: '', headers: '' });
  await assert.rejects(G.ask('again?'), /signed out/);
  assert.equal(G.status().state, 'needs_attention');
  await assert.rejects(G.ask('again?'), /needs fresh cookies/);

  store.set({ myGeminiCookies: '__Secure-1PSID=new; __Secure-1PSIDTS=new' });   // pasting fresh cookies clears it
  assert.equal(G.status().state, 'working');
  store.set({ myGeminiCookies: '' });
  assert.equal(G.status().state, 'not_signed_in');
});

test('a slow answer is shown but does not ask for fresh cookies', async () => {
  const real = net.request;
  store.set({ myGemini: true, myGeminiCookies: '__Secure-1PSID=s; __Secure-1PSIDTS=t' });
  let askTimeout = 0;
  net.request = (m, url, opts) => {
    if (/RotateCookies/.test(url)) return Promise.resolve({ status: 200, text: '', headers: '' });
    if (/\/app$/.test(url)) return Promise.resolve({ status: 200, text: '"SNlM0e":"TOK"', headers: '' });
    if (/batchexecute/.test(url)) return Promise.resolve({ status: 200, text: '', headers: '' });
    askTimeout = opts.timeoutMs;
    return Promise.reject(new Error('timeout https://gemini.google.com/_/BardChatUi/data/x/StreamGenerate'));
  };
  try {
    for (let i = 0; i < 4; i++) await assert.rejects(G.ask('slow?'), /took too long/);
    assert.ok(askTimeout >= 60000, 'the answer gets a minute or more');
    const st = G.status();
    assert.equal(st.state, 'working');
    assert.match(st.lastError, /took too long/);
  } finally { net.request = real; store.set({ myGemini: false, myGeminiCookies: '' }); }
});

test('keepAlive swaps the sign-in cookie every 9 minutes and keeps the new one', async () => {
  const real = net.request, realNow = Date.now;
  let t = realNow(), calls = [];
  Date.now = () => t;
  store.set({ myGemini: true, myGeminiCookies: '__Secure-1PSID=k; __Secure-1PSIDTS=old' });
  net.request = (m, url, opts) => {
    calls.push([url, opts.headers.Cookie, opts.headers.Origin]);
    return Promise.resolve({ status: 200, text: '', headers: 'set-cookie: __Secure-1PSIDTS=new' + calls.length + '; Domain=.google.com; Expires=Fri, 10 Dec 2027 10:00:00 GMT; Secure, __Secure-3PSIDTS=x; Path=/' });
  };
  try {
    assert.equal(await G.keepAlive(), true);
    assert.equal(calls.length, 1);
    assert.match(calls[0][0], /accounts\.google\.com\/RotateCookies/);
    assert.equal(calls[0][2], undefined, 'no gemini Origin sent to accounts.google.com');
    t += 5 * 60000;
    assert.equal(await G.keepAlive(), false);   // not yet
    t += 5 * 60000;
    assert.equal(await G.keepAlive(), true);
    assert.match(calls[1][1], /__Secure-1PSIDTS=new1/);   // used the swapped value
    assert.ok(G.status().keptAlive > 0);
    // Google says signed out: the link asks for fresh cookies, and soon after pasting it says why.
    net.request = () => Promise.resolve({ status: 401, text: '', headers: '' });
    t += 10 * 60000;
    await G.keepAlive();
    const st = G.status();
    assert.equal(st.state, 'needs_attention');
    assert.match(st.lastError, /Firefox/);
  } finally { net.request = real; Date.now = realNow; store.set({ myGemini: false, myGeminiCookies: '' }); }
});

test('chat id is read from the reply; temporary chats set the website flag', () => {
  assert.equal(G.parse(streamBody(['hi'])).cid, 'c_1');
  const s = { token: 'TOK', uuid: 'U' };
  const flag = r => JSON.parse(JSON.parse(new URLSearchParams(r.body).get('f.req'))[1])[45];
  assert.equal(flag(G.buildRequest('hi', 'en', s, null, true)), 1);
  assert.equal(flag(G.buildRequest('hi', 'en', s, null, false)), null);
  const d = G.deleteRequest('c_abc', s, 'en');
  assert.match(d.url, /batchexecute\?rpcids=GzXR5e&source-path=%2Fapp&hl=en/);
  assert.deepEqual(JSON.parse(new URLSearchParams(d.body).get('f.req')), [[['GzXR5e', '["c_abc"]', null, 'generic']]]);
});

test('chats: deleted after the answer, retried when offline, left alone when kept or temporary', async () => {
  const real = net.request;
  let deletes = [], offline = true, asked = [];
  net.request = (m, url, opts) => {
    if (/RotateCookies/.test(url)) return Promise.resolve({ status: 200, text: '', headers: '' });
    if (/\/app$/.test(url)) return Promise.resolve({ status: 200, text: '"SNlM0e":"TOK"', headers: '' });
    if (/rpcids=GzXR5e/.test(url)) {
      deletes.push(JSON.parse(new URLSearchParams(opts.body).get('f.req'))[0][0][1]);
      return offline ? Promise.reject(new Error('network error ' + url)) : Promise.resolve({ status: 200, text: '', headers: '' });
    }
    if (/batchexecute/.test(url)) return Promise.resolve({ status: 200, text: '', headers: '' });
    asked.push(JSON.parse(JSON.parse(new URLSearchParams(opts.body).get('f.req'))[1])[45]);
    return Promise.resolve({ status: 200, text: streamBody(['Answer']), headers: '' });
  };
  const tick = () => new Promise(r => setTimeout(r, 0));
  try {
    store.set({ myGemini: true, myGeminiChats: 'delete', myGeminiCookies: '__Secure-1PSID=d; __Secure-1PSIDTS=e' });
    await G.ask('one?'); await tick();
    assert.deepEqual(deletes, ['["c_1"]']);
    assert.equal(G.status().toDelete, 1, 'kept for later when the delete fails');
    assert.match(G.status().deleteError, /try again/);
    offline = false;
    assert.equal(await G.tidy({ '__Secure-1PSID': 'd' }), 1);
    assert.equal(G.status().toDelete, 0);
    assert.equal(G.status().deleteError, '');

    deletes = [];
    store.set({ myGeminiChats: 'keep' });
    await G.ask('two?'); await tick();
    store.set({ myGeminiChats: 'temporary' });
    await G.ask('three?'); await tick();
    assert.deepEqual(deletes, []);
    assert.deepEqual(asked, [null, null, 1]);
  } finally { net.request = real; store.set({ myGemini: false, myGeminiChats: 'delete', myGeminiCookies: '' }); }
});

test('a connection that drops after the answer arrived still gives the answer; a list question is not told to be brief', async () => {
  const real = net.request;
  store.set({ myGemini: true, myGeminiCookies: '__Secure-1PSID=s; __Secure-1PSIDTS=t' });
  let body = null;
  net.request = (m, url, opts) => {
    if (/RotateCookies/.test(url)) return Promise.resolve({ status: 200, text: '', headers: '' });
    if (/\/app$/.test(url)) return Promise.resolve({ status: 200, text: '"SNlM0e":"TOK"', headers: '' });
    if (/batchexecute/.test(url)) return Promise.resolve({ status: 200, text: '', headers: '' });
    body = decodeURIComponent(opts.body);
    const e = new Error('network error https://gemini.google.com/_/BardChatUi/data/x/StreamGenerate (after 31.0 s, 9 KB in)');
    e.network = true;
    e.partial = streamBody(['- REI package', '- REI package arrives today 2-6pm (Gmail)']) + '\n120\n[["wrb.fr",null,"[nul';
    return Promise.reject(e);
  };
  try {
    const r = await G.ask('List my deliveries', { full: true });
    assert.equal(r.text, '- REI package arrives today 2-6pm (Gmail)');
    assert.equal(r.partial, true);
    assert.doesNotMatch(body, /Brief answer/);
    net.request = (m, url) => /StreamGenerate/.test(url)
      ? Promise.reject(Object.assign(new Error('network error https://gemini.google.com/_/BardChatUi/data/x/StreamGenerate (after 31.0 s, nothing in)'), { network: true }))
      : Promise.resolve({ status: 200, text: '"SNlM0e":"TOK"', headers: '' });
    await assert.rejects(G.ask('again?'), /dropped while Gemini was answering \(after 31\.0 s, nothing in\)/);
  } finally { net.request = real; store.set({ myGemini: false, myGeminiCookies: '' }); }
});
