// The desk planner: what is actually useful in the next few hours, given your calendar, the
// places you saved, and what you told it about yourself. It asks your own AI key (Gemini, Claude or
// ChatGPT) for a plan, then this file (not the model) fetches the real route, traffic and weather.
//
// An API key (Gemini, Claude or OpenAI) does NOT carry what that app knows about you. With the optional
// account link on (mygemini.js), the planner can ask your own Gemini account once per plan, as
// Billy's ask_my_gemini does; otherwise it knows only your calendar, "About me" and places.
var agent = require('./agent');
var store = require('./store');
var notes = require('./notes');
var places = require('./places');
var mygemini = require('./mygemini');

var CACHE = 'ai.plan';

var SYSTEM = [
  'You plan a smartwatch face for the next few hours of its wearer\'s day. You are given the time, their calendar,',
  'what they told you about their routine, their saved places and the weather. Work out what they are about to do',
  'next that matters, the way a thoughtful assistant would: e.g. "leaves work at 3:00 to pick up their daughter at',
  'school", even if it is not on the calendar but follows from their routine. Ignore long background blocks such as a',
  'work shift; never repeat the calendar back. Reply with JSON only:',
  '{"trip":{"to":"<saved place name or full address>","label":"<=14 chars, e.g. School>","leave":"HH:MM 24h local","why":"<=40 chars",',
  '"event":"<the calendar event title this trip is for, exactly as given, or empty>"}|null,',
  '"insight":{"title":"<=24 chars","body":"<=100 chars","icon":"spark|calendar|car|home|briefcase|clock|alert|walk|sun|rain"}|null}.',
  'Only propose a trip that will start within the next 3 hours. Use null when unsure; never invent places.'
].join(' ');

var TOOL_HINT = [
  'You can call ask_my_gemini to ask the user\'s own Gemini app account. It knows what your other inputs don\'t: their',
  'Gemini saved info and past chats, Gmail, Keep, Drive, and their Home and Work places saved in Google Maps. When the',
  'calendar and About me don\'t already make the next few hours clear, call it once with one question, e.g. "What do I',
  'have to do or be at for the rest of today and this evening, with times and addresses?". Use what it says as facts.',
  'If it returns an error, plan from what you have.'
].join(' ');

var DECLARATION = {
  name: 'ask_my_gemini',
  description: 'Ask the user\'s own Gemini account (signed in as them): saved info, past chats, Gmail, Keep, Drive, saved Google Maps places. Slow; at most once per plan. Not for general knowledge.',
  parameters: { type: 'OBJECT', properties: { question: { type: 'STRING', description: 'The question, written as the user would type it into the Gemini app.' } }, required: ['question'] }
};

// The question as Billy sends it: name Maps' saved places when it is about getting somewhere.
function toolQuestion(q) {
  q = String(q || '').trim();
  if (/\b(home|work|commute|school|pick ?up|drop ?off|drive|leave)\b/i.test(q) && !/saved in Google Maps/i.test(q))
    q += ' Use my Home and Work places saved in Google Maps.';
  return q;
}

function textOf(content) {
  return (content.parts || []).map(function (p) { return p.text || ''; }).join('');
}

// The API model plans; it may call ask_my_gemini once. Resolves {json, gemini: {asked, answer, error}}.
function run(d) {
  var linked = mygemini.enabled();
  var system = SYSTEM + (linked ? ' ' + TOOL_HINT : '');
  var contents = [{ role: 'user', parts: [{ text: prompt(d) }] }];
  var info = { asked: null, answer: null, error: null };
  function step(n) {
    return agent.turn(system, contents, linked && n === 0 ? [DECLARATION] : [], { maxTokens: 500 }).then(function (c) {
      var calls = (c.parts || []).filter(function (p) { return p.functionCall; });
      if (!calls.length || n > 0) return { json: agent.extractJson(textOf(c)), gemini: info };
      contents.push(c);
      var fc = calls[0].functionCall, q = toolQuestion(fc.args && fc.args.question);
      info.asked = q;
      return mygemini.ask(q).then(function (r) {
        info.answer = r.text;
        return { status: 'ok', gemini_answer: r.text.slice(0, 4000),
                 how_to_use: 'Written for the Gemini app; use its facts, ignore anything about what it can display.' };
      }, function (e) {
        info.error = e.message;
        return { status: 'error', summary: 'The user\'s Gemini account did not answer: ' + e.message };
      }).then(function (resp) {
        var parts = calls.map(function (x, i) {
          return { functionResponse: { id: x.functionCall.id, name: x.functionCall.name,
                   response: i === 0 ? resp : { status: 'error', summary: 'Only one question per plan.' } } };
        });
        contents.push({ role: 'user', parts: parts });
        return step(n + 1);
      });
    });
  }
  return step(0);
}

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
  if (s.profile) lines.push('About me: ' + String(s.profile).slice(0, store.PROFILE_MAX));
  if (notes.all().length) lines.push(notes.prompt().trim());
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
                   leave: t.getTime(), why: String(o.trip.why || '').slice(0, 40), event: String(o.trip.event || '').slice(0, 120) };
  }
  if (o && o.insight && o.insight.title && o.insight.body)
    out.insight = { title: String(o.insight.title).slice(0, 31), body: String(o.insight.body).slice(0, 127), icon: String(o.insight.icon || 'spark') };
  return out;
}

// d: { now, ctx, events, weather }. Cached for 30 minutes or until the calendar changes.
function plan(d) {
  var key = (mygemini.enabled() ? 'g|' : '') + new Date(d.now).toDateString() + '|' + d.events.map(function (e) { return e.id + e.start; }).join(',') + '|' +
            (store.get().profile || '').length + '|' + notes.all().length + '|' + (store.get().places || '').length;
  var hit = store.getJson(CACHE, null);
  if (hit && hit.key === key && d.now - hit.at < (hit.retry ? 5 : 30) * 60000) return Promise.resolve(hit.plan);
  return run(d).then(function (r) {
    var p = clean(r.json, d.now);
    p.gemini = r.gemini;
    // A Gemini link that needs you shows on the watch (index.js gemTrouble). A one-off failure, such
    // as a dropped connection, isn't a card: settings shows it, and it tries again in 5 minutes.
    var st = r.gemini.error && mygemini.status();
    var needsYou = st && (st.state === 'needs_attention' || st.state === 'not_signed_in');
    if (needsYou) p.insight = { title: 'My Gemini didn\'t answer', body: r.gemini.error.slice(0, 127), icon: 'alert' };
    store.setJson(CACHE, { key: key, at: d.now, plan: p, retry: !!r.gemini.error });
    return p;
  });
}

module.exports = { plan: plan, clean: clean, prompt: prompt, run: run, toolQuestion: toolQuestion, SYSTEM: SYSTEM };
