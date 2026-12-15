const test = require('node:test');
const assert = require('node:assert');

// A fake XMLHttpRequest: each request takes the next scripted outcome.
function fakeXhr(outcomes) {
  const seen = [];
  global.XMLHttpRequest = function () {
    const x = this, o = outcomes.shift();
    x.open = (m, u) => seen.push(m + ' ' + u);
    x.setRequestHeader = () => {};
    x.abort = () => {};
    x.getAllResponseHeaders = () => '';
    x.send = () => setTimeout(() => {
      if (o === 'drop') { x.status = 0; x.onerror(); return; }
      x.status = o.status; x.responseText = o.text; x.onload();
    }, 1);
  };
  return seen;
}

test('a dropped connection is tried again once, and says how long it took', async () => {
  const net = require('../src/pkjs/net');
  let seen = fakeXhr(['drop', { status: 200, text: '{"a":1}' }]);
  assert.deepEqual(await net.getJson('https://x.test/a'), { a: 1 });
  assert.equal(seen.length, 2);
  seen = fakeXhr(['drop', 'drop']);
  await assert.rejects(net.getJson('https://x.test/b?key=SECRET'), e => /^network error https:\/\/x\.test\/b \(after \d+\.\d s, nothing in\)$/.test(e.message));
  seen = fakeXhr(['drop']);
  await assert.rejects(net.postJson('https://x.test/c', {}), /network error/);   // POSTs aren't repeated unless asked
  assert.equal(seen.length, 1);
});

test('the connection test names what fails and never shows a key', async () => {
  const store = require('../src/pkjs/store');
  const real = store.get;
  store.get = () => ({ geminiKey: 'GKEY', mapsKey: 'MKEY' });
  fakeXhr([{ status: 204, text: '' }, { status: 200, text: '{}' },
           { status: 400, text: '{"error":{"message":"API key not valid: GKEY"}}' }, 'drop', { status: 200, text: '{}' }]);
  const list = await require('../src/pkjs/nettest').run();
  store.get = real;
  assert.deepEqual(list.map(r => r.name), ['Internet (google.com)', 'OpenStreetMap router', 'Gemini API key', 'Maps Static API', 'Routes API']);
  assert.equal(list[2].detail, 'HTTP 400: API key not valid: …');
  assert.match(list[3].detail, /^network error \(after/);
  assert.ok(list.every(r => !/GKEY|MKEY/.test(r.detail)));
});
