// Weather from Open-Meteo (free, no key). Also snow numbers for the ski context.
var net = require('./net');
var P = require('./protocol');

function describe(code) {
  if (code === 0) return { icon: P.ICON.SUN, text: 'Clear' };
  if (code === 1 || code === 2) return { icon: P.ICON.PARTLY, text: code === 1 ? 'Mostly clear' : 'Partly cloudy' };
  if (code === 3) return { icon: P.ICON.CLOUD, text: 'Cloudy' };
  if (code === 45 || code === 48) return { icon: P.ICON.CLOUD, text: 'Fog' };
  if (code >= 51 && code <= 57) return { icon: P.ICON.RAIN, text: 'Drizzle' };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return { icon: P.ICON.RAIN, text: code >= 80 ? 'Showers' : 'Rain' };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { icon: P.ICON.SNOW, text: 'Snow' };
  if (code >= 95) return { icon: P.ICON.BOLT, text: 'Storms' };
  return { icon: P.ICON.CLOUD, text: '—' };
}

// The Weather app's own conditions (the author's PebbleOS-NS), whose icons the hourly card draws.
function wxType(code) {
  var W = P.WX;
  if (code === 0 || code === 1) return W.SUN;
  if (code === 2) return W.PARTLY;
  if (code === 3) return W.CLOUDY;
  if (code === 45 || code === 48) return W.GENERIC;
  if (code === 56 || code === 57 || code === 66 || code === 67) return W.RAIN_SNOW;
  if ((code >= 51 && code <= 55) || code === 61 || code === 63 || code === 80 || code === 81) return W.LIGHT_RAIN;
  if (code === 65 || code === 82 || code >= 95) return W.HEAVY_RAIN;
  if (code === 75 || code === 86) return W.HEAVY_SNOW;
  if ((code >= 71 && code <= 77) || code === 85) return W.LIGHT_SNOW;
  return W.GENERIC;
}

// The moon's elongation from the sun in degrees [0, 360) at `ms`: 0 new, 90 first quarter, 180
// full, 270 last quarter. Meeus' main periodic terms, as the author's PebbleOS-NS Weather app
// (from the Halcylune watchface) has them; good to a few hours.
function moonElongation(ms) {
  var days = (ms / 1000 - 946728000) / 86400;
  function wrap(a) { a = a % 360; return a < 0 ? a + 360 : a; }
  function sin(a) { return Math.sin(a * Math.PI / 180); }
  var d = wrap(297.8501921 + 12.19074912 * days);
  var m = wrap(357.5291092 + 0.98560028 * days);
  var mp = wrap(134.9633964 + 13.06499295 * days);
  return wrap(d + 6.289 * sin(mp) - 2.100 * sin(m) + 1.274 * sin(2 * d - mp) + 0.658 * sin(2 * d) +
              0.214 * sin(2 * mp) - 0.110 * sin(d));
}

// '2026-12-09T07:12' (local time at the place) to minutes after midnight, or -1.
function minutesOfDay(s) {
  var m = /T(\d\d):(\d\d)/.exec(s || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : -1;
}

function fetchWeather(pos, imperial) {
  var url = 'https://api.open-meteo.com/v1/forecast?latitude=' + pos.lat.toFixed(4) + '&longitude=' + pos.lon.toFixed(4) +
    '&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,wind_gusts_10m,is_day,precipitation' +
    '&hourly=temperature_2m,apparent_temperature,weather_code,precipitation_probability,wind_speed_10m,snowfall,snow_depth,is_day,cloud_cover,wind_gusts_10m' +
    '&daily=temperature_2m_max,temperature_2m_min,weather_code,snowfall_sum,sunrise,sunset,uv_index_max,precipitation_probability_max,wind_gusts_10m_max' +
    '&minutely_15=precipitation&forecast_minutely_15=12' +
    '&forecast_days=2&timezone=auto' +
    (imperial ? '&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch' : '');
  return net.getJson(url, { timeoutMs: 15000 }).then(function (d) {
    var cur = d.current || {}, hourly = d.hourly || {}, daily = d.daily || {};
    var desc = describe(cur.weather_code);
    var now = Date.now();
    var hours = [];
    var times = hourly.time || [];
    var offset = (d.utc_offset_seconds || 0) * 1000;
    // The next 12 hours, for the hourly card: each with the Weather app's condition, and at night
    // the moon's phase then.
    for (var i = 0; i < times.length && hours.length < 12; i++) {
      var t = Date.parse(times[i] + ':00Z') - offset;
      if (t < now - 1800000) continue;
      var hd = describe(hourly.weather_code[i]);
      var night = hourly.is_day ? hourly.is_day[i] === 0 : false;
      hours.push({ t: t, temp: Math.round(hourly.temperature_2m[i]), icon: hd.icon, text: hd.text, code: hourly.weather_code[i],
                   wx: wxType(hourly.weather_code[i]), night: night, moon: night ? Math.round(moonElongation(t)) : -1,
                   pop: hourly.precipitation_probability ? hourly.precipitation_probability[i] : null });
    }
    // The next day and a half, hour by hour, for "what will it be like when I'm out".
    var detail = [];
    for (var x = 0; x < times.length && detail.length < 36; x++) {
      var tx = Date.parse(times[x] + ':00Z') - offset;
      if (tx < now - 3600000) continue;
      var dx = describe(hourly.weather_code[x]);
      detail.push({ t: tx, temp: Math.round(hourly.temperature_2m[x]),
                    feels: hourly.apparent_temperature ? Math.round(hourly.apparent_temperature[x]) : null,
                    icon: dx.icon, text: dx.text,
                    pop: hourly.precipitation_probability ? hourly.precipitation_probability[x] : null,
                    wind: hourly.wind_speed_10m ? Math.round(hourly.wind_speed_10m[x]) : null,
                    gust: hourly.wind_gusts_10m ? Math.round(hourly.wind_gusts_10m[x]) : null,
                    cloud: hourly.cloud_cover ? hourly.cloud_cover[x] : null });
    }
    var depthNow = null;
    if (hourly.snow_depth) {
      for (var j = 0; j < times.length; j++) {
        var tj = Date.parse(times[j] + ':00Z') - offset;
        if (tj >= now - 3600000) { depthNow = hourly.snow_depth[j]; break; }
      }
    }
    var snow24 = 0;
    if (hourly.snowfall) {
      for (var k = 0; k < times.length; k++) {
        var tk = Date.parse(times[k] + ':00Z') - offset;
        if (tk >= now - 86400000 && tk <= now) snow24 += hourly.snowfall[k] || 0;
      }
    }
    // Rain in the next three hours, 15 minutes at a time: when it starts if it's dry now.
    var m15 = d.minutely_15 || {}, rainSoon = null;
    var wetNow = (cur.precipitation || 0) >= 0.1;
    (m15.time || []).some(function (s, i) {
      var t = Date.parse(s + ':00Z') - offset, mm = (m15.precipitation || [])[i] || 0;
      if (t < now - 900000) return false;
      if (mm >= 0.1 && !wetNow) { rainSoon = { at: Math.max(t, now), mm: mm }; return true; }
      return false;
    });
    var gustPeak = null;
    detail.forEach(function (h) {
      if (h.gust != null && h.t < now + 14 * 3600000 && (!gustPeak || h.gust > gustPeak.v)) gustPeak = { v: h.gust, at: h.t };
    });
    return {
      at: now,
      rainSoon: rainSoon,
      wetNow: wetNow,
      gustPeak: gustPeak,
      lowTomorrow: daily.temperature_2m_min && daily.temperature_2m_min[1] != null ? Math.round(daily.temperature_2m_min[1]) : null,
      snowTomorrow: daily.snowfall_sum ? daily.snowfall_sum[1] : null,
      pos: { lat: pos.lat, lon: pos.lon },
      imperial: !!imperial,
      temp: Math.round(cur.temperature_2m),
      feels: Math.round(cur.apparent_temperature),
      code: cur.weather_code,
      icon: desc.icon,
      text: desc.text,
      wx: wxType(cur.weather_code),
      night: cur.is_day === 0,
      moon: cur.is_day === 0 ? Math.round(moonElongation(now)) : -1,
      wind: Math.round(cur.wind_speed_10m),
      gust: Math.round(cur.wind_gusts_10m),
      high: daily.temperature_2m_max ? Math.round(daily.temperature_2m_max[0]) : null,
      low: daily.temperature_2m_min ? Math.round(daily.temperature_2m_min[0]) : null,
      snowToday: daily.snowfall_sum ? daily.snowfall_sum[0] : 0,   // cm (or inch if imperial? Open-Meteo snowfall is cm)
      snow24: snow24,
      snowDepth: depthNow,   // metres
      precip: daily.precipitation_probability_max ? daily.precipitation_probability_max[0] : null,
      uv: daily.uv_index_max ? Math.round(daily.uv_index_max[0]) : null,
      sunrise: minutesOfDay(daily.sunrise && daily.sunrise[0]),
      sunset: minutesOfDay(daily.sunset && daily.sunset[0]),
      tomorrow: daily.weather_code ? describe(daily.weather_code[1]).text : '',
      hours: hours,
      detail: detail,
      sunsetMs: daily.sunset && daily.sunset[0] ? Date.parse(daily.sunset[0] + ':00Z') - offset : null
    };
  });
}

// The forecast for the hour around `t` (ms), or null.
function at(w, t) {
  if (!w || !w.detail) return null;
  var best = null;
  w.detail.forEach(function (h) { if (h.t <= t + 1800000 && (!best || h.t > best.t)) best = h; });
  return best;
}

module.exports = { fetchWeather: fetchWeather, describe: describe, at: at, wxType: wxType, moonElongation: moonElongation };
