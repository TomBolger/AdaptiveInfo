// Your Tesla, read only: linking keeps only the Tesla app's details, reading follows the car's
// navigation, it never wakes a sleeping car, and the car's wants become cards.
const test = require('node:test');
const assert = require('node:assert');
global.localStorage = { _d: {}, getItem(k) { return this._d[k] || null; }, setItem(k, v) { this._d[k] = String(v); } };
const net = require('../src/pkjs/net');
const T = require('../src/pkjs/tesla');

const VIN = '5YJ3E1EA0KF004321';
const HOME = { lat: 47.65, lon: -117.42 };
const APP = { clientId: 'cid', clientSecret: 'sec', domain: 'x.github.io', region: 'na', redirectUri: 'https://x.github.io/tesla-remote/',
              relay: 'https://relay.example', vin: VIN, vehicles: [{ vin: VIN, name: 'Blue' }], carName: 'Blue' };

function reset() { localStorage._d = {}; Object.assign(T._st, { at: 0, busy: false, error: null, parkedAt: 0 }); }
function signedIn() {
  T.link(APP);
  localStorage.setItem('ai.tesla.tokens', JSON.stringify({ access: 'A', refresh: 'R', expiresAt: Date.now() + 3600e3 }));
}
function car(over) {
  const d = { drive_state: { latitude: HOME.lat, longitude: HOME.lon, shift_state: 'D', speed: 30 },
              charge_state: { battery_level: 72, battery_range: 210, charging_state: 'Disconnected', charge_limit_soc: 80 },
              vehicle_state: { locked: true, df: 0, pf: 0, dr: 0, pr: 0, ft: 0, rt: 0, fd_window: 0, fp_window: 0, rd_window: 0, rp_window: 0 } };
  for (const k of Object.keys(over || {})) Object.assign(d[k], over[k]);
  return d;
}
function stubNet(answer) {
  const calls = [];
  net.request = (method, url, opts) => { calls.push({ method, url, opts }); const r = answer(url, method); return Promise.resolve({ status: r[0], text: JSON.stringify(r[1]) }); };
  return calls;
}

test('linking keeps the Tesla app and car, never anyone else\'s sign-in', () => {
  reset();
  const kept = T.link(Object.assign({ tokens: { refresh: 'theirs' }, carKey: 'secret', extra: 1 }, APP));
  assert.deepEqual(Object.keys(kept).sort(), ['base', 'carName', 'clientId', 'clientSecret', 'domain', 'redirectUri', 'region', 'relay', 'vehicles', 'vin']);
  assert.equal(localStorage.getItem('ai.tesla.tokens'), '{}');
  assert.ok(T.linked() && !T.signedIn());
  const url = T.signInUrl();
  assert.match(url, /^https:\/\/auth\.tesla\.com\/oauth2\/v3\/authorize\?/);
  assert.match(url, /state=ai/);
  assert.match(url, /scope=openid%20offline_access%20vehicle_device_data%20vehicle_location/);
  assert.throws(() => T.link({ clientId: 'x' }), /no Tesla app/);
});

test('the car\'s route is the destination while you are in it; a car far away is not yours right now', async () => {
  reset(); signedIn();
  const calls = stubNet(url => [200, { response: car({ drive_state: { active_route_destination: 'Costco', active_route_latitude: 47.7, active_route_longitude: -117.4, active_route_minutes_to_arrival: 12 } }) }]);
  const now = Date.now();
  const r = await T.tick({ now, driving: true, pos: HOME });
  assert.ok(r, 'read the car');
  assert.equal(calls.length, 1, 'driving: reads straight away, no awake check');
  assert.match(calls[0].url, /^https:\/\/relay\.example\/fleet-api\.prd\.na\.vn\.cloud\.tesla\.com\/api\/1\/vehicles\/5YJ3E1EA0KF004321\/vehicle_data\?endpoints=/);
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer A');
  const d = T.destination(HOME, now);
  assert.equal(d.name, 'Costco'); assert.equal(d.lat, 47.7); assert.equal(d.mins, 12);
  assert.equal(T.destination({ lat: 47.0, lon: -117.42 }, now), null, '70 km away');
  assert.equal(T.destination(HOME, now + 10 * 60000), null, 'an old reading says nothing');
  assert.equal(await T.tick({ now: now + 20000, driving: true, pos: HOME }), null, 'once a minute while driving');
  assert.equal(calls.length, 1);
});

test('at speed, the phone\'s fix and the car\'s reading are a minute apart: still your car', async () => {
  reset(); signedIn();
  stubNet(() => [200, { response: car({ drive_state: { active_route_destination: 'Costco', active_route_latitude: 47.7, active_route_longitude: -117.4 } }) }]);
  const now = Date.now();
  await T.tick({ now, driving: true, pos: HOME });
  const on = { lat: HOME.lat + 0.0135, lon: HOME.lon, t: now + 55000 };   // 1.5 km on, 55 s later (60 mph)
  assert.equal(T.destination(on, now + 55000).name, 'Costco');
  assert.equal(T.destination({ lat: HOME.lat + 0.0135, lon: HOME.lon, t: now }, now), null, 'the same distance at the same moment is another car');
});

test('a refusal of the car\'s location is asked again after a few hours', async () => {
  reset(); signedIn();
  let refuse = true;
  const calls = stubNet(url => /location_data/.test(decodeURIComponent(url)) && refuse ? [403, { error: 'missing scopes' }] : [200, { response: car() }]);
  const now = Date.now();
  await T.tick({ now, driving: true, pos: HOME });
  assert.ok(T.status().noLocation);
  const cfg = JSON.parse(localStorage.getItem('ai.tesla.cfg'));
  cfg.noLocationAt = Date.now() - 7 * 3600e3; localStorage.setItem('ai.tesla.cfg', JSON.stringify(cfg));
  refuse = false; T._st.at = 0;
  await T.tick({ now: now + 61000, driving: true, pos: HOME });
  assert.ok(!T.status().noLocation);
  assert.match(decodeURIComponent(calls[calls.length - 1].url), /location_data/);
});

test('driving with no route says so (the face then stops following the old one)', async () => {
  reset(); signedIn();
  stubNet(() => [200, { response: car() }]);
  const now = Date.now();
  await T.tick({ now, driving: true, pos: HOME });
  assert.deepEqual(T.destination(HOME, now), { none: true });
});

test('parked: asks whether the car is awake first, and never reads an asleep car', async () => {
  reset(); signedIn();
  const calls = stubNet(url => /vehicle_data/.test(url) ? [200, { response: car() }] : [200, { response: { state: 'asleep' } }]);
  const now = Date.now();
  assert.equal(await T.tick({ now, driving: false, pos: HOME }), null);
  assert.equal(calls.length, 1);
  assert.doesNotMatch(calls[0].url, /vehicle_data|wake_up/);
  assert.equal(await T.tick({ now: now + 10 * 60000, driving: false, pos: HOME }), null, 'half an hour between checks');
  assert.equal(calls.length, 1);
});

test('an asleep car is where and how it was when last read', async () => {
  reset(); signedIn();
  let asleep = false;
  stubNet(url => /vehicle_data/.test(url) ? [200, { response: car({ drive_state: { shift_state: 'P', latitude: HOME.lat, longitude: HOME.lon, speed: null } }) }]
    : [200, { response: { state: asleep ? 'asleep' : 'online' } }]);
  const now = Date.now();
  await T.tick({ now, driving: false, pos: HOME });
  assert.equal(T.whereabouts().seen, T.last().at);
  assert.ok(!T.whereabouts().driving);
  asleep = true;
  const later = now + 4 * 3600000;
  await T.tick({ now: later, driving: false, pos: HOME });
  assert.equal(T.whereabouts().seen, later, 'still there');
  assert.deepEqual(T.whereabouts().pos, { lat: HOME.lat, lon: HOME.lon });
});

test('a withheld location is remembered and the car is read without it', async () => {
  reset(); signedIn();
  const calls = stubNet(url => /location_data/.test(decodeURIComponent(url)) ? [403, { error: 'missing scope' }] : [200, { response: car() }]);
  const r = await T.tick({ now: Date.now(), driving: true, pos: HOME });
  assert.ok(r);
  assert.equal(calls.length, 2);
  assert.ok(T.status().noLocation);
});

test('an expired sign-in falls back to the previous refresh token once, then asks to sign in again', async () => {
  reset(); T.link(APP);
  localStorage.setItem('ai.tesla.tokens', JSON.stringify({ refresh: 'R2', prevRefresh: 'R1', expiresAt: 0 }));
  const used = [];
  stubNet((url) => {
    if (/oauth2\/v3\/token/.test(url)) return [401, { error: 'invalid_grant' }];
    return [200, { response: car() }];
  });
  net.request = ((inner) => (m, u, o) => { if (/token/.test(u)) used.push(/refresh_token=([^&]+)/.exec(o.body)[1]); return inner(m, u, o); })(net.request);
  assert.equal(await T.tick({ now: Date.now(), driving: true, pos: HOME }), null);
  assert.deepEqual(used, ['R2', 'R1']);
  assert.match(T.status().authError, /Sign in to Tesla again/);
});

test('what the car wants you to know becomes cards', async () => {
  reset(); signedIn();
  stubNet(() => [200, { response: car({
    drive_state: { shift_state: 'P', speed: 0 },
    vehicle_state: { locked: false, df: 1, rp_window: 1, tpms_soft_warning_fl: true, software_update: { status: 'available', version: '2026.44' } },
    charge_state: { battery_level: 15, battery_range: 40 } }) }]);
  const now = Date.now();
  await T.tick({ now, driving: true, pos: HOME });
  const far = { lat: HOME.lat + 0.01, lon: HOME.lon };
  const items = T.attention({ now, pos: far, rainSoon: true });
  const by = Object.fromEntries(items.map(i => [i.about, i]));
  assert.deepEqual(Object.keys(by).sort(), ['car:low', 'car:open', 'car:tires', 'car:unlocked', 'car:update', 'car:windows']);
  assert.match(by['car:open'].title, /Blue: driver door open/);
  assert.equal(by['car:windows'].importance, 5, 'rain coming makes an open window urgent');
  assert.match(by['car:tires'].detail, /front left/);
  assert.equal(by['car:low'].icon, 'battery');
  assert.ok(!T.attention({ now, pos: HOME }).some(i => i.about === 'car:unlocked'), 'unlocked only matters once you walk away');
  assert.deepEqual(T.attention({ now: now + 4 * 3600e3, pos: far }), [], 'old readings make no cards');
});

test('status never shows a token', () => {
  reset(); signedIn();
  const s = JSON.stringify(T.status());
  assert.doesNotMatch(s, /"A"|"R"|sec/);
  assert.equal(T.status().vin, '…4321');
});

test('in drive near you is driving; a route set in the parked car means a look every couple of minutes, for a while', async () => {
  reset(); signedIn();
  let reading = car({ drive_state: { shift_state: 'P', speed: 0, active_route_destination: 'The Hive', active_route_latitude: 47.66, active_route_longitude: -117.41 } });
  const calls = stubNet(url => /vehicle_data/.test(url) ? [200, { response: reading }] : [200, { response: { state: 'online' } }]);
  const t0 = Date.now();
  await T.tick({ now: t0, pos: HOME });
  assert.ok(!T.inDrive(HOME, t0), 'parked');
  assert.ok(T.routeSet(HOME, t0), 'a route in the parked car next to you');
  assert.ok(!T.routeSet({ lat: 47.0, lon: -117.42 }, t0), 'not when you are far from it');
  T._st.at = t0;
  const n = calls.length;
  await T.tick({ now: t0 + 2 * 60000 + 1000, pos: HOME });
  assert.ok(calls.length > n, 'looked again after two minutes, not thirty');
  reading = car({ drive_state: { shift_state: 'D', speed: 12 } });
  T._st.at = 0;
  await T.tick({ now: Date.now(), pos: HOME });
  assert.ok(T.inDrive(HOME, Date.now()), 'in drive, next to you');
  assert.ok(!T.inDrive({ lat: 47.0, lon: -117.42 }, Date.now()), 'someone else is driving it');
  assert.ok(!T.inDrive(HOME, Date.now() + 5 * 60000), 'an old reading says nothing');
  const L = JSON.parse(localStorage.getItem('ai.tesla.last'));
  L.d.drive.shift = 'P'; L.d.drive.speed = 0; L.d.drive.dest = 'Home'; L.routeSince = Date.now() - 25 * 60000;
  localStorage.setItem('ai.tesla.last', JSON.stringify(L));
  assert.ok(!T.routeSet(HOME, Date.now()), 'a route left in a parked car stops counting after 20 minutes');
});
