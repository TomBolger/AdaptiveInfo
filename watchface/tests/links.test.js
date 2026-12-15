// Connector links, one per assistant (knowledge.js): kept on the phone, each made and cut off on its own.
global.localStorage = { _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
const test = require('node:test');
const assert = require('node:assert');
const store = require('../src/pkjs/store');
const net = require('../src/pkjs/net');
const K = require('../src/pkjs/knowledge');

test('the link from before named links is kept as "First link"; a link for Billy leaves it working; cut off removes one', async () => {
  localStorage._d = {};
  store.set({ relayUrl: 'https://relay.example', relayOn: true });
  store.setJson('ai.relay.connector', 'https://relay.example/mcp/aaa.old');
  assert.deepEqual(K.links().map((l) => l.name), ['First link']);
  const posted = [];
  const keep = net.postJson;
  net.postJson = (url, body) => {
    posted.push({ url, body });
    if (/connector$/.test(url)) return Promise.resolve({ url: 'https://relay.example/mcp/aaa.' + body.name.toLowerCase(), id: 'id' + body.name, name: body.name });
    if (/cutoff$/.test(url)) return Promise.resolve({ links: [{ id: 'idBilly', name: 'Billy', at: 1, used: 5 }] });
    return Promise.resolve({ rev: 'r', items: [], notes: [], links: [{ id: 'first', name: 'First link', used: 9 }, { id: 'idBilly', name: 'Billy', used: 0 }] });
  };
  try {
    await K.newConnector('Billy');
    assert.deepEqual(K.links().map((l) => l.name), ['First link', 'Billy']);
    assert.equal(K.connector(), 'https://relay.example/mcp/aaa.old', 'the first link still drives the face');
    await K.newConnector('Billy');
    assert.equal(K.links().filter((l) => l.name === 'Billy').length, 1, 'a new link for Billy replaces only Billy\'s');
    await K.sync(null, null, true);
    const s = K.status().links;
    assert.equal(s[0].used, 9);
    assert.equal(s[1].ingest, 'https://relay.example/ingest/aaa.billy');
    await K.cutOff('first');
    assert.deepEqual(K.links().map((l) => l.name), ['Billy']);
    assert.equal(K.connector(), 'https://relay.example/mcp/aaa.billy');
    assert.deepEqual(posted.filter((p) => /cutoff$/.test(p.url)).map((p) => p.body), [{ id: 'first' }]);
  } finally { net.postJson = keep; }
});
