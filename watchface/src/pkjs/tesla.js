// Your Tesla, read only: where it's navigating to (the driving view goes there) and anything it
// wants you to know (cards). The sign-in comes from the Tesla Remote app (github.com/TomBolger/
// tesla-remote): its backup code brings the Tesla app you made there (client id and secret, the key's
// domain, region, relay, car); this face then signs in once itself, because Tesla's sign-ins renew
// with single-use tokens and two apps sharing one would sign each other out. No car key: the face
// never sends the car a command, so it never needs one.
//
// Cost: Tesla charges per request (each account gets a monthly allowance). While you drive it reads
// the car once a minute; otherwise it asks every half hour whether the car is awake and reads it only
// then, so it never wakes the car. Token handling follows tesla-remote/src/pkjs/tesla.js.
var store = require('./store');
var net = require('./net');

var CFG = 'ai.tesla.cfg', TOKENS = 'ai.tesla.tokens', LAST = 'ai.tesla.last';
var FLEET = { na: 'https://fleet-api.prd.na.vn.cloud.tesla.com', eu: 'https://fleet-api.prd.eu.vn.cloud.tesla.com' };
var AUTH = 'https://auth.tesla.com/oauth2/v3/authorize';
var TOKEN_URL = 'https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token';
var SCOPES = 'openid offline_access vehicle_device_data vehicle_location';
var RELAY = 'https://tesla-remote-relay.tombolger.workers.dev';
var DRIVING_EVERY = 60000, IDLE_EVERY = 30 * 60000, AFTER_PARK = 2 * 60000;

function log(s) { console.log('[ai] tesla: ' + s); }
function cfg() { return store.getJson(CFG, {}) || {}; }
function saveCfg(c) { store.setJson(CFG, c); }
function tokens() { return store.getJson(TOKENS, {}) || {}; }
function base() { var c = cfg(); return c.base || FLEET[c.region === 'eu' ? 'eu' : 'na']; }
function linked() { var c = cfg(); return !!(c.clientId && c.redirectUri); }
function signedIn() { var t = tokens(); return linked() && !!(t.refresh || t.access); }

function TErr(code, text) { var e = new Error(text); e.code = code; return e; }

// The Pebble app blocks Tesla's car server (no CORS headers): those calls go through Tesla Remote's
// relay, which stores nothing. Sign-in calls go direct.
function viaRelay(url) {
  var r = cfg().relay || RELAY;
  if (r === 'off' || url.indexOf('https://fleet-api.') !== 0) return url;
  return r.replace(/\/+$/, '') + '/' + url.slice(8);
}
function http(method, url, headers, body) {
  return net.request(method, viaRelay(url), { headers: headers, body: body, timeoutMs: 30000, full: true }).then(function (r) {
    var j = null;
    try { j = JSON.parse(r.text); } catch (e) {}
    return { status: r.status, json: j };
  }, function () { return { status: 0, json: null }; });
}
function form(o) { return Object.keys(o).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(o[k]); }).join('&'); }

// ---- linking and signing in ------------------------------------------------------------------------
// The settings page decrypts Tesla Remote's backup code and sends its config here (never its tokens
// or car key: those stay with Tesla Remote).
function link(c) {
  if (!c || !c.clientId || !c.redirectUri) throw new Error('That backup code has no Tesla app in it.');
  var keep = { clientId: c.clientId, clientSecret: c.clientSecret || '', domain: c.domain || '', region: c.region === 'eu' ? 'eu' : 'na',
               base: c.base || '', redirectUri: c.redirectUri, relay: c.relay || RELAY, vin: c.vin || '', vehicles: c.vehicles || [],
               carName: c.carName || '' };
  saveCfg(keep);
  store.setJson(TOKENS, {});
  return keep;
}
function unlink() { store.setJson(CFG, {}); store.setJson(TOKENS, {}); store.setJson(LAST, null); }

// Where to sign in: Tesla's page, which sends you back to Tesla Remote's page to copy the code.
function signInUrl() {
  var c = cfg();
  if (!linked()) return '';
  return AUTH + '?' + form({ response_type: 'code', client_id: c.clientId, redirect_uri: c.redirectUri, scope: SCOPES,
                              state: 'ai' + Math.random().toString(36).slice(2, 10), prompt_missing_scopes: 'true' });
}

function saveTokens(j, used) {
  var t = tokens();
  t.access = j.access_token;
  if (j.refresh_token) {
    if (used && used !== j.refresh_token) t.prevRefresh = used;   // Tesla honours the last one for a day
    t.refresh = j.refresh_token;
  }
  t.expiresAt = Date.now() + (j.expires_in || 28800) * 1000;
  store.setJson(TOKENS, t);
  var c = cfg();
  if (c.authError) { delete c.authError; saveCfg(c); }
}

function signIn(code) {
  var c = cfg();
  code = String(code || '').trim().replace(/^.*[?&]code=([^&#]+).*$/, '$1');
  if (!linked()) return Promise.reject(new Error('Paste your Tesla Remote backup code first.'));
  if (!code) return Promise.reject(new Error('Paste the code Tesla\'s page showed you.'));
  return http('POST', TOKEN_URL, { 'Content-Type': 'application/x-www-form-urlencoded' }, form({
    grant_type: 'authorization_code', client_id: c.clientId, client_secret: c.clientSecret, code: decodeURIComponent(code),
    audience: base(), redirect_uri: c.redirectUri, scope: SCOPES
  })).then(function (r) {
    if (r.status !== 200 || !r.json || !r.json.access_token) {
      throw new Error('Tesla didn\'t accept that code' + (r.json && (r.json.error_description || r.json.error) ? ': ' + (r.json.error_description || r.json.error) : '') + '. Codes work once, for a few minutes.');
    }
    saveTokens(r.json);
    return api('GET', '/api/1/users/region').then(function (j) {
      if (j.response && j.response.fleet_api_base_url) { var c2 = cfg(); c2.base = j.response.fleet_api_base_url; saveCfg(c2); }
    }, function () {}).then(listVehicles);
  });
}

// One refresh at a time: refresh tokens are single use.
var refreshing = null;
function refresh() {
  if (refreshing) return refreshing;
  var t = tokens();
  if (!t.refresh) return Promise.reject(TErr('setup', 'Sign in to Tesla (settings, Tesla).'));
  function use(rt) {
    return http('POST', TOKEN_URL, { 'Content-Type': 'application/x-www-form-urlencoded' },
                form({ grant_type: 'refresh_token', client_id: cfg().clientId, refresh_token: rt })).then(function (r) {
      if (r.status === 200 && r.json && r.json.access_token) { saveTokens(r.json, rt); return; }
      if (r.status === 0) throw TErr('net', 'No connection to Tesla');
      if (r.status >= 400 && r.status < 500 && r.json && /invalid_grant|login_required|invalid_token|unauthorized_client/i.test(r.json.error || '')) {
        throw TErr('expired', 'Tesla ended the sign-in');
      }
      throw TErr('server', 'Tesla sign-in busy');
    });
  }
  refreshing = use(t.refresh).catch(function (e) {
    if (e.code === 'expired' && t.prevRefresh && t.prevRefresh !== t.refresh) return use(t.prevRefresh);
    throw e;
  }).catch(function (e) {
    if (e.code === 'expired') { var c = cfg(); c.authError = 'Sign in to Tesla again (settings, Tesla).'; saveCfg(c); }
    throw e;
  });
  var clear = function () { refreshing = null; };
  refreshing.then(clear, clear);
  return refreshing;
}
function withToken() {
  var t = tokens();
  if (!t.access && !t.refresh) return Promise.reject(TErr('setup', 'Sign in to Tesla (settings, Tesla).'));
  if (!t.access || Date.now() > (t.expiresAt || 0) - 120000) return refresh();
  return Promise.resolve();
}
function api(method, path, retried) {
  return withToken().then(function () {
    return http(method, base() + path, { Authorization: 'Bearer ' + tokens().access });
  }).then(function (r) {
    var msg = r.json && (r.json.error_description || r.json.error) || '';
    if (r.status >= 200 && r.status < 300) return r.json || {};
    if (r.status === 401 && !retried) return refresh().then(function () { return api(method, path, true); });
    if (r.status === 408 || /offline or asleep|vehicle unavailable/i.test(msg)) throw TErr('asleep', 'The car is asleep');
    if (r.status === 0) throw TErr('net', 'Can\'t reach Tesla');
    if (r.status === 402) throw TErr('billing', 'Tesla wants billing set up for your app (developer.tesla.com)');
    if (r.status === 403) throw TErr('perm', 'Tesla refused: ' + (msg || 'missing permission'));
    if (r.status === 429) throw TErr('limit', 'Tesla says too many requests');
    throw TErr('http', 'Tesla error ' + r.status + (msg ? ': ' + String(msg).slice(0, 80) : ''));
  });
}

function listVehicles() {
  return api('GET', '/api/1/vehicles').then(function (j) {
    var list = (j.response || []).map(function (v) { return { vin: v.vin, name: v.display_name || 'Tesla', state: v.state }; });
    var c = cfg();
    c.vehicles = list;
    if (!c.vin || !list.some(function (v) { return v.vin === c.vin; })) c.vin = list.length ? list[0].vin : '';
    var car = list.filter(function (v) { return v.vin === c.vin; })[0];
    if (car) c.carName = car.name;
    saveCfg(c);
    return list;
  });
}

// ---- reading the car -----------------------------------------------------------------------------
var st = { at: 0, busy: false, error: null, parkedAt: 0, wasDriving: false };

function data() {
  var c = cfg();
  // A refusal of the car's location is asked again every few hours (a passing 403, or you allowed it since).
  if (c.noLocation && Date.now() - (c.noLocationAt || 0) > 6 * 3600000) { c.noLocation = false; saveCfg(c); }
  var parts = 'charge_state;drive_state;vehicle_state' + (c.noLocation ? '' : ';location_data');
  return api('GET', '/api/1/vehicles/' + c.vin + '/vehicle_data?endpoints=' + encodeURIComponent(parts)).then(function (j) {
    var d = j.response || {};
    var sd = slim(d), prev = last(), dr = sd.drive || {};
    // When a route first showed up in the parked car (routeSet looks quickly for 20 minutes only).
    var routeSince = !driving(sd) && (dr.dest || dr.destLat != null) ? (prev && prev.routeSince) || Date.now() : 0;
    store.setJson(LAST, { at: Date.now(), d: sd, routeSince: routeSince });
    return d;
  }, function (e) {
    if (e.code === 'perm' && !c.noLocation) { var c2 = cfg(); c2.noLocation = true; c2.noLocationAt = Date.now(); saveCfg(c2); return data(); }
    throw e;
  });
}
// Only what the face uses is kept.
function slim(d) {
  var ds = d.drive_state || {}, cs = d.charge_state || {}, vs = d.vehicle_state || {};
  return {
    drive: { lat: ds.latitude, lon: ds.longitude, shift: ds.shift_state || null, speed: ds.speed, heading: ds.heading,
             dest: ds.active_route_destination || '', destLat: ds.active_route_latitude, destLon: ds.active_route_longitude,
             mins: ds.active_route_minutes_to_arrival, delay: ds.active_route_traffic_minutes_delay,
             energy: ds.active_route_energy_at_arrival, miles: ds.active_route_miles_to_arrival },
    charge: { level: cs.battery_level, range: cs.battery_range, state: cs.charging_state, limit: cs.charge_limit_soc,
              full: cs.minutes_to_full_charge, port: cs.charge_port_door_open },
    car: { locked: vs.locked, present: vs.is_user_present, sentry: vs.sentry_mode,
           doors: [vs.df, vs.pf, vs.dr, vs.pr].map(Boolean), frunk: !!vs.ft, trunk: !!vs.rt,
           windows: [vs.fd_window, vs.fp_window, vs.rd_window, vs.rp_window].map(Boolean),
           tpms: [vs.tpms_soft_warning_fl, vs.tpms_soft_warning_fr, vs.tpms_soft_warning_rl, vs.tpms_soft_warning_rr].map(Boolean),
           update: vs.software_update && vs.software_update.status || '', version: vs.software_update && vs.software_update.version || '' }
  };
}
function last() { return store.getJson(LAST, null); }

function driving(d) { return !!d && (d.drive.shift === 'D' || d.drive.shift === 'R' || d.drive.speed > 0); }

// Called on each beat. o: { now, driving (the phone thinks you're driving), soon (you're on the move), pos }.
// Resolves the latest reading when it read the car, else null.
function tick(o) {
  if (!signedIn() || !cfg().vin || st.busy) return Promise.resolve(null);
  var now = o.now || Date.now(), L = last(), was = L && driving(L.d);
  // About to set off (you're on the move, or the car has a route in it while parked near you): a
  // look every couple of minutes, so the driving view starts as the car pulls away.
  var every = o.driving || was ? DRIVING_EVERY : st.parkedAt && now - st.parkedAt < 10 * 60000 || o.soon || routeSet(o.pos, now) ? AFTER_PARK : IDLE_EVERY;
  if (now - st.at < every) return Promise.resolve(null);
  st.at = now; st.busy = true;
  // Not driving: ask whether it's awake first (reading an asleep car would wake it, and costs more).
  var awake = o.driving || was ? Promise.resolve(true) : api('GET', '/api/1/vehicles/' + cfg().vin).then(function (j) {
    return (j.response && j.response.state) === 'online';
  });
  return awake.then(function (on) {
    if (!on) {
      // Asleep since the last reading: parked, and just as it was then.
      if (L && !driving(L.d)) { L.still = now; store.setJson(LAST, L); }
      return null;
    }
    return data().then(function () {
      var now2 = last();
      if (was && !driving(now2.d)) st.parkedAt = now;   // just parked: a look in a couple of minutes (doors, windows)
      return now2;
    });
  }).then(function (r) { st.error = null; st.busy = false; return r; }, function (e) {
    st.busy = false;
    st.error = e.code === 'asleep' ? null : e.message;
    if (e.code !== 'asleep') log(e.message);
    return null;
  });
}

// Is the car near you? Both of you move while driving, and the phone's fix and the car's reading
// are taken at different moments, so the allowance grows with the gap.
function near(L, pos, now) {
  var dr = L.d.drive;
  if (!pos || dr.lat == null) return true;
  var gap = Math.abs((pos.t || now) - L.at) / 1000;
  return distanceM(pos, { lat: dr.lat, lon: dr.lon }) <= 400 + 40 * Math.min(gap, 300);
}
// The car is in gear, read in the last 3 minutes, and you're in it (or near it).
function inDrive(pos, now) {
  var L = last();
  now = now || Date.now();
  return !!L && now - L.at <= 3 * 60000 && driving(L.d) && !!pos && L.d.drive.lat != null && near(L, pos, now);
}
// Parked near you with a route set in the last 20 minutes: you're about to drive.
function routeSet(pos, now) {
  var L = last();
  now = now || Date.now();
  if (!L || now - L.at > 20 * 60000 || !L.routeSince || now - L.routeSince > 20 * 60000 || driving(L.d)) return false;
  var dr = L.d.drive;
  return !!(dr.dest || dr.destLat != null) && !!pos && dr.lat != null && distanceM(pos, { lat: dr.lat, lon: dr.lon }) < 300;
}

// The car's navigation, when you are in it: { name, lat, lon, mins, delay, energy } or { none: true }
// (it's driving with no route), or null (no word from the car).
function destination(pos, now) {
  var L = last();
  if (!L || (now || Date.now()) - L.at > 3 * 60000) return null;
  var dr = L.d.drive;
  if (!near(L, pos, now || Date.now())) return null;   // not your car right now: you're far from it
  if (!dr.dest && dr.destLat == null) return driving(L.d) ? { none: true } : null;
  return { name: String(dr.dest || 'Car destination').slice(0, 40), lat: dr.destLat, lon: dr.destLon, mins: dr.mins,
           delay: dr.delay, energy: dr.energy, miles: dr.miles };
}

function distanceM(a, b) {
  var R = 6371000, rad = Math.PI / 180, la1 = a.lat * rad, la2 = b.lat * rad;
  var h = Math.pow(Math.sin((la2 - la1) / 2), 2) + Math.cos(la1) * Math.cos(la2) * Math.pow(Math.sin((b.lon - a.lon) * rad / 2), 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Where the car was last known to be: { pos, seen, driving }, or null. seen: the last look at it, asleep
// where it was read counting as one.
function whereabouts() {
  var L = last(), dr = L && L.d.drive;
  if (!dr || dr.lat == null) return null;
  return { pos: { lat: dr.lat, lon: dr.lon }, seen: Math.max(L.at, L.still || 0), driving: driving(L.d) };
}

// What the car wants you to know, as items for the face's cards ({about, title, detail, importance,
// icon, until}). o: { now, pos (where you are), rainSoon (true when rain is coming) }.
function attention(o) {
  var L = last(), now = o.now || Date.now();
  var seen = L ? Math.max(L.at, L.still || 0) : 0;
  if (!L || now - seen > 3 * 3600000) return [];
  var d = L.d, car = d.car, ch = d.charge, out = [], name = cfg().carName || 'Your car';
  var away = o.pos && d.drive.lat != null ? distanceM(o.pos, { lat: d.drive.lat, lon: d.drive.lon }) > 150 : null;
  var parked = !driving(d), until = now + 3 * 3600000;
  function add(about, title, detail, importance, icon) { out.push({ about: 'car:' + about, title: title, detail: detail, importance: importance, icon: icon, until: until, from: now, src: 'tesla', at: seen }); }
  var DOORS = ['driver door', 'passenger door', 'rear left door', 'rear right door'];
  var open = car.doors.map(function (x, i) { return x ? DOORS[i] : null; }).filter(Boolean);
  if (car.frunk) open.push('frunk');
  if (car.trunk) open.push('trunk');
  if (parked && open.length && car.present !== true) add('open', name + ': ' + open[0] + (open.length > 1 ? ' +' + (open.length - 1) : '') + ' open', 'Left open while parked', 5, 'car');
  var win = car.windows.filter(Boolean).length;
  if (parked && win && car.present !== true) add('windows', name + ': ' + (win > 1 ? win + ' windows' : 'a window') + ' open', o.rainSoon ? 'Rain is on the way' : 'Open while parked', o.rainSoon ? 5 : 4, 'car');
  if (parked && away && car.locked === false) add('unlocked', name + ' is unlocked', 'You walked away without locking it', 4, 'car');
  var low = car.tpms.map(function (x, i) { return x ? ['front left', 'front right', 'rear left', 'rear right'][i] : null; }).filter(Boolean);
  if (low.length) add('tires', 'Low tire pressure', 'Check the ' + low.join(' and ') + ' tire' + (low.length > 1 ? 's' : ''), 4, 'car');
  if (ch.state === 'Charging' && ch.full != null) add('charging', 'Charging to ' + ch.limit + '%', 'Full in ' + (ch.full >= 60 ? Math.floor(ch.full / 60) + 'h ' : '') + (ch.full % 60) + 'm, now ' + ch.level + '%', 2, 'battery');
  else if (ch.state === 'Complete') add('charged', name + ' charged to ' + ch.level + '%', 'Done charging', 2, 'battery');
  else if (parked && ch.level != null && ch.level <= 20 && ch.state !== 'Charging') add('low', name + ' at ' + ch.level + '%', 'About ' + Math.round(ch.range || 0) + ' mi left: plug it in', 4, 'battery');
  if (car.update === 'available' || car.update === 'scheduled') add('update', 'Car update ready', car.version ? 'Version ' + car.version : 'Install from the car or the Tesla app', 1, 'car');
  return out;
}

function status() {
  var c = cfg(), L = last(), t = tokens();
  return { linked: linked(), signedIn: signedIn(), car: c.carName || '', vin: c.vin ? '…' + c.vin.slice(-4) : '', cars: (c.vehicles || []).length,
           authError: c.authError || '', error: st.error, lastRead: L ? L.at : 0, noLocation: !!c.noLocation,
           route: L && L.d.drive.dest ? L.d.drive.dest : '', battery: L ? L.d.charge.level : null, tokenUntil: t.expiresAt || 0,
           vehicles: (c.vehicles || []).map(function (v) { return { vin: v.vin, name: v.name }; }), vinFull: c.vin || '' };
}

module.exports = { inDrive: inDrive, routeSet: routeSet, link: link, unlink: unlink, signInUrl: signInUrl, signIn: signIn, linked: linked, signedIn: signedIn, tick: tick,
                   destination: destination, whereabouts: whereabouts, attention: attention, status: status, last: last, listVehicles: listVehicles,
                   _slim: slim, _st: st };
