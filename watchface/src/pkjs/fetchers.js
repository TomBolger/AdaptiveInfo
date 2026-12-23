// Free services (no keys) that cards about where you are draw on: the country you're in, tides and
// the sea, exchange rates abroad, public holidays, air quality and pollen, the aurora forecast,
// earthquakes, US weather alerts, and what's notable near you. Each runs only when it could
// matter (the sea near the coast, rates abroad, the aurora at high latitudes...) and not more often
// than it changes. Results are kept here; signals.js turns them into cards.
var net = require('./net');
var geo = require('./geo');

function hourMs(s, offsetS) { return Date.parse(s + ':00Z') - (offsetS || 0) * 1000; }

// ---- parsers (pure, tested) ---------------------------------------------------------------------
// Open-Meteo marine: null away from the sea (its nearest sea cell is far, or has no data).
function parseMarine(d, pos, now) {
  var h = d && d.hourly;
  if (!h || !h.time) return null;
  var far = geo.distance({ lat: d.latitude, lon: d.longitude }, pos);
  var lv = h.sea_level_height_msl || [];
  if (far > 15000 || !lv.some(function (v) { return v != null; })) return { coastal: false };
  var t = h.time.map(function (s) { return hourMs(s, d.utc_offset_seconds); });
  var tides = [];
  for (var i = 1; i < lv.length - 1; i++) {
    var a = lv[i - 1], b = lv[i], c = lv[i + 1];
    if (a == null || b == null || c == null) continue;
    var high = b >= a && b > c, low = b <= a && b < c;
    if (!high && !low) continue;
    // The turn between the samples: the top of the parabola through the three hours.
    var den = a - 2 * b + c, dx = den ? 0.5 * (a - c) / den : 0;
    var at = t[i] + Math.round(dx * 3600000);
    if (at > now) tides.push({ high: high, at: at, m: Math.round((b - 0.25 * (a - c) * dx) * 100) / 100 });
  }
  var k = 0;
  while (k < t.length - 1 && t[k + 1] <= now) k++;
  var pick = function (arr) { return arr && arr[k] != null ? arr[k] : null; };
  return { coastal: true, tides: tides.slice(0, 4), seaTemp: pick(h.sea_surface_temperature), waves: pick(h.wave_height),
           period: pick(h.wave_period) };
}

function parseAir(d, now) {
  if (!d || !d.current) return null;
  var h = d.hourly || {}, t = (h.time || []).map(function (s) { return hourMs(s, d.utc_offset_seconds); });
  var end = new Date(now); end.setHours(23, 59, 0, 0);
  var maxOf = function (arr) {
    var m = null, at = null;
    (arr || []).forEach(function (v, i) { if (v != null && t[i] >= now - 3600000 && t[i] <= end.getTime() && (m == null || v > m)) { m = v; at = t[i]; } });
    return { v: m, at: at };
  };
  var pollen = null;
  [['grass', h.grass_pollen], ['birch', h.birch_pollen], ['ragweed', h.ragweed_pollen], ['alder', h.alder_pollen]].forEach(function (p) {
    var x = maxOf(p[1]);
    if (x.v != null && (!pollen || x.v > pollen.v)) pollen = { kind: p[0], v: x.v };
  });
  var peak = maxOf(h.us_aqi);
  return { aqi: d.current.us_aqi, pm25: d.current.pm2_5, peak: peak.v, peakAt: peak.at, pollen: pollen };
}

// NOAA SWPC planetary K forecast: the highest Kp expected in the next `hours`.
function parseKp(list, now, hours) {
  var best = null;
  (list || []).forEach(function (r) {
    var t = Date.parse(String(r.time_tag) + 'Z');
    if (t >= now - 3 * 3600000 && t <= now + hours * 3600000 && (best == null || r.kp > best.kp)) best = { kp: r.kp, at: t };
  });
  return best;
}

// USGS: the nearest earthquake you might have felt (near and strong enough) in the last hour.
function parseQuakes(d, pos, now) {
  var best = null;
  ((d && d.features) || []).forEach(function (f) {
    var p = f.properties || {}, c = (f.geometry || {}).coordinates || [];
    var km = geo.distance(pos, { lat: c[1], lon: c[0] }) / 1000;
    var felt = p.mag >= 3 && km < 40 * p.mag * p.mag / 9 + 40;   // ~80 km for M3, ~200 km for M5
    if (!felt || now - p.time > 3600000) return;
    if (!best || p.mag - km / 100 > best.mag - best.km / 100) best = { mag: p.mag, km: Math.round(km), at: p.time, place: p.place,
                                                                       dir: geo.bearing(pos, { lat: c[1], lon: c[0] }) };
  });
  return best;
}

function parseNws(d) {
  var order = { Extreme: 4, Severe: 3, Moderate: 2, Minor: 1 };
  var list = ((d && d.features) || []).map(function (f) { return f.properties || {}; })
    .filter(function (p) { return p.status !== 'Test' && p.messageType !== 'Cancel'; })
    .sort(function (a, b) { return (order[b.severity] || 0) - (order[a.severity] || 0); });
  var p = list[0];
  return p ? { event: p.event, severity: p.severity, headline: p.headline, ends: Date.parse(p.ends || p.expires) || null } : null;
}

function parseWiki(d, pos) {
  var pages = d && d.query && d.query.pages;
  if (!pages) return [];
  return Object.keys(pages).map(function (k) { return pages[k]; }).filter(function (p) { return p.coordinates && p.extract; })
    .map(function (p) {
      var c = p.coordinates[0];
      return { title: p.title, text: String(p.extract).replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').trim(),
               m: Math.round(geo.distance(pos, { lat: c.lat, lon: c.lon })), dir: geo.bearing(pos, { lat: c.lat, lon: c.lon }) };
    }).sort(function (a, b) { return a.m - b.m; });
}

function parseHolidays(list) {
  return (list || []).filter(function (h) { return h.global !== false && (h.types || ['Public']).indexOf('Public') >= 0; })
    .map(function (h) { return { date: h.date, name: h.name, local: h.localName }; });
}

// ---- the fetchers --------------------------------------------------------------------------------
// due(st): worth asking now (given the last result `last`); run(st): a promise of the data.
var F = {
  country: {
    every: 12 * 60, moved: 20000,
    run: function (st) {
      return net.getJson('https://photon.komoot.io/reverse?limit=1&lat=' + st.pos.lat.toFixed(4) + '&lon=' + st.pos.lon.toFixed(4), { timeoutMs: 15000 })
        .then(function (d) {
          var p = d.features && d.features[0] && d.features[0].properties;
          return p ? { cc: String(p.countrycode || '').toUpperCase(), city: p.city || p.locality || p.name || '' } : null;
        });
    }
  },
  marine: {
    every: 180, moved: 5000,
    run: function (st) {
      return net.getJson('https://marine-api.open-meteo.com/v1/marine?latitude=' + st.pos.lat.toFixed(3) + '&longitude=' + st.pos.lon.toFixed(3) +
        '&hourly=sea_level_height_msl,wave_height,wave_period,sea_surface_temperature&forecast_days=2&timezone=auto&cell_selection=sea', { timeoutMs: 15000 })
        .then(function (d) { return parseMarine(d, st.pos, st.now); });
    }
  },
  fx: {
    every: 12 * 60,
    when: function (st) { return st.cc && st.home && st.cc !== st.home.cc && st.here && st.home.currency !== st.here.currency; },
    run: function (st) {
      var from = st.home.currency, to = st.here.currency;
      return net.getJson('https://open.er-api.com/v6/latest/' + from, { timeoutMs: 15000 }).then(function (d) {
        var r = d && d.rates && d.rates[to];
        return r ? { from: from, to: to, rate: r, at: (d.time_last_update_unix || 0) * 1000 } : null;
      });
    }
  },
  holidays: {
    every: 24 * 60,
    key: function (st) { return st.cc + new Date(st.now).getFullYear(); },
    when: function (st) { return !!st.cc; },
    run: function (st) {
      var y = new Date(st.now).getFullYear();
      return net.getJson('https://date.nager.at/api/v3/PublicHolidays/' + y + '/' + st.cc, { timeoutMs: 15000 }).then(parseHolidays);
    }
  },
  air: {
    every: 60, moved: 10000,
    run: function (st) {
      return net.getJson('https://air-quality-api.open-meteo.com/v1/air-quality?latitude=' + st.pos.lat.toFixed(3) + '&longitude=' + st.pos.lon.toFixed(3) +
        '&current=us_aqi,pm2_5&hourly=us_aqi,grass_pollen,birch_pollen,ragweed_pollen,alder_pollen&timezone=auto&forecast_days=1', { timeoutMs: 15000 })
        .then(function (d) { return parseAir(d, st.now); });
    }
  },
  aurora: {
    every: 180,
    when: function (st) { return Math.abs(st.pos.lat) >= 40; },
    run: function (st) {
      return net.getJson('https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json', { timeoutMs: 15000 })
        .then(function (d) { return parseKp(Array.isArray(d) ? d : [], st.now, 15); });
    }
  },
  quakes: {
    every: 10,
    run: function (st) {
      return net.getJson('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_hour.geojson', { timeoutMs: 15000 })
        .then(function (d) { return parseQuakes(d, st.pos, st.now); });
    }
  },
  alerts: {
    every: 15, moved: 10000,
    when: function (st) { return st.cc === 'US'; },
    run: function (st) {
      return net.getJson('https://api.weather.gov/alerts/active?point=' + st.pos.lat.toFixed(4) + ',' + st.pos.lon.toFixed(4),
                         { timeoutMs: 15000, headers: { Accept: 'application/geo+json' } }).then(parseNws);
    }
  },
  nearby: {
    every: 10, moved: 300,
    when: function (st) { return st.exploring; },
    run: function (st) {
      return net.getJson('https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=geosearch&ggscoord=' +
        st.pos.lat.toFixed(5) + '%7C' + st.pos.lon.toFixed(5) + '&ggsradius=500&ggslimit=6&prop=extracts%7Ccoordinates' +
        '&exintro=1&explaintext=1&exsentences=1&exlimit=6', { timeoutMs: 15000, headers: { 'Api-User-Agent': 'AdaptiveInfo-watchface/1.0' } })
        .then(function (d) { return parseWiki(d, st.pos); });
    }
  }
};

var cache = {};   // name -> { at, pos, key, data, error }

function due(name, st) {
  var f = F[name], c = cache[name];
  if (!st.pos) return false;
  if (f.when && !f.when(st)) return false;
  if (!c) return true;
  if (f.key && c.key !== f.key(st)) return true;
  if (f.moved && geo.distance(c.pos, st.pos) > f.moved) return true;
  return st.now - c.at > (c.error ? Math.min(f.every, 30) : f.every) * 60000;
}

// Asks what's due, at most `max` at a time. Resolves when they're in.
function refresh(st, max) {
  var names = Object.keys(F).filter(function (n) { return due(n, st); }).slice(0, max || 3);
  return Promise.all(names.map(function (n) {
    var f = F[n];
    cache[n] = Object.assign({}, cache[n], { at: st.now, pos: st.pos, key: f.key ? f.key(st) : null });
    return f.run(st).then(function (data) { cache[n].data = data; cache[n].dataAt = st.now; cache[n].error = null; },
                          function (e) { cache[n].error = e.message || String(e); });
  }));
}

// What's known, for cards: only results for where you are now.
function get(name, st) {
  var c = cache[name], f = F[name];
  if (!c || c.data == null) return null;
  if (f.when && !f.when(st)) return null;
  // It couldn't be fetched again for a long time: what it said then isn't now.
  if (st.now && c.dataAt && st.now - c.dataAt > Math.max(3 * f.every, 60) * 60000) return null;
  if (f.moved && st.pos && c.pos && geo.distance(c.pos, st.pos) > f.moved * 3) return null;
  return c.data;
}

function status() {
  var out = {};
  Object.keys(cache).forEach(function (n) { out[n] = { at: cache[n].at, ok: cache[n].data != null, error: cache[n].error || null }; });
  return out;
}

module.exports = { refresh: refresh, get: get, status: status, due: due, _cache: cache,
                   parseMarine: parseMarine, parseAir: parseAir, parseKp: parseKp, parseQuakes: parseQuakes,
                   parseNws: parseNws, parseWiki: parseWiki, parseHolidays: parseHolidays };
