// Calendar from the Pebble app's built-in calendar/event plugin source (phone calendars: Google,
// iCloud, Outlook... whatever the phone syncs). Needs the Calendar permission.

var rules = require('./rules');
var events = [];
var listeners = [];
var sub = null;

function shape(prop, name) { return prop && prop[name]; }
function textOf(prop) {
  if (!prop) return '';
  return (prop.longText && prop.longText.text) || (prop.shortText && prop.shortText.text) || '';
}
function timeOf(prop) {
  if (!prop) return null;
  if (prop.timestamp && prop.timestamp.value) return prop.timestamp.value * 1000;
  if (prop.numericValue && prop.numericValue.value) return prop.numericValue.value * 1000;
  return null;
}

function parse(instances) {
  return (instances || []).map(function (inst) {
    var p = inst.properties || {};
    var start = timeOf(p.starts_at || p.start || p.start_time);
    var end = timeOf(p.ends_at || p.end || p.end_time);
    var allDay = !!(shape(p.all_day, 'boolean') && p.all_day.boolean.value);
    return {
      id: inst.instanceId,
      title: textOf(p.name || p.title) || 'Event',
      start: start,
      end: end || (start ? start + 3600000 : null),
      location: textOf(p.location),
      allDay: allDay
    };
  }).filter(function (e) { return e.start; }).sort(function (a, b) { return a.start - b.start; });
}

function start() {
  if (sub || typeof Pebble === 'undefined' || typeof Pebble.subscribeToSource !== 'function') return false;
  try {
    sub = Pebble.subscribeToSource({
      category: 'calendar',
      item: 'event',
      limit: 20,
      onData: function (env) {
        events = parse(env && env.instances);
        listeners.forEach(function (f) { f(events); });
      },
      onError: function (err) { console.log('calendar: ' + (err && (err.code || err.message))); }
    });
  } catch (e) {
    console.log('calendar subscribe failed: ' + e.message);
    return false;
  }
  return true;
}

// Your rules (rules.js) take out events you've said not to show ("no Zoe pickup on Tuesdays").
function upcoming(now, horizonMs) {
  return rules.events(events).filter(function (e) {
    return !e.allDay && e.end > now && e.start < now + (horizonMs || 86400000);
  });
}

module.exports = {
  start: start,
  onChange: function (f) { listeners.push(f); },
  upcoming: upcoming,
  all: function () { return rules.events(events); },
  _setForTest: function (list) { events = list; },
  parse: parse
};
