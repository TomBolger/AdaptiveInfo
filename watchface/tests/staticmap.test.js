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

test('the picture is cut so the route fills the box the watch fitted it to', () => {
  const pts = [{ lat: 40.70, lon: -74.00 }, { lat: 40.71, lon: -73.99 }, { lat: 40.735, lon: -73.985 }];
  const area = { x: 96, y: 10, w: 90, h: 68, W: 200, H: 88 };
  const t = staticmap.tripUrl({ area, style: 'dark', key: 'KEY', pts });
  const plan = t.plan;
  assert.ok(plan.k >= 1 && plan.k < 2);
  assert.match(t.url, new RegExp('zoom=' + plan.zoom + '&size=' + plan.w + 'x' + plan.h + '&scale=1&format=png'));
  assert.ok(!/path=|markers=/.test(t.url));   // the watch draws the route and its ends
  assert.match(t.url, /key=KEY$/);
  // where each end of the route lands on the shrunk card-sized picture
  const c = staticmap.project(plan.center[0], plan.center[1], plan.zoom);
  const at = p => { const q = staticmap.project(p.lat, p.lon, plan.zoom); return [(q[0] - c[0] + plan.w / 2) / plan.k, (q[1] - c[1] + plan.h / 2) / plan.k]; };
  const xs = pts.map(at);
  const x0 = Math.min(...xs.map(q => q[0])), x1 = Math.max(...xs.map(q => q[0]));
  const y0 = Math.min(...xs.map(q => q[1])), y1 = Math.max(...xs.map(q => q[1]));
  // north-south: it fills the box's height, centred across its width
  assert.ok(Math.abs(y0 - area.y) < 0.5 && Math.abs(y1 - (area.y + area.h)) < 0.5, y0 + ' ' + y1);
  assert.ok(Math.abs((x0 + x1) / 2 - (area.x + area.w / 2)) < 0.5);
  assert.ok(x1 - x0 <= area.w);
});

test('a picture shrinks to the card, keeping its colours', () => {
  const rgb = new Uint8Array(4 * 2 * 3);
  for (let i = 0; i < 8; i++) rgb.set(i % 4 < 2 ? [255, 0, 0] : [0, 0, 255], i * 3);
  const s = staticmap.shrink({ width: 4, height: 2, rgb }, 2, 1);
  assert.deepEqual(Array.from(s.rgb), [255, 0, 0, 0, 0, 255]);
});

test('the picture key is the one the watch computes', () => {
  // draw_trip in ui.c: ((rect * 31 + frame) * 2654435761 >> 17) | 0x8000, all uint32
  assert.equal(staticmap.areaKey({ x: 96, y: 10, w: 90, h: 68, W: 200, H: 88 }), 34809);
});

test('the trip card shows the picture when there is one', () => {
  const sc = [...Array(demo.count).keys()].map(i => demo.scene(i, Date.now())).find(s => s.name === 'School run');
  sc.data.map = Object.assign({}, sc.data.map, { picture: true });
  const map = C.compose(sc.data).cards.find(c => c.kind === 3);
  assert.equal(map.value, -3);
});

test('at the desk your calendar is one card, without the event the trip card already shows', () => {
  const now = new Date().setHours(12, 0, 0, 0), scenes = [...Array(demo.count).keys()].map(i => demo.scene(i, now));
  const d = scenes.find(s => s.name === 'School run').data;
  const h = 3600000;
  const pickup = { title: 'Pick up Sam', location: 'Roosevelt Elementary School, Spokane', start: d.trip.leave + 0.25 * h, end: d.trip.leave + 0.5 * h };
  const cal = ds => C.compose(ds).cards.filter(c => c.rate === 'next' || c.rate === 'agenda' || c.rate === 'free');
  // three events, one of them the trip's: the other two as one list
  d.events = [{ title: 'Standup', start: now + 0.3 * h, end: now + 0.5 * h }, pickup,
              { title: 'Design review', start: now + 3 * h, end: now + 3.5 * h }];
  let c = cal(d);
  assert.equal(c.length, 1);
  assert.equal(c[0].kind, 2);
  assert.deepEqual(c[0].items.split('\n').map(x => x.split('\t')[0]), ['Standup', 'Design review']);
  assert.ok(C.compose(d).cards.some(x => x.kind === 3));
  // only the trip's event: no calendar card at all
  d.events = [pickup];
  assert.equal(cal(d).length, 0);
  // one other: a one-row card for it
  d.events = [pickup, { title: 'Design review', start: now + 3 * h, end: now + 3.5 * h }];
  c = cal(d);
  assert.equal(c.length, 1);
  assert.match(c[0].body, /Design review/);
});

test('the trip card\'s event: named by the planner, else by place and time', () => {
  const h = 3600000, leave = 1e12;
  const trip = { to: 'Roosevelt Elementary, Spokane, WA', leave, route: { durationS: 600 } };
  const call = { title: 'Call with Bo', start: leave + 0.2 * h };                                       // no place: not a destination
  const pick = { title: 'Pickup', location: 'Roosevelt Elementary School', start: leave + 0.3 * h };
  const later = { title: 'Dinner', location: 'Roosevelt Elementary', start: leave + 4 * h };
  assert.equal(C.tripEvent(trip, [call, pick, later]), pick);
  assert.equal(C.tripEvent(Object.assign({ event: 'Dinner' }, trip), [call, pick, later]), later);
  assert.equal(C.tripEvent(trip, [call]), null);
  assert.equal(C.tripEvent(Object.assign({}, trip, { to: 'Somewhere else' }), [call, { title: 'Dentist', location: 'Main St', start: leave + 0.3 * h }]).title, 'Dentist');
});
