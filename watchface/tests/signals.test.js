// Signals and the free services behind them. Times are New York's.
process.env.TZ = 'America/New_York';
const test = require('node:test');
const assert = require('node:assert');
const F = require('../src/pkjs/fetchers');
const Sig = require('../src/pkjs/signals');
const sky = require('../src/pkjs/sky');
const countries = require('../src/pkjs/countries');
const C = require('../src/pkjs/compose');
const P = require('../src/pkjs/protocol');

const NYC = { lat: 40.7411, lon: -73.9897 };
const at = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi || 0).getTime();
function st(extra) {
  const s = Object.assign({ now: at(2026, 12, 10, 15), ctx: P.CTX.IDLE, pos: NYC, imperial: true, twelve: true, events: [], nets: {} }, extra);
  s.net = name => s.nets[name] || null;
  return s;
}
const one = (key, s) => Sig._S[key](s);

test('tides from the marine forecast near the sea; nothing inland', () => {
  const d = require('./fixtures/openmeteo-marine-nyc.json');
  const now = at(2026, 12, 9, 3);
  const m = F.parseMarine(d, { lat: 40.57, lon: -73.97 }, now);
  assert.equal(m.coastal, true);
  assert.ok(m.tides.length >= 3);
  m.tides.forEach((t, i) => { assert.ok(t.at > now); if (i) assert.notEqual(t.high, m.tides[i - 1].high, 'highs and lows alternate'); });
  // 06:00-07:00 local holds the morning high (0.08 m) in the fixture.
  assert.equal(m.tides[0].high, true);
  assert.equal(new Date(m.tides[0].at).getHours(), 6);
  assert.ok(m.seaTemp > 5 && m.seaTemp < 20);
  const inland = F.parseMarine({ latitude: 39.7, longitude: -104.96, hourly: { time: ['2026-12-09T00:00'], sea_level_height_msl: [null] } },
                               { lat: 39.74, lon: -104.99 }, now);
  assert.equal(inland.coastal, false);
  const card = one('tide', st({ now, ctx: P.CTX.WALK, nets: { marine: m } }));
  assert.match(card.title, /^High tide 6(:\d\d)?am$/);
  assert.match(card.body, /Low \d+(:\d\d)?pm · water \d+°/);
  assert.equal(card.score, 2, 'before 7am it can wait');
});

test('air quality, aurora and holidays parse the real answers', () => {
  const air = F.parseAir(require('./fixtures/openmeteo-air-nyc.json'), at(2026, 12, 9, 22));
  assert.equal(typeof air.aqi, 'number');
  const kp = F.parseKp(require('./fixtures/swpc-kp.json'), Date.UTC(2026, 11, 10, 3), 15);
  assert.equal(typeof kp.kp, 'number');
  const hol = F.parseHolidays(require('./fixtures/nager-es-2026.json'));
  assert.ok(hol.some(h => h.date === '2026-12-08' && /Immaculate/.test(h.name)));
  const s = st({ now: at(2026, 12, 8, 10), here: countries.info('ES'), nets: { holidays: hol } });
  assert.match(one('holiday', s).title, /Immaculate Conception/);
  assert.equal(one('air', st({ nets: { air: { aqi: 60, peak: 70 } } })), null, 'fine air says nothing');
  assert.equal(one('air', st({ nets: { air: { aqi: 160, peak: 170, peakAt: at(2026, 12, 10, 16) } } })).score, 8);
  assert.equal(one('aurora', st({ pos: { lat: 40.7, lon: -74 }, nets: { aurora: { kp: 4 } } })), null, 'Kp 4 is not enough in New York');
  assert.ok(one('aurora', st({ pos: { lat: 40.7, lon: -74 }, nets: { aurora: { kp: 8.3 } } })), 'a severe storm is');
});

test('a felt earthquake, a US weather alert, a place nearby', () => {
  const now = Date.now();
  const q = F.parseQuakes({ features: [
    { properties: { mag: 4.2, time: now - 600000, place: 'x' }, geometry: { coordinates: [-74.3, 41.1, 5] } },
    { properties: { mag: 3.1, time: now - 600000, place: 'far' }, geometry: { coordinates: [-80, 35, 5] } }] }, NYC, now);
  assert.equal(q.mag, 4.2);
  const c = one('quake', st({ now, nets: { quakes: q } }));
  assert.match(c.title, /M4\.2 earthquake/);
  assert.match(c.body, /mi NW · 10 min ago/);
  const a = F.parseNws({ features: [{ properties: { event: 'Winter Storm Warning', severity: 'Severe', status: 'Actual', ends: '2026-12-11T18:00:00-05:00' } },
                                    { properties: { event: 'Wind Advisory', severity: 'Moderate', status: 'Actual' } }] });
  assert.equal(a.event, 'Winter Storm Warning');
  assert.equal(one('alert', st({ nets: { alerts: a } })).score, 9);
  const w = F.parseWiki({ query: { pages: { 1: { title: 'Flatiron Building', extract: 'The Flatiron Building (originally the Fuller Building) is a 22-story building.',
                                                coordinates: [{ lat: 40.7411, lon: -73.9897 + 0.002 }] } } } }, NYC);
  assert.equal(w[0].text, 'The Flatiron Building is a 22-story building.');
  const n = one('nearby', st({ nets: { nearby: w } }));
  assert.match(n.body, /ft E$/);
});

test('abroad: what to know on arrival, and prices in home money', () => {
  const now = at(2026, 12, 10, 15);
  const home = Object.assign(countries.info('US'), { offsetMin: 300 + 360 });   // six hours behind (as if here were UTC-5+6)
  const s = st({ now, here: countries.info('ES'), home, abroadSince: now - 3600000,
                 nets: { fx: { from: 'USD', to: 'EUR', rate: 0.92 } } });
  const a = one('abroad', s);
  assert.equal(a.title, 'In Spain');
  assert.match(a.body, /home 9am \(6h behind\)/);
  assert.match(a.body, /emergency 112 · plugs C\/F · tip: round up · "Gracias"/);
  assert.equal(a.score, 7, 'most useful on arrival');
  const fx = one('fx', s);
  assert.equal(fx.title, '1 EUR = 1.09 USD');
  assert.equal(fx.body, '20 EUR ≈ 21.7 USD');
  const yen = one('fx', st({ nets: { fx: { from: 'USD', to: 'JPY', rate: 150 } } }));
  assert.equal(yen.title, '1000 JPY = 6.67 USD');
  assert.equal(one('abroad', st({ here: countries.info('US'), home: countries.info('US') })), null);
  assert.equal(countries.fromLocale('en-GB'), 'GB');
});

test('the sky: sunset, meteor showers, eclipses, clock changes', () => {
  const e = sky.sunEvent(at(2026, 12, 10, 12), NYC.lat, NYC.lon, -0.833);
  const set = new Date(e.set);
  assert.equal(set.getHours(), 16);
  assert.ok(Math.abs(set.getMinutes() - 30) <= 3);
  const g = one('golden', st({ now: at(2026, 12, 10, 15), ctx: P.CTX.WALK }));
  assert.match(g.title, /^Golden hour 3:\d\dpm$/);
  const m = one('meteors', st({ now: at(2026, 12, 13, 19) }));
  assert.equal(m.title, 'Geminids peak tonight');
  assert.equal(one('meteors', st({ now: at(2026, 12, 3, 19) })), null);
  assert.ok(sky.eclipse(at(2026, 8, 10, 12), 'ES', 14));
  assert.equal(sky.eclipse(at(2026, 8, 10, 12), 'US', 14), null);
  const c = one('clocks', st({ now: at(2026, 10, 31, 12) }));
  assert.equal(c.title, 'Clocks go back tonight');
  assert.equal(c.score, 6);
  const short = one('daylight', st({ now: at(2026, 12, 21, 8) }));
  assert.equal(short.title, 'Shortest day of the year');
});

test('rain in 20 minutes, frost, gusts; the car, the watch, steps, bed', () => {
  const now = at(2026, 12, 10, 15);
  const r = one('rainSoon', st({ now, ctx: P.CTX.WALK, weather: { rainSoon: { at: now + 22 * 60000, mm: 0.01 } } }));
  assert.equal(r.title, 'Rain in 20 min');
  assert.equal(r.score, 8);
  assert.ok(one('frost', st({ now: at(2026, 12, 10, 18), weather: { lowTomorrow: 27, low: 33 } })));
  assert.equal(one('wind', st({ weather: { gustPeak: { v: 52, at: now + 3600000 } } })).score, 7);
  const car = one('parked', st({ ctx: P.CTX.WALK, car: { pos: { lat: NYC.lat + 0.005, lon: NYC.lon }, at: now - 3600000 } }));
  assert.match(car.body, /^0\.3 mi N · 7 min walk$/);
  // At home or at work nobody's looking for it, however far off it's thought to be.
  assert.ok(!one('parked', st({ settled: true, car: { pos: { lat: NYC.lat + 0.005, lon: NYC.lon }, at: now - 3600000 } })));
  assert.equal(one('battery', st({ now: at(2026, 12, 10, 21), watchBatt: 18 })).title, 'Charge your watch');
  assert.match(one('steps', st({ now: at(2026, 12, 10, 19), steps: 3000 })).title, /^5,000 steps to 8k$/);
  const bed = one('bedtime', st({ now: at(2026, 12, 10, 21, 30),
                                  events: [{ title: 'Standup', start: at(2026, 12, 11, 8), end: at(2026, 12, 11, 8, 15) }] }));
  assert.equal(bed.title, 'Bed by 11pm');
  assert.equal(bed.body, '8 h before Standup at 8am');
  assert.deepEqual(bed.glance, { value: '11pm', label: 'Bedtime' });
  assert.ok(Sig.isFlight('Flight to Lisbon (TP 202)'));
  assert.ok(Sig.isFlight('UA123 SFO-JFK'));
  assert.ok(!Sig.isFlight('Design review · Room 4B'));
  assert.ok(!Sig.isFlight('Q4 OKRs'));
  const trip = one('trip', st({ now, events: [{ title: 'UA123 SFO-JFK', start: now + 20 * 3600000, end: now + 26 * 3600000 }] }));
  assert.equal(trip.title, 'Check in: UA123');
});

test('signals become cards: stable ids, scored, urgent ones only while busy', () => {
  const list = [{ key: 'fx', title: '1 EUR = 1.09 USD', body: '20 EUR = 21.80 USD', icon: P.ICON.MONEY, type: 'money', score: 6 },
                { key: 'quake', title: 'M4.6 earthquake', body: '50 mi NW', icon: P.ICON.ALERT, type: 'alert', score: 9 }];
  const idle = C.compose({ ctx: P.CTX.HOME, now: at(2026, 12, 10, 15), events: [], signals: list });
  assert.deepEqual(idle.cards.map(c => c.id).sort(), [C.ID.SIGNAL + Sig.KEYS.indexOf('fx'), C.ID.SIGNAL + Sig.KEYS.indexOf('quake')].sort());
  assert.equal(idle.cards[0].id, C.ID.SIGNAL + Sig.KEYS.indexOf('quake'), 'the most useful first');
  const run = C.compose({ ctx: P.CTX.RUN, now: at(2026, 12, 10, 15), events: [], run: {}, signals: list });
  assert.ok(run.cards.some(c => c.id === C.ID.SIGNAL + Sig.KEYS.indexOf('quake')));
  assert.ok(!run.cards.some(c => c.id === C.ID.SIGNAL + Sig.KEYS.indexOf('fx')), 'no exchange rates mid-run');
  assert.ok(Sig.KEYS.length <= 30, 'signal ids stay below 70');
});
