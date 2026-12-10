// The desk planner: what is actually useful in the next few hours, given your calendar, the
// places you saved, and what you told it about yourself. It asks your own Gemini key for a
// plan, then this file (not the model) fetches the real route, traffic and weather.
//
// Honest limits: a Gemini API key does NOT carry what the Gemini app or Google knows about you
// (no Gmail, no Maps history, no saved memories). It knows only what is sent here: your calendar
// from the phone, your "About me" text and your saved places.
var agent = require('./agent');
var store = require('./store');
var places = require('./places');

var CACHE = 'ai.plan';

var SYSTEM = [
  'You plan a smartwatch face for the next few hours of its wearer\'s day. You are given the time, their calendar,',
  'what they told you about their routine, their saved places and the weather. Work out what they are about to do',
  'next that matters, the way a thoughtful assistant would: e.g. "leaves work at 3:00 to pick up their daughter at',
  'school", even if it is not on the calendar but follows from their routine. Ignore long background blocks such as a',
  'work shift; never repeat the calendar back. Reply with JSON only:',
  '{"trip":{"to":"<saved place name or full address>","label":"<=14 chars, e.g. School>","leave":"HH:MM 24h local","why":"<=40 chars"}|null,',
  '"insight":{"title":"<=24 chars","body":"<=100 chars","icon":"spark|calendar|car|home|briefcase|clock|alert|walk|sun|rain"}|null}.',
  'Only propose a trip that will start within the next 3 hours. Use null when unsure; never invent places.'
].join(' ');

function hhmm(ms) { var d = new Date(ms); return (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes(); }

function prompt(d) {
  var s = store.get();
  var now = d.now, day = new Date(now);
  var lines = [];
  lines.push('Now: ' + day.toDateString() + ' ' + hhmm(now) + '. Context: ' + d.ctx + '.');
  lines.push('Calendar (rest of today and tomorrow): ' + (d.events.length ? d.events.map(function (e) {
    return hhmm(e.start) + '-' + hhmm(e.end) + ' ' + e.title + (e.location ? ' @ ' + e.location : '');
  }).join('; ') : 'nothing') + '.');
  var pl = places.list();
  if (s.home) pl = [{ name: 'Home', address: 'saved' }].concat(pl);
  if (s.work) pl = [{ name: 'Work', address: 'saved' }].concat(pl);
  lines.push('Saved places: ' + (pl.length ? pl.map(function (p) { return p.name; }).join(', ') : 'none') + '.');
  lines.push('Work hours: ' + s.workStart + ':00-' + s.workEnd + ':00.');
  if (s.profile) lines.push('About me: ' + String(s.profile).slice(0, 1200));
  if (d.weather) lines.push('Weather now: ' + d.weather.temp + '° ' + d.weather.text + ', high ' + d.weather.high + '°.');
  return lines.join('\n');
}

function clean(o, now) {
  var out = { trip: null, insight: null };
  if (o && o.trip && o.trip.to && /^\d{1,2}:\d\d$/.test(String(o.trip.leave || ''))) {
    var m = /^(\d{1,2}):(\d\d)$/.exec(o.trip.leave), t = new Date(now);
    t.setHours(+m[1], +m[2], 0, 0);
    if (t.getTime() < now - 30 * 60000) t.setDate(t.getDate() + 1);
    if (t.getTime() - now <= 3 * 3600000)
      out.trip = { to: String(o.trip.to).slice(0, 120), label: String(o.trip.label || o.trip.to).slice(0, 14),
                   leave: t.getTime(), why: String(o.trip.why || '').slice(0, 40) };
  }
  if (o && o.insight && o.insight.title && o.insight.body)
    out.insight = { title: String(o.insight.title).slice(0, 31), body: String(o.insight.body).slice(0, 127), icon: String(o.insight.icon || 'spark') };
  return out;
}

// d: { now, ctx, events, weather }. Cached for 30 minutes or until the calendar changes.
function plan(d) {
  var key = new Date(d.now).toDateString() + '|' + d.events.map(function (e) { return e.id + e.start; }).join(',') + '|' +
            (store.get().profile || '').length + '|' + (store.get().places || '').length;
  var hit = store.getJson(CACHE, null);
  if (hit && hit.key === key && d.now - hit.at < 30 * 60000) return Promise.resolve(hit.plan);
  return agent.ask(SYSTEM, prompt(d), { maxTokens: 400 }).then(function (o) {
    var p = clean(o, d.now);
    store.setJson(CACHE, { key: key, at: d.now, plan: p });
    return p;
  });
}

module.exports = { plan: plan, clean: clean, prompt: prompt, SYSTEM: SYSTEM };
