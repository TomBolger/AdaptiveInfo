const test = require('node:test');
const assert = require('node:assert');
const P = require('../src/pkjs/protocol');
const directions = require('../src/pkjs/directions');
const nav = require('../src/pkjs/nav');
const navmap = require('../src/pkjs/navmap');
const mgeo = require('../src/pkjs/mgeo');
const maps = require('../src/pkjs/maps');
const C = require('../src/pkjs/compose');

// A real OSRM answer (San Francisco, Market St to Maiden Lane), steps on.
const osrm = require('./fixtures/osrm-sf.json').routes[0];
const DEST = { name: 'Maiden Ln', lat: 37.788, lng: -122.4058 };

function route() { return nav.buildRoute(directions.osrmRaw(osrm), DEST); }

// Positions along the route every `step` metres.
function along(r, step) {
  const out = [];
  for (let s = 0; s <= r.total; s += step) {
    let i = 0;
    while (i < r.cum.length - 2 && r.cum[i + 1] < s) i++;
    const t = Math.min(1, (s - r.cum[i]) / Math.max(1, r.cum[i + 1] - r.cum[i]));
    const a = r.points[i], b = r.points[i + 1] || a;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  out.push(r.points[r.points.length - 1]);
  return out;
}

test('OSRM steps become the Routes API shape, then short watch instructions', () => {
  const r = route();
  assert.equal(r.steps.length, 8);   // OSRM's "arrive" step is dropped, as Google has none
  assert.equal(r.source, 'osrm');
  assert.equal(r.steps[0].man, P.MAN.DEPART);
  assert.equal(r.steps[1].man, P.MAN.RIGHT);
  assert.equal(r.steps[1].short, 'Turn right onto 10th St');
  assert.equal(r.steps[2].man, P.MAN.LEFT);
  assert.equal(r.steps[4].short, 'Stay on Larkin St');
  assert.ok(Math.abs(r.total - osrm.distance) < 60, 'route length ' + r.total);
  assert.ok(r.steps.every((s, i) => i === 0 || s.startDist >= r.steps[i - 1].startDist));
});

test('driving the route: next turn, buzz before it, time left, then arrival', () => {
  const r = route();
  const sent = [];
  let arrived = false;
  const n = new nav.Navigator({ route: r, imperial: true, send: s => sent.push(s), reroute: () => assert.fail('no reroute'),
                                onArrive: () => { arrived = true; } });
  let t = Date.now() - 600000;
  const realNow = Date.now;
  try {
    for (const p of along(r, 15)) {
      t += 1500;
      Date.now = () => t;
      n.update(p, 8, t);
    }
  } finally { Date.now = realNow; }
  assert.equal(sent[0].man, P.MAN.DEPART);
  assert.match(sent[0].text, /Market St/);
  const turn = sent.find(s => s.man === P.MAN.RIGHT && /10th St/.test(s.text));
  assert.ok(turn, 'shows the turn onto 10th St');
  assert.match(turn.dist, /ft$/);
  assert.match(turn.remain, /min · [\d.]+ mi$/);
  assert.ok(turn.eta > 0);
  assert.ok(sent.some(s => s.flags & P.NAV_FLAG.ALERT_NOW), 'buzzes at a turn');
  assert.ok(sent.some(s => s.then !== P.MAN.NONE), 'a "then" chip for close turns (Stockton then Maiden Ln)');
  assert.ok(arrived);
  assert.ok(sent[sent.length - 1].flags & P.NAV_FLAG.ARRIVED);
});

test('each turn buzzes once, even when a new route replaces the old one', () => {
  const r = route();
  const sent = [];
  const n = new nav.Navigator({ route: r, imperial: true, send: x => sent.push(x), reroute: () => {} });
  let t = Date.now() - 600000;
  const realNow = Date.now;
  try {
    along(r, 10).forEach((p, i) => {
      t += 1000;
      Date.now = () => t;
      if (i === 40) n.setRoute(route());   // a fresh route mid-drive (same turns)
      n.update(p, 8, t);
    });
  } finally { Date.now = realNow; }
  const buzzes = sent.filter(x => x.flags & (P.NAV_FLAG.ALERT_NOW | P.NAV_FLAG.ALERT_SOON));
  const keys = buzzes.map(x => x.text + '|' + (x.flags & 3));
  assert.equal(new Set(keys).size, keys.length, 'no turn alert repeats: ' + keys.join(', '));
  assert.ok(buzzes.length >= 2 && buzzes.length <= 2 * r.steps.length + 1, String(buzzes.length));
});

test('three fixes off the route ask for a new one', () => {
  const r = route();
  let asked = null;
  const n = new nav.Navigator({ route: r, imperial: false, send: () => {}, reroute: (pos, cb) => { asked = pos; cb(null, r); } });
  n.update(r.points[0], 10);
  const off = [r.points[0][0] + 0.004, r.points[0][1] + 0.004];   // ~500 m away
  n.update(off, 10); n.update(off, 10);
  assert.equal(asked, null);
  n.update(off, 10);
  assert.deepEqual(asked, off);
});

test('the driving map: a rotated cut puts you where the watch draws you', () => {
  const zoom = 16, pos = [37.7749, -122.4194];
  const p = mgeo.project(pos[0], pos[1], zoom);
  // a fake 640 picture: all background, one marked pixel at your position
  const t = { key: 'k', zoom, style: 'light', w: 640, h: 640, px: new Uint8Array(640 * 640), x0: Math.round(p[0]) - 320, y0: Math.round(p[1]) - 320 };
  t.px.fill(0x3F);
  const mx = Math.round(p[0]) - t.x0, my = Math.round(p[1]) - t.y0;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) t.px[(my + dy) * 640 + mx + dx] = 0x30;   // red
  navmap._tiles().length = 0;
  navmap._tiles().push(t);
  return navmap.view({ pos, heading: 75, zoom, w: 240, h: 240, puckX: 120, puckY: 206, style: 'light', key: 'k' }).then(v => {
    const at = (x, y) => { const b = v.img.data[y * v.img.stride + (x >> 1)]; return x & 1 ? b & 15 : b >> 4; };
    const red = mapimage().PALETTES.light.indexOf(0x30);
    assert.equal(at(120, 206), red);
    assert.notEqual(at(120, 100), red);
    const pk = navmap.puckIn(v, pos, 75);
    assert.ok(Math.abs(pk.x - 120) <= 1 && Math.abs(pk.y - 206) <= 1, JSON.stringify(pk));
    assert.equal(pk.head, 0);
    // drive 100 m on at 75°: you move up the picture
    const ahead = [pos[0] + 100 * Math.cos(75 * Math.PI / 180) / 111320, pos[1] + 100 * Math.sin(75 * Math.PI / 180) / (111320 * Math.cos(pos[0] * Math.PI / 180))];
    const pk2 = navmap.puckIn(v, ahead, 75);
    assert.ok(pk2.y < 206 - 30 && Math.abs(pk2.x - 120) < 3, JSON.stringify(pk2));
  });
});
function mapimage() { return require('../src/pkjs/mapimage'); }

test('a Static Maps tile carries the route near it, the destination and your key', () => {
  const r = route();
  const c = mgeo.project(r.points[0][0], r.points[0][1], 16);
  const u = navmap.tileUrl({ zoom: 16, style: 'dark', mapsKey: 'KEY', route: r.points, slow: [], dest: [DEST.lat, DEST.lng] }, c);
  assert.match(u, /size=640x640/);
  assert.match(u, /path=color%3A0x55aaffff/);
  assert.match(u, /markers=size%3Asmall/);
  assert.match(u, /key=KEY$/);
  assert.ok(u.length < 16000);
  // only the part of the route near the picture
  const runs = navmap.runsNear(r.points, c, 16, 200);
  assert.ok(runs.length >= 1 && runs[0].length < r.points.length);
});

test('without a Maps key the roads are turned heading-up', () => {
  const center = { lat: 37.7749, lon: -122.4194 };
  const north = { lat: 37.7749 + 300 / 110540, lon: -122.4194 };
  const proj = maps.projector(center, 450, 90);   // driving east: north is to the left
  const q = proj(north);
  assert.ok(q[0] < 128 - 60 && Math.abs(q[1] - 128) < 2, JSON.stringify(q));
  const up = maps.projector(center, 450, 0)(north);
  assert.ok(Math.abs(up[0] - 128) < 2 && up[1] < 128 - 60);
});

test('the drive session sends turn-by-turn and keeps the map coming', () => {
  const sent = [];
  global.Pebble = { sendAppMessage: (m, ok) => { sent.push(m); setImmediate(ok); } };
  global.navigator = undefined;
  const drive = require('../src/pkjs/drive');
  const r = route();
  const raw = directions.osrmRaw(osrm);
  const start = { lat: r.points[0][0], lon: r.points[0][1] };
  drive.start({ dest: null, mapsKey: '', imperial: true, style: 'light', platform: 'gabbro', roads: () => null, roadName: () => 'Market St' });
  drive.feed(Object.assign({ acc: 8, speed: 12, heading: 45, t: Date.now() }, start));
  return new Promise(res => setTimeout(res, 30)).then(() => {
    const free = sent.filter(m => m.cmd === P.CMD.NAV).pop();
    assert.ok(free.navFlags & P.NAV_FLAG.FREE);
    assert.equal(free.navText, 'Market St');
    assert.equal(free.navSpeed, '27 mph');
    assert.ok(sent.some(m => m.cmd === P.CMD.MAP), 'roads map without a key');
    drive.setDest({ name: 'Maiden Ln', lat: DEST.lat, lon: DEST.lng }, { raw, pts: [start], at: Date.now() });
    drive.feed(Object.assign({ acc: 8, speed: 12, heading: 45, t: Date.now() + 1500 }, { lat: r.points[1][0], lon: r.points[1][1] }));
    return new Promise(res => setTimeout(res, 30));
  }).then(() => {
    const m = sent.filter(x => x.cmd === P.CMD.NAV).pop();
    assert.ok(!(m.navFlags & P.NAV_FLAG.FREE));
    assert.match(m.navText, /Market St|10th St/);
    assert.ok(m.navRemain.length > 3);
    assert.equal(drive.status().to, 'Maiden Ln');
    assert.equal(drive.status().routed, true);
    drive.stop();
    assert.equal(drive.active(), false);
  });
});

test('driving shows the nav view, not cards', () => {
  const l = C.compose({ ctx: P.CTX.DRIVE, now: Date.now(), drive: { to: 'Home' }, events: [] });
  assert.equal(l.cards.length, 1);
  assert.equal(l.cards[0].kind, P.KIND.NAV);
  assert.equal(l.cards[0].size, P.SIZE.FULL);
  assert.equal(l.cards[0].title, 'Home');
});

test('a cut-off card grows into the blank space below it; one that fits stays put', () => {
  const now = Date.now();
  const long = 'Knicks beat the Celtics 112-104; Brunson scored 38 and the Garden sold out for the first home playoff game since May.';
  const l = C.compose({ ctx: P.CTX.IDLE, now, events: [], idleCards: 'weather', weather: { temp: 4, text: 'Cloudy', icon: 3, high: 6, low: 1 },
                        feed: [{ title: 'Knicks win', body: long, icon: 'spark', useful: 7 }] });
  const f = l.cards.find(c => c.id === C.ID.FEED);
  const w = l.cards.find(c => c.id === C.ID.WEATHER);
  assert.equal(f.size, P.SIZE.L, 'the long story takes three rows');
  assert.equal(w.size, P.SIZE.S, 'weather fits in one');
  assert.equal(f.body, long, 'and nothing is cut on the phone side (the watch scrolls what does not fit)');
});

test('the feed: personal question, cleaned cards, a different pair every 10 minutes', () => {
  const feed = require('../src/pkjs/feed');
  const now = new Date(2026, 11, 10, 15, 40).getTime();
  const q = feed.personalQuestion({ now, ctx: 'idle', place: 'home', pos: { lat: 40.7128, lon: -74.006 },
                                    weather: { temp: 4, text: 'Cloudy', high: 6, low: 1 }, events: [], recent: ['Knicks win'] });
  assert.match(q, /Thursday Dec 10 2026, 15:40/);
  assert.match(q, /at home \(near 40\.713, -74\.006\)/);
  assert.match(q, /Already shown lately \(pick other things\): Knicks win/);
  assert.match(q, /Reply with only this JSON/);
  const cards = feed.clean({ cards: [
    { title: 'Dinner: miso salmon', body: '**20 min**, you have salmon from Tuesday\'s FreshDirect order', icon: 'fork', until: '19:00' },
    { title: 'Tree lighting', body: 'Bryant Park, 6pm tonight', icon: 'unknown' },
    { title: 'No body' },
    { title: 'Flu shot', body: 'CVS reminder from your email: book by Friday', icon: 'alert' },
    { title: 'Holiday party', body: 'Friday at 7 at Dana\'s', icon: 'calendar' },
    { title: 'Snow Saturday', body: '6-9 in. forecast', icon: 'mountain' },
    { title: 'Pho Basil', body: 'Pho Basil, 177A Massachusetts Ave, Boston, MA 02115. Big bowls, 10 min away', icon: 'fork' }
  ] }, now);
  assert.equal(cards.length, 4, 'no cards about other days');
  assert.equal(cards[3].body, 'Pho Basil. Big bowls, 10 min away', 'no street address');
  assert.equal(cards[0].body, '20 min, you have salmon from Tuesday\'s FreshDirect order');
  assert.equal(cards[1].icon, 'spark');
  assert.equal(new Date(cards[0].until).getHours(), 19);
  const a = feed.pick({ cards }, now, 2), b = feed.pick({ cards }, now + 600000, 2);
  assert.equal(a.length, 2);
  assert.notDeepEqual(a.map(c => c.title), b.map(c => c.title));
  assert.equal(feed.pick({ cards }, new Date(2026, 11, 10, 19, 30).getTime(), 5).length, 3, 'dinner idea expires at 19:00');
  assert.match(q, /15:40 \(afternoon\)/);
  assert.match(q, /news headline only as a last resort/i);
});

test('with your Gemini account linked, the feed asks it (not the API) and shows what it says', () => {
  const store = require('../src/pkjs/store');
  const mygemini = require('../src/pkjs/mygemini');
  const feed = require('../src/pkjs/feed');
  const mem = {};
  global.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
  store.set({ myGemini: true, myGeminiCookies: '__Secure-1PSID=x', geminiKey: '' });
  const realEnabled = mygemini.enabled, realAsk = mygemini.ask;
  let asked = null;
  mygemini.enabled = () => true;
  mygemini.ask = q => { asked = q; return Promise.resolve({ text: '```json\n{"cards":[{"title":"Pad see ew tonight","body":"You have rice noodles and broccoli; 20 minutes","icon":"fork"}]}\n```', images: [] }); };
  feed.forget();
  return feed.get({ now: Date.now(), ctx: 'home', place: 'home', events: [] }).then(set => {
    assert.match(asked, /I'm glancing at my smartwatch/);
    assert.equal(set.source, 'my-gemini');
    assert.equal(set.cards[0].title, 'Pad see ew tonight');
    assert.equal(feed.status().cards, 1);
  }).finally(() => { mygemini.enabled = realEnabled; mygemini.ask = realAsk; store.set({ myGemini: false, myGeminiCookies: '' }); });
});

test('busy: the watch hears "thinking" once when asks start and once when the last one ends', async () => {
  const busy = require('../src/pkjs/busy');
  busy._reset();
  const heard = [];
  busy.onChange(on => heard.push(on));
  let finish;
  const a = busy.track(new Promise(r => { finish = r; }));
  const b = busy.track(Promise.reject(new Error('x'))).catch(() => {});
  await b;
  assert.deepEqual(heard, [true]);
  finish(1);
  await a;
  assert.deepEqual(heard, [true, false]);
  busy._reset();
});

test('no street addresses on cards', () => {
  const text = require('../src/pkjs/text');
  assert.equal(text.noAddress('Dinner at Shake Shack (200 Boylston St)'), 'Dinner at Shake Shack');
  assert.equal(text.noAddress("Mani's Thai on Commonwealth Avenue has pad see ew"), "Mani's Thai has pad see ew");
  assert.equal(text.noAddress('Bake 25 min at 400°F; serves 4'), 'Bake 25 min at 400°F; serves 4');
  assert.equal(text.placeName("Joe's Pizza, 12 Main St, Town"), "Joe's Pizza");
  assert.equal(text.placeName('12 Main St, Town'), '');
});

test('a guess is never where you set off, waits for a direction, and is dropped when you drive away', () => {
  global.localStorage = global.localStorage || { _d: {}, getItem(k) { return this._d[k] || null; }, setItem(k, v) { this._d[k] = String(v); } };
  const trips = require('../src/pkjs/trips');
  const drive = require('../src/pkjs/drive');
  const work = { lat: 37.7900, lon: -122.4000 }, home = { lat: 37.7500, lon: -122.4000 };   // home 4.4 km south
  const lunch = { lat: 37.7900, lon: -122.3500 };                                           // 4.4 km east
  // Leaving work: the meeting at work and the plan to "go to work" are where you're leaving.
  assert.equal(trips.guess({ origin: work, pos: { lat: 37.7895, lon: -122.4000 }, work, home,
    event: { name: 'Standup', pos: work }, trip: { name: 'Work', pos: { lat: 37.7903, lon: -122.4004 } } }), null);
  // Barely moving away: no direction yet, so no guess (home isn't assumed).
  assert.equal(trips.guess({ origin: work, pos: { lat: 37.7880, lon: -122.4000 }, work, home }), null);
  // 2 km south, still heading south: home.
  const south = trips.guess({ origin: work, pos: { lat: 37.7720, lon: -122.4000 }, work, home });
  assert.equal(south.name, 'Home');
  assert.equal(south.kind, 'direction');
  // 2 km east instead: not home, and nothing else that way that you go to.
  assert.equal(trips.guess({ origin: work, pos: { lat: 37.7900, lon: -122.3770 }, work, home }), null);
  // A place you often drive to around this hour, that way: that.
  const noon = new Date(2026, 11, 10, 12, 10).getTime();
  for (let i = 0; i < 4; i++) trips.record(lunch, new Date(2026, 11, 1 + i, 12, 20).getTime(), 'Burger Barn');
  const east = trips.guess({ origin: work, pos: { lat: 37.7900, lon: -122.3770 }, now: noon, work, home, habits: trips.list() });
  assert.equal(east.name, 'Burger Barn');
  // ...unless you already drove away from it this trip.
  assert.equal(trips.guess({ origin: work, pos: { lat: 37.7900, lon: -122.3770 }, now: noon, work, home, habits: trips.list(),
    rejected: [lunch] }), null);

  // In the car: a guessed destination you keep driving away from is dropped, and you get the plain map.
  const sent = [];
  const sender = require('../src/pkjs/sender');
  sender.send = (m) => sent.push(m);
  let gaveUp = null;
  drive.start({ dest: null, platform: 'gabbro', onGiveUp: (d, why) => { gaveUp = { d, why }; }, roadName: () => 'Main St' });
  drive.setDest({ name: 'Work', lat: work.lat, lon: work.lon, guess: true }, null);
  let t = Date.now();
  for (let k = 0; k <= 12; k++) {   // 200 m a step, due south, away from work
    t += 10000;
    drive.feed({ lat: 37.7880 - k * 0.0018, lon: -122.4000, speed: 15, heading: 180, t });
  }
  assert.ok(gaveUp, 'gave up');
  assert.equal(gaveUp.d.name, 'Work');
  assert.equal(drive.dest(), null);
  assert.ok(sent.some(m => m.navText === 'Main St'), 'back to the plain map');
  // Somewhere you said you're going stays through a detour that long.
  gaveUp = null;
  drive.setDest({ name: 'Home', lat: 37.70, lon: -122.30, guess: false }, null);
  for (let k = 0; k <= 12; k++) { t += 10000; drive.feed({ lat: 37.7650 + k * 0.0018, lon: -122.4000, speed: 15, t }); }
  assert.equal(gaveUp, null);
  assert.equal(drive.dest().name, 'Home');
  drive.stop();
});

test('the next big map picture is fetched before the view needs it', () => {
  const zoom = 16, pos = [37.7749, -122.4194], p = mgeo.project(pos[0], pos[1], zoom);
  const o = { pos, heading: 0, zoom, w: 260, h: 240, puckX: 113, puckY: 186, style: 'light', key: 'k', mapsKey: 'KEY' };
  // the picture you're on: centred a little ahead of you, as view() fetches it
  navmap._tiles().length = 0;
  navmap._tiles().push({ key: 'k', zoom, style: 'light', w: 640, h: 640, px: new Uint8Array(640 * 640), x0: Math.round(p[0]) - 320, y0: Math.round(p[1]) - 420 });
  const asked = [];
  global.XMLHttpRequest = function () { this.open = (m, u) => asked.push(u); this.setRequestHeader = () => {}; this.send = () => {}; this.abort = () => {}; };
  assert.equal(navmap.prefetch(o, 20), false);           // the next view is still on it
  assert.equal(asked.length, 0);
  assert.equal(navmap.prefetch(o, 300), true);           // 300 px on it isn't: get the next one now
  assert.equal(asked.length, 1);
  assert.match(asked[0], /staticmap\?center=/);
  navmap.prefetch(o, 300);                               // asked already: not twice
  assert.equal(asked.length, 1);
  navmap.clear();
});

test('driving: the watch only hears what changed', () => {
  const drive = require('../src/pkjs/drive');
  const base = { navText: 'Turn left onto Main St', navDist: '0.3 mi', navRemain: '4.1 mi', navEta: 1800000000,
                 navMan: 2, navThen: 0, navFlags: 0, navSpeed: '30 mph', navImg: 7, navX: 100, navY: 150, navHead: 0 };
  const last = { msg: base, at: Date.now() };
  assert.equal(drive.worthSending(base, null), true);
  assert.equal(drive.worthSending(Object.assign({}, base), last), false);                 // stopped at a light
  assert.equal(drive.worthSending(Object.assign({}, base, { navY: 149 }), last), false);  // a pixel: wait
  assert.equal(drive.worthSending(Object.assign({}, base, { navY: 146 }), last), true);   // visibly moved
  assert.equal(drive.worthSending(Object.assign({}, base, { navHead: 12 }), last), true); // turned
  assert.equal(drive.worthSending(Object.assign({}, base, { navDist: '0.2 mi' }), last), true);
  assert.equal(drive.worthSending(Object.assign({}, base, { navEta: base.navEta + 20 }), last), false);  // same minute
  assert.equal(drive.worthSending(Object.assign({}, base, { navEta: base.navEta + 90 }), last), true);
  assert.equal(drive.worthSending(Object.assign({}, base, { navSpeed: '31 mph' }), last), false);
  assert.equal(drive.worthSending(Object.assign({}, base, { navSpeed: '31 mph' }), { msg: base, at: Date.now() - 5000 }), true);
  assert.equal(drive.worthSending(Object.assign({}, base), { msg: base, at: Date.now() - 31000 }), true);
});

test('driving map: run-length pictures round-trip and shrink a flat map', () => {
  const mi = require('../src/pkjs/mapimage');
  const w = 300, h = 200, px = new Uint8Array(w * h).fill(0x3F);
  for (let y = 0; y < h; y++) { px[y * w + 150] = 0x15; px[y * w + 151] = 0x15; px[y * w + (y % w)] = 0x00; }
  for (let x = 40; x < 56; x++) px[100 * w + x] = x & 1 ? 0x30 : 0x0C;   // a noisy stretch: literals
  const r = mi.packRle(px, w, h, 'light'), raw = mi.packBase(px, w, h, 'light');
  assert.ok(r.data.length < raw.data.length / 4, r.data.length + ' vs ' + raw.data.length);
  const back = mi.unpackRle(r.data, w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = raw.data[y * raw.stride + (x >> 1)];
    assert.equal(back[y * w + x], x & 1 ? v & 15 : v >> 4);
  }
});

test('driving map: you stay put and the next picture comes before the edge', () => {
  const drive = require('../src/pkjs/drive');
  const L = drive.layout('gabbro');
  const tune = { ahead: 150, side: 48, turn: 30, lead: 12 };
  const sh = { zoom: 16, heading: 90, w: L.w + 96, h: L.h + 150, side: 48, ahead: 150 };
  const at = (dy, dx) => ({ x: L.puckX + 48 + (dx || 0), y: L.puckY + 150 - dy });
  assert.equal(drive.pictureOk(sh, at(0), L, 16, 90, 13, 37.8, tune), true);     // just arrived
  assert.equal(drive.pictureOk(sh, at(60), L, 16, 90, 13, 37.8, tune), true);    // 60 px on: plenty left
  assert.equal(drive.pictureOk(sh, at(150), L, 16, 90, 13, 37.8, tune), false);  // under the banner's reach at speed: next
  assert.equal(drive.pictureOk(sh, at(150), L, 16, 90, 0, 37.8, tune), true);    // ... but stopped there, fine
  assert.equal(drive.pictureOk(sh, at(20, 40), L, 16, 90, 13, 37.8, tune), false); // drifted to the side
  assert.equal(drive.pictureOk(sh, at(20), L, 16, 125, 13, 37.8, tune), false);  // turned
  assert.equal(drive.pictureOk(sh, at(20), L, 15, 90, 13, 37.8, tune), false);   // zoomed out
  const s = drive.pictureSizes(150, 48);
  assert.deepEqual(s[0], { ahead: 150, side: 48 });
  assert.ok(s[s.length - 1].ahead < 30);
});
