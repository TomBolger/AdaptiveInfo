const test = require('node:test');
const assert = require('node:assert');
const zlib = require('node:zlib');
const mapimage = require('../src/pkjs/mapimage');
const staticmap = require('../src/pkjs/staticmap');
const C = require('../src/pkjs/compose');
const demo = require('../src/pkjs/demo');

// A real 8-bit RGB PNG, built the long way, with every filter type.
function png(w, h, pix) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = b => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = [];
  for (let y = 0; y < h; y++) {
    raw.push(y % 2);   // filters 0 and 1 (Sub)
    for (let x = 0; x < w; x++) {
      for (let ch = 0; ch < 3; ch++) {
        const v = pix(x, y)[ch];
        raw.push(y % 2 ? (v - (x ? pix(x - 1, y)[ch] : 0)) & 255 : v);
      }
    }
  }
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.from(raw))), chunk('IEND', Buffer.alloc(0))]));
}

test('a Static Maps PNG becomes a 16-colour watch picture', () => {
  // white map, a grey road, green (route) and red (jam) pixels
  const pix = (x, y) => y === 2 ? [170, 170, 170] : x === 3 ? [0, 255, 0] : x === 4 ? [255, 0, 0] : [255, 255, 255];
  const img = mapimage.decodePNG(png(7, 5, pix));
  assert.equal(img.width, 7);
  assert.deepEqual(Array.from(img.rgb.slice(3 * 3, 3 * 3 + 3)), [0, 255, 0]);
  const p = mapimage.pack(img, 'light');
  assert.equal(p.stride, 4);
  assert.equal(p.palette.length, 16);
  const at = (x, y) => { const b = p.data[y * p.stride + (x >> 1)]; return p.palette[x & 1 ? b & 15 : b >> 4] & 0x3f; };
  assert.equal(at(0, 0), 0x3f);   // white
  assert.equal(at(3, 0), 0x0c);   // green
  assert.equal(at(4, 0), 0x30);   // red
  assert.equal(at(0, 2), 0x2a);   // light grey road
});

test('the picture URL fits the route and draws it by traffic', () => {
  const pts = [{ lat: 40.70, lon: -74.00 }, { lat: 40.71, lon: -73.99 }, { lat: 40.72, lon: -73.98 }];
  const u = staticmap.url({ w: 208, h: 88, style: 'dark', key: 'KEY', pts, segs: [{ level: 0, pts: pts.slice(0, 2) }, { level: 2, pts: pts.slice(1) }] });
  assert.match(u, /^https:\/\/maps\.googleapis\.com\/maps\/api\/staticmap\?center=40\.71/);
  assert.match(u, /size=208x88&scale=1&format=png/);
  const paths = u.split('&').filter(q => q.startsWith('path='));
  assert.equal(paths.length, 2);
  assert.match(decodeURIComponent(paths[1]), /^path=color:0xff0000ff\|weight:4\|enc:/);
  assert.equal(u.split('&').filter(q => q.startsWith('markers=')).length, 2);
  assert.match(u, /key=KEY$/);
  assert.ok(u.length < 16000);
});

test('the trip card shows the picture when there is one', () => {
  const sc = [...Array(demo.count).keys()].map(i => demo.scene(i, Date.now())).find(s => s.name === 'School run');
  sc.data.map = Object.assign({}, sc.data.map, { picture: true });
  const map = C.compose(sc.data).cards.find(c => c.kind === 3);
  assert.equal(map.value, -3);
});
