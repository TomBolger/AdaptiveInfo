// Billy Companion knows the face's messages by their numbers (its FaceLink.kt). The SDK numbers array
// keys ("widget[3]") first, then the rest in package.json's order, so adding or moving a key renumbers
// others and Billy silently hears nothing. New keys go at the end of the list, and never as an array.
const test = require('node:test');
const assert = require('node:assert');
const keys = require('../package.json').pebble.messageKeys;

function numbered(list) {   // as the SDK's process_message_keys.py does
  const out = {};
  let n = 10000;
  list.filter((k) => k.includes(']')).forEach((k) => { const m = /^(\w+)\[(\d+)\]$/.exec(k); out[m[1]] = n; n += Number(m[2]); });
  list.filter((k) => !k.includes(']')).forEach((k) => { out[k] = n++; });
  return out;
}

test('the numbers Billy Companion was built with are still the face\'s', () => {
  const k = numbered(keys);
  assert.deepStrictEqual([k.cmd, k.cxKind, k.cxId, k.cxPart, k.cxOf, k.cxText], [10003, 10100, 10101, 10102, 10103, 10104]);
});
