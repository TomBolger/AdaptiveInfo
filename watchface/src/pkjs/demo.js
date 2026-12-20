// Demo mode: cycles through every context with made-up data, so you can see (and refine) the
// layouts and animations without going skiing. Turn it on in settings.
var P = require('./protocol');
var maps = require('./maps');
var weather = require('./weather');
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

var WEATHER = { temp: 41, feels: 37, text: 'Partly cloudy', icon: P.ICON.PARTLY, wx: P.WX.PARTLY, high: 46, low: 33, wind: 9, snow24: 6, imperial: true };

// Twelve hours from now: clearing, then showers coming in; the moon in its phase after dark.
var SKY = [P.WX.PARTLY, P.WX.SUN, P.WX.SUN, P.WX.PARTLY, P.WX.SUN, P.WX.CLOUDY, P.WX.CLOUDY, P.WX.LIGHT_RAIN,
           P.WX.HEAVY_RAIN, P.WX.LIGHT_RAIN, P.WX.CLOUDY, P.WX.PARTLY];
var TEMPS = [41, 42, 43, 43, 42, 40, 39, 38, 37, 36, 35, 34];
function weatherAt(now) {
  var night = function (t) { var h = new Date(t).getHours(); return h < 7 || h >= 17; };
  var hours = SKY.map(function (wx, i) {
    var t = Math.floor(now / 3600000) * 3600000 + (i + 1) * 3600000;
    return { t: t, temp: TEMPS[i], wx: wx, night: night(t), moon: night(t) ? Math.round(weather.moonElongation(t)) : -1,
             pop: wx >= P.WX.LIGHT_RAIN ? 70 : 10 };
  });
  return Object.assign({}, WEATHER, { night: night(now), moon: night(now) ? Math.round(weather.moonElongation(now)) : -1, hours: hours });
}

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
    { title: 'Dinner idea', icon: 'fork', type: 'recipe', useful: 7, body: 'Sheet-pan miso salmon with broccoli: 25 minutes, and you bought salmon on Tuesday. Rice is in the pantry.' },
    { title: 'Tree lighting tonight', icon: 'pin', type: 'outing', useful: 6, body: 'Bryant Park, 6pm, a 12 min walk from you. Free, no tickets.' }] } },
  // A card the agent built from parts: a place it named, with what Google Maps knows about it.
  { name: 'Picked for you (a place)', ctx: CTX.HOME, data: { idleCards: 'none', events: [], feed: [
    { title: 'Trattoria Lucia', icon: 'fork', type: 'maps-review', useful: 7, show: ['photo', 'stars', 'distance'],
      body: 'Friday pasta night: reviews this week rave about the cacio e pepe. Book before 6; it fills by 7.',
      found: { rating: 4.6, count: 1843, km: 0.9, photo: 'demo' } },
    { title: 'Leftover rice', icon: 'fork', type: 'cooking', useful: 5, body: 'Fried rice tonight: the rice from Tuesday is perfect for it.' }] } },
  { name: 'Desk', ctx: CTX.DESK, data: {} },
  { name: 'School run', ctx: CTX.DESK, data: { events: [], trip: 'school',
    tripWeather: { temp: 38, feels: 31, icon: P.ICON.RAIN, text: 'Light rain', pop: 70, wind: 14 } },
    map: { layers: schoolRoute, fit: true, title: '', overview: true } },
  { name: 'Run', ctx: CTX.RUN, data: { run: { distM: 3120 }, cadence: 168 }, map: { layers: function () { return [{ style: P.MS.ROUTE, pts: loopPts(700, 0, 360) }, { style: P.MS.TRAIL, pts: loopPts(700, 0, 150) }].concat(grid()); }, radius: 1100, title: '5 km loop', heading: 120 } },
  { name: 'Drive', ctx: CTX.DRIVE, data: { speed: 15.6 }, map: { layers: grid, radius: 900, title: 'W 34th St', heading: 35 } },
  { name: 'Ski', ctx: CTX.SKI, data: { speed: 6, weather: { temp: 24, text: 'Snow', snow24: 8 } }, map: { layers: ski, area: true, here: [150, 200], title: 'Snowbird' } },
  { name: 'Ski (stopped)', ctx: CTX.SKI, data: { speed: 0, weather: { temp: 24, text: 'Snow', snow24: 8 }, ski: { name: 'Snowbird', lifts: [{ name: 'Peruvian Express', distM: 140 }] },
    knowledge: [{ about: 'mountain:tunnel-closed', title: 'Peruvian tunnel closed', detail: 'Avalanche control until noon', importance: 5, until: Date.now() + 4 * 3600000 }] },
    map: { layers: ski, area: true, here: [-200, -500], title: 'Snowbird' } },
  { name: 'Venue', ctx: CTX.VENUE, data: { venue: { name: "Joe's Pizza", hoursText: 'Open until 4am', cuisine: 'pizza' },
    agent: [{ title: 'What to order', body: 'Plain cheese slice, it is the classic. Add a fresh garlic knot; skip the sodas, cash is fastest.', icon: 'fork', size: 'L' }] } },
  // Nothing much going on: one card under a bigger clock, the rail keeps its widgets.
  { name: 'Quiet (an idea)', ctx: CTX.HOME, data: { idleCards: 'none', events: [], feed: [
    { title: 'Bookshelf project', icon: 'home', type: 'project', useful: 5, body: 'Sand the walnut shelf before staining: 120 then 220 grit.' },
    { title: 'Markets', icon: 'spark', type: 'news', useful: 2, body: 'Stocks were flat today.' }] } },
  { name: 'Quiet (weather)', ctx: CTX.HOME, data: { idleCards: 'none', events: [], feed: [
    { title: 'Markets', icon: 'spark', type: 'news', useful: 2, body: 'Stocks were flat today.' }] } },
  // A walk in Lisbon on the first afternoon of a trip: what signals.js finds there.
  { name: 'Abroad by the sea', ctx: CTX.WALK, data: { events: [], agent: [], signals: [
    { key: 'abroad', title: 'In Portugal', body: 'home 10am (5h behind) · emergency 112 · plugs C/F · tip: 5-10% · "Obrigado (Obrigada)"',
      icon: P.ICON.PIN, type: 'travel', score: 7 },
    { key: 'fx', title: '1 EUR = 1.09 USD', body: '20 EUR ≈ 21.7 USD', icon: P.ICON.MONEY, type: 'money', score: 6 },
    { key: 'tide', title: 'High tide 4:12pm', body: 'Low 10:31pm · water 61° · waves 3 ft', icon: P.ICON.TIDE, type: 'sea', score: 6 },
    { key: 'golden', title: 'Golden hour 4:40pm', body: 'Sunset 5:18pm, clear skies', icon: P.ICON.SUNSET, type: 'sky', score: 5 }] } }
];

var ALTS = {};
ALTS[CTX.VENUE] = ["Joe's Pizza", 'Culture Espresso', 'Keens Steakhouse'];

function scene(i, now) {
  var s = SCENES[i % SCENES.length];
  var d = Object.assign({ ctx: s.ctx, now: now, imperial: true, twelveHour: true, events: EVENTS(now), weather: weatherAt(now), steps: 6840, cadence: 0,
                          run: { startedAt: now - 1140000, distM: 3120 } }, s.data);
  if (s.data.weather) d.weather = Object.assign({}, weatherAt(now), s.data.weather);
  if (s.data.run) d.run.startedAt = now - 1140000;
  if (s.map) d.map = { title: s.map.title, heading: s.map.heading, overview: !!s.map.overview, area: !!s.map.area };
  if (s.data.trip === 'school') { d.trip = schoolTrip(now); d.sunsetMs = now + 80 * 60000; }
  var ft = s.map && s.map.fit ? maps.fit(SCHOOL_PTS) : null;
  var area = s.map && s.map.area ? maps.area(s.map.layers(), off(s.map.here[0], s.map.here[1])) : null;
  return { name: s.name, data: d, map: s.map ? { layers: s.map.layers(), radius: ft ? ft.radius : s.map.radius, center: ft ? ft.center : C, bytes: area && area.bytes } : null,
           alts: ALTS[s.ctx] || ['Walking', 'Desk cards', 'Driving'] };
}

// A made-up photo for the demo's place card: a street at dusk, lit windows and an awning.
function photo(w, h) {
  var W = w * 2, H = h * 2, rgb = new Uint8Array(W * H * 3);
  for (var y = 0; y < H; y++) {
    for (var x = 0; x < W; x++) {
      var t = y / H, i = (y * W + x) * 3;
      var r = 250 - 120 * t, g = 150 - 90 * t, b = 90 + 60 * t;                       // dusk sky
      var roof = H * (0.35 + 0.12 * Math.sin(x / W * 9) + (x % 70 < 35 ? 0.05 : 0));  // rooftops
      if (y > roof) {
        r = 70; g = 40; b = 45;                                                        // brick
        var wx = x % 28, wy = (y - Math.floor(roof)) % 24;
        if (wx > 8 && wx < 20 && wy > 6 && wy < 18) { r = 255; g = 205; b = 90; }       // lit windows
        if (y > H * 0.7 && y < H * 0.78) { var s = (x >> 4) & 1; r = s ? 200 : 245; g = s ? 30 : 240; b = s ? 40 : 230; }   // awning
        if (y >= H * 0.78) { r = 40 + 20 * Math.sin(x / 7); g = 30; b = 35; }           // the street
      }
      rgb[i] = Math.max(0, Math.min(255, r)); rgb[i + 1] = Math.max(0, Math.min(255, g)); rgb[i + 2] = Math.max(0, Math.min(255, b));
    }
  }
  return require('./photo').toWatch({ width: W, height: H, rgb: rgb }, w, h);
}

module.exports = { scene: scene, count: SCENES.length, photo: photo };
