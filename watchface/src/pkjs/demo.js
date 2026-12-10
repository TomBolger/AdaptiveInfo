// Demo mode: cycles through every context with made-up data, so you can see (and refine) the
// layouts and animations without going skiing. Turn it on in settings.
var P = require('./protocol');
var maps = require('./maps');
var CTX = P.CTX;

var C = { lat: 40.7484, lon: -73.9857 };
function off(dxM, dyM) { return { lat: C.lat + dyM / 110540, lon: C.lon + dxM / (Math.cos(C.lat * Math.PI / 180) * 111320) }; }

function grid() {
  var layers = [];
  for (var i = -10; i <= 10; i++) {
    var style = i % 4 === 0 ? P.MS.ROAD_MAJOR : P.MS.ROAD_MINOR;
    layers.push({ style: style, pts: [off(i * 140 + 20, -1600), off(i * 140 - 20, 1600)] });
    layers.push({ style: i % 5 === 0 ? P.MS.ROAD_MAJOR : P.MS.ROAD_MINOR, pts: [off(-1600, i * 90), off(1600, i * 90 + 30)] });
  }
  layers.unshift({ style: P.MS.HIGHWAY, pts: [off(-1600, -900), off(-200, -100), off(400, 300), off(1600, 1100)] });
  layers.push({ style: P.MS.WATER, pts: [off(-1600, 1300), off(-600, 1100), off(300, 1250), off(1600, 1150)] });
  return layers;
}

function loopPts(r, from, to) {
  var pts = [];
  for (var a = from; a <= to; a += 10) {
    var rad = a * Math.PI / 180;
    pts.push(off(Math.sin(rad) * r + 200, Math.cos(rad) * r * 0.8 - 300));
  }
  return pts;
}

function ski() {
  var layers = [];
  layers.push({ style: P.MS.LIFT, pts: [off(-300, -900), off(-100, 900)] });
  layers.push({ style: P.MS.LIFT, pts: [off(500, -800), off(300, 700)] });
  var diffs = [P.MS.PISTE_EASY, P.MS.PISTE_MID, P.MS.PISTE_HARD, P.MS.PISTE_EXPERT, P.MS.PISTE_MID, P.MS.PISTE_EASY];
  for (var i = 0; i < 6; i++) {
    var x0 = -700 + i * 260, pts = [];
    for (var y = 900; y >= -900; y -= 150) pts.push(off(x0 + Math.sin(y / 260 + i) * 180, y));
    layers.push({ style: diffs[i], pts: pts });
  }
  return layers;
}

var EVENTS = function (now) {
  return [
    { title: 'Design review', start: now + 12 * 60000, end: now + 42 * 60000, location: 'Room 4B' },
    { title: '1:1 with Sam', start: now + 75 * 60000, end: now + 105 * 60000, location: '' },
    { title: 'Ship planning', start: now + 150 * 60000, end: now + 210 * 60000, location: 'Zoom' },
    { title: 'Gym', start: now + 300 * 60000, end: now + 360 * 60000, location: '' }
  ];
};

var WEATHER = { temp: 41, text: 'Partly cloudy', icon: P.ICON.PARTLY, high: 46, low: 33, wind: 9, snow24: 6, hours: [{}, { pop: 30 }] };

// The school run: leave work, cross town, pick up at school. Traffic coloured along the way.
var SCHOOL_PTS = [off(-1500, -900), off(-1100, -880), off(-700, -700), off(-650, -200), off(-200, -150), off(300, -120),
                  off(700, 100), off(900, 500), off(1250, 650), off(1500, 900)];
function schoolRoute() {
  return [{ style: P.MS.TRAFFIC_OK, pts: SCHOOL_PTS.slice(0, 4) }, { style: P.MS.TRAFFIC_SLOW, pts: SCHOOL_PTS.slice(3, 6) },
          { style: P.MS.TRAFFIC_JAM, pts: SCHOOL_PTS.slice(5, 7) }, { style: P.MS.TRAFFIC_OK, pts: SCHOOL_PTS.slice(6) }];
}
function schoolTrip(now) {
  return { to: 'School', label: 'School', leave: now + 52 * 60000, why: 'pick up Ava',
           route: { traffic: true, durationS: 23 * 60, typicalS: 17 * 60, distM: 9800, pts: SCHOOL_PTS, segs: [] } };
}

var SCENES = [
  { name: 'Idle', ctx: CTX.IDLE, data: { idleCards: 'none' } },
  { name: 'Idle + cards', ctx: CTX.HOME, data: { idleCards: 'both' } },
  { name: 'Picked for you', ctx: CTX.HOME, data: { idleCards: 'none', feed: [
    { title: 'Dinner idea', icon: 'fork', body: 'Sheet-pan miso salmon with broccoli: 25 minutes, and you bought salmon on Tuesday. Rice is in the pantry.' },
    { title: 'Tree lighting tonight', icon: 'pin', body: 'Bryant Park, 6pm, a 12 min walk from you. Free, no tickets.' }] } },
  { name: 'Desk', ctx: CTX.DESK, data: {} },
  { name: 'School run', ctx: CTX.DESK, data: { events: [], trip: 'school',
    tripWeather: { temp: 38, feels: 31, icon: P.ICON.RAIN, text: 'Light rain', pop: 70, wind: 14 } },
    map: { layers: schoolRoute, fit: true, title: '', overview: true } },
  { name: 'Run', ctx: CTX.RUN, data: { run: { distM: 3120 }, cadence: 168 }, map: { layers: function () { return [{ style: P.MS.ROUTE, pts: loopPts(700, 0, 360) }, { style: P.MS.TRAIL, pts: loopPts(700, 0, 150) }].concat(grid()); }, radius: 1100, title: '5 km loop', heading: 120 } },
  { name: 'Drive', ctx: CTX.DRIVE, data: { speed: 15.6 }, map: { layers: grid, radius: 900, title: 'W 34th St', heading: 35 } },
  { name: 'Ski', ctx: CTX.SKI, data: { speed: 6, weather: { temp: 24, text: 'Snow', snow24: 8 } }, map: { layers: ski, radius: 1100, title: 'Snowbird', heading: 200 } },
  { name: 'Ski (stopped)', ctx: CTX.SKI, data: { speed: 0, weather: { temp: 24, text: 'Snow', snow24: 8 }, ski: { name: 'Snowbird', lifts: [{ name: 'Peruvian Express', distM: 140 }] },
    agent: [{ title: 'Mineral Basin is open', body: 'Tunnel reopened 10am after control work. 8" overnight; Baldy chutes still closed.', icon: 'mountain', size: 'M' }] } },
  { name: 'Venue', ctx: CTX.VENUE, data: { venue: { name: "Joe's Pizza", hoursText: 'Open until 4am', cuisine: 'pizza' },
    agent: [{ title: 'What to order', body: 'Plain cheese slice, it is the classic. Add a fresh garlic knot; skip the sodas, cash is fastest.', icon: 'fork', size: 'L' }] } }
];

var ALTS = {};
ALTS[CTX.VENUE] = ["Joe's Pizza", 'Culture Espresso', 'Keens Steakhouse'];

function scene(i, now) {
  var s = SCENES[i % SCENES.length];
  var d = Object.assign({ ctx: s.ctx, now: now, imperial: true, twelveHour: true, events: EVENTS(now), weather: WEATHER, steps: 6840, cadence: 0,
                          run: { startedAt: now - 1140000, distM: 3120 } }, s.data);
  if (s.data.weather) d.weather = Object.assign({}, WEATHER, s.data.weather);
  if (s.data.run) d.run.startedAt = now - 1140000;
  if (s.map) d.map = { title: s.map.title, heading: s.map.heading, overview: !!s.map.overview };
  if (s.data.trip === 'school') { d.trip = schoolTrip(now); d.sunsetMs = now + 80 * 60000; }
  var ft = s.map && s.map.fit ? maps.fit(SCHOOL_PTS) : null;
  return { name: s.name, data: d, map: s.map ? { layers: s.map.layers(), radius: ft ? ft.radius : s.map.radius, center: ft ? ft.center : C } : null,
           alts: ALTS[s.ctx] || ['Out for a walk', 'At my desk', 'Driving'] };
}

module.exports = { scene: scene, count: SCENES.length };
