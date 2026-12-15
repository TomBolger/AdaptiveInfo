// The card pictures, each in the forms that draw it, on a few hand-placed screens: a quick look at
// what viz.js and ui.c draw, through the real watch code.
//   node lab/showcase.js [platform]      (the emulator must be running: lab/README.md)
// Writes lab/out/showcase-<platform>/ (the screens and sheet.png).
var fs = require('fs'), path = require('path'), cp = require('child_process');
var P = require('../src/pkjs/protocol');
var C = require('../src/pkjs/compose');
var pack = require('../src/pkjs/pack');
var J = require('./jobs');
var SIZE = P.SIZE, WX = P.WX;

var platform = process.argv[2] || 'gabbro';
var OUT = path.join(__dirname, 'out', 'showcase-' + platform);
var now = new Date(2026, 11, 14, 13, 20).getTime(), H = 3600000, M = 60000;

var events = [
  { id: 'a', title: 'Design review', start: now - 20 * M, end: now + 25 * M, location: 'Room 4B' },
  { id: 'b', title: 'Lunch with Sam', start: now + 70 * M, end: now + 130 * M, location: '' },
  { id: 'c', title: 'Dentist', start: now + 3 * H, end: now + 4 * H, location: 'Elm St' },
  { id: 'd', title: 'School pickup', start: now + 4.5 * H, end: now + 5 * H, location: '' }
];
var hours = [];
for (var i = 0; i < 8; i++) hours.push({ t: now + i * H, temp: 41 + i - (i > 4 ? 2 * (i - 4) : 0), wx: [1, 1, 2, 3, 3, 2, 1, 0][i], pop: [0, 10, 30, 60, 70, 40, 10, 0][i] });
var weather = { temp: 41, text: 'Partly cloudy', wx: WX.PARTLY, icon: P.ICON.PARTLY, feels: 38, high: 46, low: 33, hours: hours, imperial: true };

function at(c, z, col, row, form) {
  var f = pack.forms(c, z);
  var d = Object.assign({}, (form != null && f[form] ? f[form] : f[0] || { d: c }).d);
  d.size = z; d.col = col; d.row = row;
  return d;
}
function sig(o, id) {
  var c = C.card({ id: id, size: SIZE.S, icon: o.icon, color: P.COLOR.cerulean, title: o.title, body: o.body, prio: 5 });
  c.vz = o.vz;
  return c;
}

var cal = C.build({ ctx: P.CTX.DESK, now: now, events: events, twelveHour: true, weather: null, ratings: {} })
  .filter(function (c) { return c.rate === 'next'; })[0];
var one = C.build({ ctx: P.CTX.DESK, now: now, events: events.slice(1, 2), twelveHour: true, weather: null, ratings: {} })
  .filter(function (c) { return c.rate === 'next'; })[0];
one.id = 70;   // a second calendar card on one screen needs its own id
var wx = C.weatherCard(weather, SIZE.M, now, true);
var gold = sig({ icon: P.ICON.SUNSET, title: 'Golden hour 4:05pm', body: 'Sunset 4:20pm, clear skies', vz: { sun: 0.25 } }, 60);
var moon = sig({ icon: P.ICON.MOON, title: 'Geminids peak tonight', body: 'Up to 150 an hour, best after 10pm; dark skies', vz: { moon: 300 } }, 61);
var bed = sig({ icon: P.ICON.SLEEP, title: 'Bed by 10:50pm', body: '8 h before Flight at 7:50am', vz: { ring: 0.6, approach: { fill: 0.6 } } }, 62);
bed.glance = { value: '10:50pm', label: 'Bedtime' };
var steps = C.card({ id: 63, kind: P.KIND.METRICS, size: SIZE.S, icon: P.ICON.STEPS, color: P.COLOR.jaeger, title: '',
                     items: 'steps today\t6,240\ncadence\t104 spm', prio: 6 });
steps.vz = { progress: [0.62, 0.87] };

// An event hours away (the screen a far "Next" used to take two rows of words for), packed as the
// composer's plan would have it.
var far = C.build({ ctx: P.CTX.WALK, now: now, twelveHour: true, weather: null, ratings: {},
                    events: [{ id: 'z', title: 'Zoe Pickup', location: 'Roosevelt Elementary, Spokane', start: now + 5 * H, end: now + 5.5 * H }] })
  .filter(function (c) { return c.rate === 'next'; })[0];
far.id = 71;
var CM = require('../src/pkjs/composer');
var pair = [far, wx];
var packed = C.arrange({ ctx: P.CTX.HOME, now: now, platform: platform, plan: { cards: pair.map(function (c) { return { ref: CM.ref(c) }; }),
                         offered: pair.map(CM.ref) } }, pair).cards;

// The screen a plan of one card used to stretch over three rows.
var workOnly = C.build({ ctx: P.CTX.WALK, now: now, twelveHour: true, weather: null, ratings: {},
                         events: [{ id: 'w', title: 'Work', start: now - 4 * H, end: now + 4 * H }] })
  .filter(function (c) { return c.rate === 'next'; })[0];
var lone = C.arrange({ ctx: P.CTX.HOME, now: now, platform: platform, plan: { cards: [{ ref: CM.ref(workOnly) }], offered: [CM.ref(workOnly)] } }, [workOnly]);

// Timed things as rows on the calendar's timeline, packed with the sky.
var folded = C.compose({ ctx: P.CTX.DESK, now: now, platform: platform, twelveHour: true, ratings: {}, weather: weather,
  events: [{ id: 'p', title: 'Zoe Pickup', start: now + 4 * H, end: now + 4.5 * H }, { id: 'd', title: 'Dinner', start: now + 5.5 * H, end: now + 6.5 * H }],
  signals: [{ key: 'golden', title: 'Golden hour 2:45pm', body: 'Sunset 3:20pm', icon: P.ICON.SUNSET, type: 'sky', score: 3, at: now + 85 * M, row: 'Golden hour' },
            { key: 'bedtime', title: 'Bed by 10:50pm', body: '8 h before Flight', icon: P.ICON.SLEEP, type: 'sleep', score: 4, at: now + 9.5 * H, row: 'Bed' }] });

var screens = [
  { name: 'agenda M + sky Q + countdown Q', cards: [at(cal, SIZE.M, 0, 0), at(wx, SIZE.Q, 0, 2), at(one, SIZE.Q, 1, 2)] },
  { name: 'agenda L + approach S', cards: [at(cal, SIZE.L, 0, 0), at(one, SIZE.S, 0, 3, 1)] },
  { name: 'tall: hours, agenda, countdown', cards: [at(wx, SIZE.V4, 0, 0, 1), at(cal, SIZE.V4, 1, 0)] },
  { name: 'tall: sky, bedtime ring + approach S', cards: [at(wx, SIZE.V3, 0, 0, 0), at(bed, SIZE.V3, 1, 0), at(one, SIZE.S, 0, 3)] },
  { name: 'margins: approach, sun, moon, steps', cards: [at(one, SIZE.S, 0, 0, 1), at(gold, SIZE.S, 0, 1), at(moon, SIZE.M, 0, 2)] },
  { name: 'hourly M + steps S + agenda M', cards: [at(wx, SIZE.M, 0, 0), at(steps, SIZE.S, 0, 2), at(cal, SIZE.S, 0, 3)] },
  { name: 'four side by side: sky Q, countdown Q, bedtime Q, steps Q', cards: [at(wx, SIZE.Q, 0, 0), at(one, SIZE.Q, 1, 0), at(bed, SIZE.Q, 0, 2), at(steps, SIZE.Q, 1, 2)] },
  { name: 'tall + side by side: agenda V4, sky Q, countdown T, steps T', cards: [at(cal, SIZE.V4, 0, 0), at(wx, SIZE.Q, 1, 0), at(one, SIZE.T, 1, 2), at(steps, SIZE.T, 1, 3)] },
  { name: 'sky S + approach S + sun S', cards: [at(wx, SIZE.S, 0, 0), at(far, SIZE.S, 0, 1), at(gold, SIZE.S, 0, 2), at(moon, SIZE.S, 0, 3)] },
  { name: 'packed: next in 5h + the sky', cards: packed },
  { name: 'a lone card: Work, under a big clock', cards: lone.cards, calm: lone.calm },
  { name: 'timeline: golden hour + bed as rows', cards: folded.cards }
];

fs.mkdirSync(OUT, { recursive: true });
fs.readdirSync(OUT).forEach(function (f) { fs.unlinkSync(path.join(OUT, f)); });
var jobs = screens.map(function (s, k) {
  return JSON.stringify(J.job('v' + k, { ctx: P.CTX.DESK, railColor: P.COLOR.folly, calm: !!s.calm, cards: s.cards }, weather, { wait: 1500 }));
});
fs.writeFileSync(path.join(OUT, 'jobs.jsonl'), jobs.join('\n') + '\n');
fs.writeFileSync(path.join(OUT, 'captions.json'), JSON.stringify(screens.map(function (s, k) { return { id: 'v' + k, title: s.name, issues: [] }; })));
cp.execFileSync(path.join(process.env.HOME, '.local/share/uv/tools/pebble-tool/bin/python'),
                [path.join(__dirname, 'render.py'), platform, path.join(OUT, 'jobs.jsonl'), OUT], { stdio: 'inherit' });
cp.execFileSync(path.join(process.env.HOME, '.local/share/uv/tools/pebble-tool/bin/python'), [path.join(__dirname, 'sheet.py'), OUT, '5'], { stdio: 'inherit' });
console.log('wrote ' + path.join(OUT, 'sheet.png'));
