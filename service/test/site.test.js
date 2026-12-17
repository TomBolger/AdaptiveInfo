// The website is bundled into the Worker (src/site.js); it must match public/.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from '../scripts/build-site.mjs';
import worker from '../src/worker.js';

test('src/site.js is up to date with public/ (run `npm run site`)', () => {
  assert.equal(readFileSync(new URL('../src/site.js', import.meta.url), 'utf8'), build());
});

test('pages are served with the security headers', async () => {
  const get = (p) => worker.fetch(new Request('https://hub.test' + p), {}, { waitUntil() {} });
  for (const [p, type] of [['/', 'text/html'], ['/pricing', 'text/html'], ['/pricing/', 'text/html'], ['/style.css', 'text/css'], ['/app.js', 'text/javascript']]) {
    const r = await get(p);
    assert.equal(r.status, 200, p);
    assert.match(r.headers.get('content-type'), new RegExp(type));
    assert.match(r.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
  }
  assert.equal((await get('/nope')).status, 404);
  assert.equal((await get('/_headers')).status, 404);
});
