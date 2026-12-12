const test = require('node:test');
const assert = require('node:assert');

// A fake Pebble whose sendAppMessage fails the messages a test picks.
function fresh(failIf) {
  delete require.cache[require.resolve('../src/pkjs/sender')];
  const sent = [];
  global.Pebble = {
    sendAppMessage(msg, ok, bad) {
      setImmediate(() => { if (failIf(msg)) bad({ error: 'nack' }); else { sent.push(msg); ok(); } });
    }
  };
  return { sender: require('../src/pkjs/sender'), sent };
}
const settle = () => new Promise(r => setTimeout(r, 1200));

test('a picture with a dropped chunk fails once and sends no more of it', async () => {
  const { sender, sent } = fresh(m => m.seq === 1);
  let done = 0, fail = 0;
  sender.sendAll([{ seq: 0 }, { seq: 1 }, { seq: 2 }], 'img', () => done++, () => fail++);
  await settle();
  assert.strictEqual(fail, 1);
  assert.strictEqual(done, 0);
  assert.deepStrictEqual(sent.map(m => m.seq), [0]);
});

test('a whole picture is done, not failed', async () => {
  const { sender } = fresh(() => false);
  let done = 0, fail = 0;
  sender.sendAll([{ seq: 0 }, { seq: 1 }], 'img', () => done++, () => fail++);
  await settle();
  assert.deepStrictEqual([done, fail], [1, 0]);
});

test('a newer batch of the same group replaces the queued one, which reports failed', async () => {
  const { sender } = fresh(() => false);
  let fail = 0, done = 0;
  sender.sendAll([{ seq: 0 }, { seq: 1 }, { seq: 2 }], 'img', null, () => fail++);
  sender.sendAll([{ seq: 0 }], 'img', () => done++);
  await settle();
  assert.deepStrictEqual([fail, done], [1, 1]);
});
