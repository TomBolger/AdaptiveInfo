// Bundles public/ into src/site.js, so the Worker serves the website itself (no Workers Assets
// upload). Run after changing anything in public/: `npm run site`. A test checks it's up to date.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', svg: 'image/svg+xml' };

export function build() {
  const dir = join(root, 'public');
  const files = {};
  for (const name of readdirSync(dir).sort()) {
    const ext = name.split('.').pop();
    if (!TYPES[ext]) continue;
    files['/' + name] = { type: TYPES[ext], body: readFileSync(join(dir, name), 'utf8') };
  }
  // _headers: one "/*" block of "Name: value" lines, applied to every page.
  const headers = {};
  for (const line of readFileSync(join(dir, '_headers'), 'utf8').split('\n')) {
    const m = /^\s+([A-Za-z-]+):\s*(.+)$/.exec(line);
    if (m) headers[m[1]] = m[2].trim();
  }
  return '// Generated from public/ by scripts/build-site.mjs. Do not edit; run `npm run site`.\n' +
    'export var HEADERS = ' + JSON.stringify(headers, null, 1) + ';\n' +
    'export var FILES = ' + JSON.stringify(files, null, 1) + ';\n';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(join(root, 'src/site.js'), build());
  console.log('src/site.js written');
}
