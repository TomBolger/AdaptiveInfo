// OpenStreetMap via the Overpass API (free, no key): ski areas, pistes and lifts, roads and
// paths for maps, and the venue you're standing in (with opening hours).
var net = require('./net');
var geo = require('./geo');

var ENDPOINT = 'https://overpass-api.de/api/interpreter';

function q(query, timeoutMs) {
  return net.postForm(ENDPOINT, { data: query }, { timeoutMs: timeoutMs || 25000 });
}

function ll(p) { return p.lat.toFixed(5) + ',' + p.lon.toFixed(5); }

// Are we in a ski area? landuse=winter_sports area containing us, or several pistes close by.
function skiCheck(pos) {
  var query = '[out:json][timeout:20];is_in(' + ll(pos) + ')->.a;area.a[landuse=winter_sports];out tags;' +
    'way["piste:type"="downhill"](around:700,' + ll(pos) + ');out count;';
  return q(query, 25000).then(function (d) {
    var name = null, pistes = 0, inArea = false;
    (d.elements || []).forEach(function (e) {
      if (e.type === 'area') { inArea = true; if (!name && e.tags && e.tags.name) name = e.tags.name; }
      if (e.type === 'count') pistes = parseInt((e.tags && (e.tags.ways || e.tags.total)) || '0', 10);
    });
    return { ski: inArea || pistes >= 3, name: name, pistes: pistes, at: Date.now(), pos: pos };
  });
}

// The whole ski area you're in (its landuse=winter_sports outline), else what's within `radius`.
// Runs and lifts more than FAR from you are left off: one card can't draw a whole region readably.
var FAR = 6000;
function skiMap(pos, radius) {
  var r = radius || 2500, at = ll(pos);
  var query = '[out:json][timeout:25];is_in(' + at + ')->.a;area.a[landuse=winter_sports]->.r;(' +
    'way["piste:type"="downhill"](area.r);way[aerialway](area.r);' +
    'way["piste:type"="downhill"](around:' + r + ',' + at + ');way[aerialway](around:' + r + ',' + at + '););out geom tags qt;';
  return q(query, 30000).then(function (d) {
    var pistes = [], lifts = [], seen = {};
    (d.elements || []).forEach(function (e) {
      if (!e.geometry || seen[e.id]) return;
      seen[e.id] = true;
      var pts = e.geometry.map(function (g) { return { lat: g.lat, lon: g.lon }; });
      if (!pts.some(function (p) { return geo.distance(p, pos) <= FAR; })) return;
      var t = e.tags || {};
      if (t.aerialway) { if (t.aerialway !== 'station' && t.aerialway !== 'pylon') lifts.push({ name: t.name || t.aerialway, kind: t.aerialway, pts: pts }); }
      else pistes.push({ name: t.name || '', difficulty: t['piste:difficulty'] || 'intermediate', pts: pts });
    });
    return { pistes: pistes, lifts: lifts, center: pos, radius: r, at: Date.now() };
  });
}

var ROADS_DRIVE = 'motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|motorway_link|trunk_link|primary_link|secondary_link';
var ROADS_FOOT = ROADS_DRIVE + '|service|footway|path|cycleway|track|pedestrian|steps';

function roads(pos, radius, foot) {
  var r = radius || 1200;
  var query = '[out:json][timeout:25];way[highway~"^(' + (foot ? ROADS_FOOT : ROADS_DRIVE) + ')$"](around:' + r + ',' + ll(pos) + ');out geom tags qt;';
  return q(query, 30000).then(function (d) {
    var ways = [];
    (d.elements || []).forEach(function (e) {
      if (!e.geometry) return;
      ways.push({
        highway: (e.tags && e.tags.highway) || '',
        name: (e.tags && e.tags.name) || '',
        pts: e.geometry.map(function (g) { return { lat: g.lat, lon: g.lon }; })
      });
    });
    return { ways: ways, center: pos, radius: r, foot: !!foot, at: Date.now() };
  });
}

var VENUE_RE = 'restaurant|bar|pub|cafe|fast_food|biergarten|ice_cream|food_court|nightclub';

function venues(pos, radius) {
  var r = radius || 60;
  var query = '[out:json][timeout:20];nwr[amenity~"^(' + VENUE_RE + ')$"](around:' + r + ',' + ll(pos) + ');out center tags;';
  return q(query, 25000).then(function (d) {
    var list = (d.elements || []).map(function (e) {
      var c = e.center || { lat: e.lat, lon: e.lon };
      var t = e.tags || {};
      return {
        id: e.type + '/' + e.id,
        name: t.name || t.brand || t.amenity,
        amenity: t.amenity,
        cuisine: (t.cuisine || '').replace(/_/g, ' ').replace(/;/g, ', '),
        hours: t.opening_hours || '',
        phone: t.phone || t['contact:phone'] || '',
        website: t.website || t['contact:website'] || '',
        lat: c.lat, lon: c.lon,
        dist: geo.distance(pos, { lat: c.lat, lon: c.lon })
      };
    }).filter(function (v) { return v.name; });
    list.sort(function (a, b) { return a.dist - b.dist; });
    return list.slice(0, 5);
  });
}

// ---- opening_hours (common subset) -------------------------------------------------------
var DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

function dayInSpec(spec, day) {
  return spec.split(',').some(function (part) {
    part = part.trim();
    var m = part.match(/^(Mo|Tu|We|Th|Fr|Sa|Su)(?:-(Mo|Tu|We|Th|Fr|Sa|Su))?$/);
    if (!m) return false;
    var a = DAYS.indexOf(m[1]), b = m[2] ? DAYS.indexOf(m[2]) : a;
    if (a <= b) return day >= a && day <= b;
    return day >= a || day <= b;
  });
}

function fmtTime(hhmm, imperial12) {
  var h = parseInt(hhmm.slice(0, 2), 10), m = hhmm.slice(3, 5);
  if (h >= 24) h -= 24;
  if (!imperial12) return (h < 10 ? '0' : '') + h + ':' + m;
  var ap = h >= 12 ? 'pm' : 'am';
  h = h % 12; if (h === 0) h = 12;
  return h + (m === '00' ? '' : ':' + m) + ap;
}

// Returns { open: bool|null, text: "Open until 10pm" | "Closed · opens 11am" | raw }.
function hoursToday(spec, now, twelveHour) {
  if (!spec) return { open: null, text: '' };
  if (/24\/7/.test(spec)) return { open: true, text: 'Open 24 hours' };
  var d = new Date(now);
  var day = d.getDay(), mins = d.getHours() * 60 + d.getMinutes();
  var ranges = null;
  spec.split(';').forEach(function (rule) {
    rule = rule.trim();
    var m = rule.match(/^([A-Za-z,\- ]+?)\s+(.+)$/);
    var daysPart = m ? m[1] : null, timesPart = m ? m[2] : rule;
    if (daysPart && !/^(Mo|Tu|We|Th|Fr|Sa|Su)/.test(daysPart)) { daysPart = null; timesPart = rule; }
    if (daysPart && !dayInSpec(daysPart, day)) return;
    if (/off|closed/i.test(timesPart)) { ranges = []; return; }
    var rs = [];
    timesPart.split(',').forEach(function (r) {
      var t = r.trim().match(/^(\d{1,2}:\d{2})-(\d{1,2}:\d{2})/);
      if (t) {
        var a = t[1].length === 4 ? '0' + t[1] : t[1], b = t[2].length === 4 ? '0' + t[2] : t[2];
        rs.push([a, b]);
      }
    });
    if (rs.length) ranges = rs;
  });
  if (ranges === null) return { open: null, text: spec.length > 40 ? spec.slice(0, 40) + '…' : spec };
  if (!ranges.length) return { open: false, text: 'Closed today' };
  for (var i = 0; i < ranges.length; i++) {
    var a = parseInt(ranges[i][0], 10) * 60 + parseInt(ranges[i][0].slice(3), 10);
    var b = parseInt(ranges[i][1], 10) * 60 + parseInt(ranges[i][1].slice(3), 10);
    if (b <= a) b += 24 * 60;
    if (mins >= a && mins < b) return { open: true, text: 'Open until ' + fmtTime(ranges[i][1], twelveHour) };
    if (mins < a) return { open: false, text: 'Opens ' + fmtTime(ranges[i][0], twelveHour) };
  }
  return { open: false, text: 'Closed now' };
}

module.exports = { skiCheck: skiCheck, skiMap: skiMap, roads: roads, venues: venues, hoursToday: hoursToday };
