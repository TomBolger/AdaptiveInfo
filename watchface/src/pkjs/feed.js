// The feed: when nothing else needs the screen, a few cards picked for you right now. Ideas
// that fit the moment and the person (what to cook at dinner time, a drink in the evening, a game
// or book in a genre they like, a next step on something they're working on), not a news ticker:
// headlines are the last resort. Today only, mostly the next few hours.
//
// Who picks: your own Gemini account when you've linked it (mygemini.js). It knows you (saved
// info, past chats, Gmail, Keep, Maps places) and searches the web, so it can be personal and
// current. Otherwise your Gemini API key with Google Search, told only what you wrote in "About
// me". Otherwise nothing: no invented cards.
var agent = require('./agent');
var notes = require('./notes');
var mygemini = require('./mygemini');
var store = require('./store');
var text = require('./text');
var ratings = require('./ratings');

var CACHE = 'ai.feed';
var ICONS = ['spark', 'fork', 'calendar', 'pin', 'alert', 'sun', 'rain', 'car', 'home', 'briefcase', 'walk', 'run', 'clock', 'mountain', 'moon',
             'flight', 'gift', 'money', 'tide'];
var REFRESH_MIN = 50;      // a new set this often
var RETRY_MIN = 15;        // after a failure

// What a card is about, so the face never shows two of a kind, and how useful it is right now.
var TYPES = ['recipe', 'drink', 'watch', 'read', 'listen', 'play', 'project', 'outing', 'errand', 'health', 'social',
             'learn', 'deal', 'sport', 'news', 'other'];
var JSON_SHAPE = '{"cards":[{"title":"<=24 characters","body":"<=120 characters","icon":"' + ICONS.join('|') +
                 '","type":"' + TYPES.join('|') + '","useful":1-10,"until":"HH:MM or null"}]}';
var SCORING = '"useful" is how much I would want this on my watch right now, honestly: 8-10 only for something ' +
              'I would act on in the next hour or that is about to stop being possible, 5-7 for a good fit for me ' +
              'and this moment, 1-4 for filler. News is never above 3. Generic advice anyone could get (take a walk, ' +
              'go to lunch, stretch, drink water) is 1 and usually not worth a card at all. Give each card a different "type".';

// The same guidance for both askers. Examples, not a checklist: the model is to think about this
// person and this moment, not fill fixed slots.
var GUIDE = [
  'Think first about who I am (my interests, hobbies, tastes, what I have been working on, planning or asking about',
  'lately) and about this moment (the time of day and what people do then, the weather, where I am). Then suggest',
  'things that fit both: ideas, not a news ticker. For example, at dinner time a recipe I would like to cook tonight;',
  'in the evening a drink or something to watch, play or read in a genre I enjoy; a next step or fresh idea for a',
  'project I am working on; something to do near me in the next few hours; from my email or chats, a package arriving',
  'today, a bill or a return window about to close, a friend\'s birthday, my team playing tonight. Those are only examples: pick whatever',
  'suits me. Only today, mostly the next few hours: never events or plans for other days. A news headline only as a',
  'last resort, if nothing personal fits, and then only on a subject I care about. Name places, never their',
  'street address. Be specific (names, dishes, titles, times) and only say what you know is true. One or two short',
  'sentences per card, no greetings, no emoji, no markdown.'
].join(' ') + ' ' + SCORING;

var SYSTEM = [
  'You pick what a smartwatch face shows its wearer when nothing urgent is going on: 4 different cards they would',
  'genuinely want to glance at right now. ' + GUIDE + ' Use Google Search for anything current.',
  'Reply with JSON only: ' + JSON_SHAPE + '. "until" is when a card stops being useful (24h local), or null.'
].join(' ');

function hhmm(ms) { var d = new Date(ms); return (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes(); }

var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// A hint about the moment, so the model thinks "dinner" at 17:30 and "wind down" at 21:00.
function partOfDay(h) {
  if (h < 5) return 'late night';
  if (h < 9) return 'early morning';
  if (h < 11) return 'morning';
  if (h < 14) return 'lunchtime';
  if (h < 16) return 'afternoon';
  if (h < 19) return 'late afternoon, dinner coming up';
  if (h < 22) return 'evening';
  return 'late evening';
}

// d: { now, ctx, pos {lat, lon}, place ('home'|'work'|''), weather, events, recent [titles shown lately] }
function situation(d) {
  var t = new Date(d.now), lines = [];
  lines.push('It is ' + DAYS[t.getDay()] + ' ' + t.toDateString().slice(4) + ', ' + hhmm(d.now) + ' (' + partOfDay(t.getHours()) + ').');
  var where = d.place === 'home' ? 'at home' : d.place === 'work' ? 'at work' : d.ctx === 'walk' ? 'out walking' : 'out';
  lines.push('I am ' + where + (d.pos ? ' (near ' + d.pos.lat.toFixed(3) + ', ' + d.pos.lon.toFixed(3) + ')' : '') + '.');
  if (d.weather) lines.push('Weather: ' + d.weather.temp + '° ' + d.weather.text + ', high ' + d.weather.high + '°, low ' + d.weather.low + '°.');
  var end = new Date(d.now); end.setHours(23, 59, 59, 999);
  var ev = (d.events || []).filter(function (e) { return e.start <= end.getTime(); }).slice(0, 4)
    .map(function (e) { return hhmm(e.start) + ' ' + e.title; });
  lines.push('Still on my calendar today: ' + (ev.length ? ev.join('; ') : 'nothing') + '.');
  if (d.recent && d.recent.length) lines.push('Already shown lately (pick other things): ' + d.recent.slice(0, 8).join('; ') + '.');
  var taste = ratings.ideaTaste(d.ratings);
  if (taste.likes.length) lines.push('Card types I especially want: ' + taste.likes.join(', ') + '.');
  if (taste.fewer.length) lines.push('Card types I rarely want: ' + taste.fewer.join(', ') + '.');
  if (taste.never.length) lines.push('Never suggest these card types: ' + taste.never.join(', ') + '.');
  return lines.join(' ');
}

// What we ask your own Gemini account: written as you would type it into the Gemini app.
function personalQuestion(d) {
  return 'I\'m glancing at my smartwatch. ' + situation(d) + ' Using everything you know about me (saved info, our past ' +
    'chats, my email and notes, the places I go), pick 4 different things I\'d actually want to see on my watch right now. ' +
    GUIDE + ' Reply with only this JSON and nothing else: ' + JSON_SHAPE;
}

// Cards about another day (Friday's party on a Thursday, "this weekend", "tomorrow") don't belong
// on today's watch, whatever the model says. Past days ("Tuesday's order") and deadlines ("book by
// Friday") are fine: they're about something to do today.
function otherDay(c, now) {
  var today = DAYS[new Date(now).getDay()], title = String(c.title), all = title + ' ' + c.body;
  if (/\b(tomorrow|this weekend|next week|weekend)\b/i.test(all)) return true;
  return DAYS.some(function (day) {
    if (day === today) return false;
    var re = function (src) { return new RegExp(src.replace(/D/g, day), 'i'); };
    return re("\\bD\\b(?!'s)").test(title) ||
           re('\\b(?:on|this|next|coming)\\s+D\\b').test(all) ||
           re('\\bD\\s+(?:night|morning|afternoon|evening|at\\b|@|\\d)').test(all);
  });
}

// Advice anyone could be given at any time ("take a walk", "go get lunch", "drink some water") is
// filler, whatever the model thinks of it.
function generic(t) {
  return /\b(take|go for|go on|grab|time for|get|have|enjoy) (a |an |some |your )?(short |quick |brisk |lunch(time)? )?(walk|stroll|break|breather|lunch|coffee|fresh air|stretch)\b/i.test(t) ||
         /\b(stretch your legs|step outside|get outside|hydrate|drink (some |more )?water|rest your eyes|stand up and)\b/i.test(t);
}

function clean(obj, now) {
  var list = obj && Array.isArray(obj.cards) ? obj.cards : [];
  return list.filter(function (c) { return c && c.title && c.body && !otherDay(c, now); }).slice(0, 6).map(function (c) {
    var until = null, m = /^(\d{1,2}):(\d\d)$/.exec(String(c.until || ''));
    if (m) {
      var t = new Date(now); t.setHours(+m[1], +m[2], 0, 0);
      if (t.getTime() < now - 3600000) t.setDate(t.getDate() + 1);
      until = t.getTime();
    }
    var icon = String(c.icon || '').toLowerCase();
    var type = String(c.type || '').toLowerCase();
    if (TYPES.indexOf(type) < 0) type = 'other';
    var useful = Math.round(Number(c.useful));
    if (!(useful >= 1)) useful = 4;
    if (useful > 10) useful = 10;
    if (type === 'news' && useful > 3) useful = 3;
    if (generic(c.title + ' ' + c.body)) useful = Math.min(useful, 1);
    return {
      title: String(c.title).replace(/\s+/g, ' ').trim().slice(0, 31),
      body: text.noAddress(String(c.body).replace(/\s+/g, ' ').replace(/\*\*/g, '').trim()).slice(0, 255),
      icon: ICONS.indexOf(icon) >= 0 ? icon : 'spark',
      type: type,
      useful: useful,
      until: until
    };
  });
}

// While the account link needs fresh cookies, the API key (if any) keeps the cards coming; the
// "Gemini link needs you" card still says the link is broken, so it isn't a silent fallback.
function source() {
  var key = agent.ready();
  if (mygemini.enabled() && (mygemini.status().state === 'working' || !key)) return 'my-gemini';
  if (key) return 'api';
  return null;
}

var inflight = null;

// Resolves the current set {at, source, cards, error}; asks for a new one when stale.
function get(d) {
  var src = source(), hit = store.getJson(CACHE, null);
  if (!src || store.get().feed === false) return Promise.resolve(null);
  var fresh = hit && hit.source === src && d.now - hit.at < (hit.error ? RETRY_MIN : REFRESH_MIN) * 60000 &&
              (hit.place || '') === (d.place || '');
  if (fresh || (hit && hit.source === src && d.now - hit.at < 10 * 60000)) return Promise.resolve(hit);
  if (inflight) return inflight;
  var recent = (hit && hit.cards || []).map(function (c) { return c.title; });
  var q = Object.assign({}, d, { recent: recent });
  var ask = src === 'my-gemini'
    ? mygemini.ask(personalQuestion(q)).then(function (r) { return agent.extractJson(r.text); })
    : agent.ask(SYSTEM, situation(q) + (store.get().profile ? ' About me: ' + String(store.get().profile).slice(0, store.PROFILE_MAX) : '') + notes.prompt(),
                { search: true, maxTokens: 900 });
  inflight = ask.then(function (obj) {
    var cards = clean(obj, d.now);
    var set = { at: d.now, source: src, place: d.place || '', cards: cards.length ? cards : (hit && hit.cards) || [],
                error: cards.length ? null : 'no cards in the answer' };
    store.setJson(CACHE, set);
    inflight = null;
    return set;
  }, function (e) {
    var set = { at: d.now, source: src, place: d.place || '', cards: (hit && hit.cards) || [], error: e.message };
    store.setJson(CACHE, set);
    inflight = null;
    return set;
  });
  return inflight;
}

// The cards to show now: the most useful still-live ones, never two of a type. Cards about as
// useful as the best take turns, a different one every 10 minutes. Your scores for each type
// (ratings.js) shift their usefulness; pinned types come first, blocked ones never.
function pick(set, now, n, R) {
  if (!set || !set.cards) return [];
  var live = set.cards.filter(function (c) { return (!c.until || c.until > now) && !ratings.blocked(R, 'idea.' + (c.type || 'other')); });
  var score = function (c) {
    var r = ratings.score(R, 'idea.' + (c.type || 'other'));
    return r >= ratings.MAX ? 11 : Math.max(0, Math.min(10, (c.useful || 4) + r));
  };
  var ranked = live.map(function (c, i) { return { c: c, i: i }; })
    .sort(function (a, b) { return score(b.c) - score(a.c) || a.i - b.i; }).map(function (x) { return x.c; });
  if (!ranked.length) return [];
  var top = score(ranked[0]);
  var band = ranked.filter(function (c) { return score(c) >= top - 1; });
  var turn = Math.floor(now / 600000) % band.length;
  var order = band.slice(turn).concat(band.slice(0, turn)).concat(ranked.slice(band.length));
  var out = [], seen = {};
  order.forEach(function (c) {
    var t = c.type || 'other';
    if (out.length >= n || (seen[t] && t !== 'other')) return;
    seen[t] = true;
    out.push(c);
  });
  return out;
}

function status() {
  var hit = store.getJson(CACHE, null);
  return { source: source(), at: hit ? hit.at : null, cards: hit ? hit.cards.length : 0, error: hit ? hit.error : null };
}

// Drops the current set so the next get() asks again. keepShown: still tell the agent what was
// shown, so "New cards?" gets different picks.
function forget(keepShown) {
  var hit = store.getJson(CACHE, null);
  store.setJson(CACHE, keepShown && hit ? { at: 0, source: hit.source, place: hit.place, cards: hit.cards, error: null } : null);
}

// Every still-live card in the set that isn't blocked (pinned types can come from here).
function live(set, now, R) {
  return (set && set.cards || []).filter(function (c) { return (!c.until || c.until > now) && !ratings.blocked(R, 'idea.' + (c.type || 'other')); });
}

module.exports = { get: get, pick: pick, live: live, generic: generic, clean: clean, situation: situation, personalQuestion: personalQuestion,
                   status: status, forget: forget, SYSTEM: SYSTEM };
