// The agent's check-in: every so often (your setting, 30 minutes by default; sooner when you start
// doing something else or ask for new cards) the agent looks at your day and at what the face's own
// code would show, and sets the rules the code follows until the next check-in:
//   - how much more or less useful each of the face's own cards is right now ("boost"), and
//   - cards of its own: plain text it writes for whatever it judges worth a glance, under a topic it
//     names itself ("maps-review", "recipe", "team-score"), each with when and where it fits, and
//     optionally a place, which the face looks up in Google Maps for its rating, a photo and the
//     distance (places.js, photo.js). Nothing about a card type is programmed: a Google Maps review
//     card is just a card the agent decided to build that way.
// Between check-ins the code does the rest every minute: which of those cards fit now, scored, packed.
//
// Who thinks: your own Gemini account when it's linked (it knows you: saved info, past chats, Gmail,
// Maps), else the AI you chose under "Which AI runs the face", which is also told what your Gemini
// account says about your day when it's linked (digest()). With neither, the rules alone run the face.
var agent = require('./agent');
var notes = require('./notes');
var mygemini = require('./mygemini');
var store = require('./store');
var text = require('./text');
var ratings = require('./ratings');

var CACHE = 'ai.feed';
var ICONS = ['spark', 'fork', 'calendar', 'pin', 'alert', 'sun', 'rain', 'car', 'home', 'briefcase', 'walk', 'run', 'clock', 'mountain', 'moon',
             'flight', 'gift', 'money', 'tide'];
var CHECKIN_MIN = 30;      // a new check-in this often unless you choose otherwise
var RETRY_MIN = 15;        // after a failure
var MOVED_MIN = 10;        // a different context or place: a check-in once the last is this old
var DIGEST_MIN = 180;      // what your Gemini account says about your day, refreshed this often
var CONTEXTS = ['idle', 'home', 'desk', 'walk', 'run', 'drive', 'ski', 'venue'];

// The shape of a check-in. "topic" is the agent's own name for what a card is about, so the face
// never shows two of a topic and your scores and dismissals follow it.
var JSON_SHAPE = '{"why":"one sentence: what matters to me until your next check-in",' +
  '"boost":{"<key of one of the face\'s cards>":-5..5},' +
  '"cards":[{"topic":"short-name","label":"how the topic reads in my settings","title":"<=24 characters","body":"<=140 characters",' +
  '"icon":"' + ICONS.join('|') + '","useful":1-10,"from":"HH:MM or null","until":"HH:MM or null",' +
  '"where":["' + CONTEXTS.join('","') + '"] or ["any"],"place":"a real place\'s name and town, or null",' +
  '"show":["photo","stars","distance"],"items":[["label","value"]]}],' +
  '"remember":["a lasting fact about me you learnt, rarely"]}';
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
].join(' ') + ' ' + text.NO_SEND_OFF + ' ' + SCORING;

// How a check-in works, for both askers.
var RULES = [
  'You run this watch face: the face\'s own code shows the cards listed below with its own usefulness score,',
  'and you decide what is worth my glance until your next check-in. Two things to do.',
  '1. "boost": raise or lower any of the face\'s cards by its key, -5 to 5, when you know better than its rules',
  '(I never look at the weather at work; the tide matters to me this weekend). Leave out the ones that are fine.',
  'Urgent cards (score 9 or more) can be raised but not lowered.',
  '2. "cards": build your own cards, 0 to 6. Each is plain text you write about anything: name its "topic" yourself',
  '(reuse a topic name when it is the same kind of card) with a "label" for my settings. A card can name a "place":',
  'the face looks it up in Google Maps and, as you ask in "show", adds its photo, its star rating and how far it is,',
  'so a card about a restaurant can be its best review with the photo and stars. "items" are short label/value rows.',
  '"from"/"until" say when a card is worth showing (it can last beyond your next check-in: dinner ideas until 20:00),',
  '"where" which of my activities it suits. Cards for while I drive, run or ski show only when "useful" is 8 or more.',
  'Topics I score low or keep dismissing or hiding: build fewer of them; never build a topic I scored -10.',
  'Do not repeat the face\'s own cards (weather, calendar, alerts are already there).'
].join(' ');

var SYSTEM = [
  'You are the agent that runs a smartwatch face: the cards its wearer would genuinely want to glance at, the',
  'things they did not know they needed. ' + RULES + ' For your own cards: ' + GUIDE + ' Use web search for anything current.',
  'Reply with JSON only: ' + JSON_SHAPE + '. Times are 24h local.'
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
  if (d.every) lines.push('Your next check-in is in about ' + d.every + ' minutes.');
  if (d.candidates && d.candidates.length) {
    lines.push('The face\'s own cards right now (key: what it says, its score): ' + d.candidates.slice(0, 14).map(function (c) {
      return c.key + ': ' + String(c.title || '') + (c.body ? ' - ' + String(c.body).slice(0, 60) : '') + ' (' + Math.round(c.prio * 10) / 10 + ')';
    }).join('; ') + '.');
  } else if (d.candidates) lines.push('The face has no cards of its own to show right now.');
  if (d.topics && d.topics.length) {
    lines.push('Your topics so far, and what I did with them: ' + d.topics.slice(0, 16).map(function (t) {
      return t.key.slice(5) + ' (' + t.label + ': shown ' + t.shown + ', dismissed ' + t.dismissed + ', hidden ' + t.hidden +
             (t.score ? ', my score ' + t.score : '') + ')';
    }).join('; ') + '.');
  }
  var taste = ratings.ideaTaste(d.ratings);
  if (taste.likes.length) lines.push('Card types I especially want: ' + taste.likes.join(', ') + '.');
  if (taste.fewer.length) lines.push('Card types I rarely want: ' + taste.fewer.join(', ') + '.');
  if (taste.never.length) lines.push('Never suggest these card types: ' + taste.never.join(', ') + '.');
  return lines.join(' ');
}

// What we ask your own Gemini account: written as you would type it into the Gemini app.
function personalQuestion(d) {
  return 'I\'m glancing at my smartwatch. ' + situation(d) + ' Using everything you know about me (saved info, our past ' +
    'chats, my email and notes, the places I go), decide what my watch should show me. ' + RULES + ' For your own cards: ' +
    GUIDE + ' Reply with only this JSON and nothing else: ' + JSON_SHAPE;
}

// What your Gemini account knows about your day, for a check-in by an API key (which knows only
// what the face tells it). Asked every few hours when your account is linked.
var DIGEST = 'ai.digest';
var DIGEST_Q = 'My watch face\'s assistant needs to know what matters to me today. In 8 short lines or fewer, using everything ' +
  'you know about me (saved info, our past chats, Gmail, Calendar, Keep, the places I go in Google Maps): what is going on for me ' +
  'today and the next day, plans and errands, deliveries, people, what I have been into lately, places I go and when. Facts only, ' +
  'no advice, no greetings.';
var digesting = null;
function digest(now) {
  var hit = store.getJson(DIGEST, null);
  if (!mygemini.enabled()) return Promise.resolve(null);
  if (hit && now - hit.at < DIGEST_MIN * 60000) return Promise.resolve(hit.text);
  if (digesting) return digesting;
  digesting = mygemini.ask(DIGEST_Q).then(function (r) {
    var t = String(r.text || '').trim().slice(0, 1500);
    store.setJson(DIGEST, { at: now, text: t });
    return t;
  }, function () { return hit ? hit.text : null; }).then(function (t) { digesting = null; return t; });
  return digesting;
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

function clock(v, now) {
  var m = /^(\d{1,2}):(\d\d)$/.exec(String(v || '').trim());
  if (!m) return null;
  var t = new Date(now); t.setHours(+m[1], +m[2], 0, 0);
  return t.getTime();
}

function clean(obj, now) {
  var list = obj && Array.isArray(obj.cards) ? obj.cards : [];
  return list.filter(function (c) { return c && c.title && c.body && !otherDay(c, now) && !text.sendsOff(c.title, c.body); }).slice(0, 6).map(function (c) {
    var until = clock(c.until, now), from = clock(c.from, now);
    if (until != null && until < now - 3600000) until += 86400000;   // "until 01:00" late in the evening
    if (from != null && until != null && from > until) from -= 86400000;
    var icon = String(c.icon || '').toLowerCase();
    var type = ratings.slug(c.topic || c.type || 'other');
    var useful = Math.round(Number(c.useful));
    if (!(useful >= 1)) useful = 4;
    if (useful > 10) useful = 10;
    if (type === 'news' && useful > 3) useful = 3;
    if (generic(c.title + ' ' + c.body)) useful = Math.min(useful, 1);
    var where = (Array.isArray(c.where) ? c.where : c.where ? [c.where] : ['any']).map(function (w) { return String(w).toLowerCase(); })
      .filter(function (w) { return w === 'any' || CONTEXTS.indexOf(w) >= 0; });
    var show = (Array.isArray(c.show) ? c.show : []).map(function (x) { return String(x).toLowerCase(); })
      .filter(function (x) { return x === 'photo' || x === 'stars' || x === 'distance'; });
    var items = (Array.isArray(c.items) ? c.items : []).filter(Array.isArray).slice(0, 4).map(function (r) {
      return [String(r[0] || '').replace(/[\t\n]/g, ' ').slice(0, 24), String(r[1] == null ? '' : r[1]).replace(/[\t\n]/g, ' ').slice(0, 24)];
    }).filter(function (r) { return r[0] || r[1]; });
    var out = {
      title: String(c.title).replace(/\s+/g, ' ').trim().slice(0, 31),
      body: text.noAddress(String(c.body).replace(/\s+/g, ' ').replace(/\*\*/g, '').trim()).slice(0, 255),
      icon: ICONS.indexOf(icon) >= 0 ? icon : 'spark',
      type: type,
      label: String(c.label || '').replace(/\s+/g, ' ').trim().slice(0, 40),
      useful: useful,
      from: from,
      until: until,
      where: where.length ? where : ['any']
    };
    if (c.place && typeof c.place === 'string' && c.place.length > 2) { out.place = c.place.slice(0, 80); out.show = show; }
    if (items.length) out.items = items;
    return out;
  });
}

// Who thinks at a check-in. Your choice under "Which AI runs the face"; Automatic: your Gemini
// account when it's linked (and working, or there's no key), else your key. While the link needs
// fresh cookies, the key keeps the cards coming; the "Gemini link needs you" card still says so.
function source() {
  var s = store.get(), key = agent.ready(), gem = mygemini.enabled();
  var working = gem && mygemini.status().state === 'working';
  if (s.agentProvider === 'mygemini') return gem && (working || !key) ? 'my-gemini' : key ? 'api' : null;
  if (s.agentProvider && s.agentProvider !== 'auto' && key) return 'api';
  if (gem && (working || !key)) return 'my-gemini';
  if (key) return 'api';
  return null;
}

function every() { var m = Number(store.get().checkinMin); return m >= 5 ? m : CHECKIN_MIN; }

var inflight = null;
// Is a check-in due? d: { now, ctx, place, force }
function due(d, hit) {
  if (d.force || !hit || !hit.at) return true;
  var age = d.now - hit.at;
  if (age < 5 * 60000) return false;
  if (age >= (hit.error ? RETRY_MIN : every()) * 60000) return true;
  return age >= MOVED_MIN * 60000 && ((hit.place || '') !== (d.place || '') || (d.ctx && hit.ctx && hit.ctx !== d.ctx));
}

// The check-in under way, for settings and the watchdog: when it started and what it's doing.
var running = null;
var STUCK_MS = 3 * 60000;   // nothing waits on a check-in longer than this: it's dropped and tried again
var last = { at: 0, ok: null, error: '' };   // the last attempt, whatever came of it

function step(what) { if (running) running.step = what; }

// Resolves the current check-in {at, source, ctx, place, cards, boost, why, error}; checks in when due.
// d: { now, ctx, pos, place, weather, events, ratings, candidates, topics, force }
// Never stays stuck: an attempt that hasn't settled in STUCK_MS is abandoned, and whatever goes
// wrong (the request, the answer, saving it) is recorded as the check-in's problem.
function get(d) {
  var src = source(), hit = store.getJson(CACHE, null);
  if (!src || store.get().feed === false) {
    if (d && d.force) note(!src ? 'No AI to ask: add a key or sign in to your Gemini account.' : 'Check-ins are turned off.');
    return Promise.resolve(null);
  }
  if (hit && hit.source === src && !due(d, hit)) return Promise.resolve(hit);
  if (inflight && running && Date.now() - running.since < STUCK_MS) return inflight;
  if (inflight) { last = { at: Date.now(), ok: false, error: 'The last check-in never finished (' + (running && running.step || 'no answer') + '); starting again.' }; }
  var attempt = {};
  running = { since: Date.now(), step: src === 'my-gemini' ? 'asking your Gemini account' : 'asking ' + (agent.name() || 'your AI'), source: src, id: attempt };
  var p = new Promise(function (resolve) {
    var settled = false, watchdog = null;
    function finish(obj, err) {
      if (settled) return;
      settled = true;
      clearTimeout(watchdog);
      var set;
      try {
        var cards = obj ? clean(obj, d.now) : [];
        cards.forEach(function (c) { ratings.topic(c.type, c.label); });
        (obj && Array.isArray(obj.remember) ? obj.remember : []).slice(0, 2).forEach(function (n) { if (typeof n === 'string') notes.add(n); });
        var problem = err ? String(err && err.message || err).slice(0, 200) : obj ? null : 'An answer I could not read (no cards in it).';
        set = { at: d.now, source: src, ctx: d.ctx || '', place: d.place || '', cards: cards.length ? cards : (hit && hit.cards) || [],
                boost: obj ? cleanBoost(obj.boost, d.candidates) : (hit && hit.boost) || {}, why: obj && obj.why ? String(obj.why).slice(0, 200) : (hit && hit.why) || '',
                error: problem, fresh: cards.length };
      } catch (e) {
        set = { at: d.now, source: src, ctx: d.ctx || '', place: d.place || '', cards: (hit && hit.cards) || [], boost: (hit && hit.boost) || {},
                why: (hit && hit.why) || '', error: 'Its answer broke the face: ' + String(e && e.message || e).slice(0, 160), fresh: 0 };
      }
      store.setJson(CACHE, set);
      last = { at: Date.now(), ok: !set.error, error: set.error || '', cards: set.fresh };
      if (running && running.id === attempt) running = null;
      if (inflight === p) inflight = null;
      resolve(set);
    }
    watchdog = setTimeout(function () { finish(null, new Error('No answer after ' + Math.round(STUCK_MS / 60000) + ' minutes (' + (running && running.step || '') + ').')); }, STUCK_MS);
    var q;
    try {
      var recent = (hit && hit.cards || []).map(function (c) { return c.title; });
      q = Object.assign({ every: every() }, d, { recent: recent });
    } catch (e) { finish(null, e); return; }
    var ask;
    try {
      ask = src === 'my-gemini'
        ? mygemini.ask(personalQuestion(q)).then(function (r) { step('reading its answer'); return agent.extractJson(r.text); })
        : digest(d.now).then(function (dg) {
            step('asking ' + (agent.name() || 'your AI'));
            var s = store.get();
            return agent.ask(SYSTEM, situation(q) + (s.profile ? ' About me: ' + String(s.profile).slice(0, store.PROFILE_MAX) : '') + notes.prompt() +
                             (dg ? ' What my Gemini account knows about my day: ' + dg : ''), { search: true, maxTokens: 2000 });
          });
    } catch (e) { finish(null, e); return; }
    ask.then(function (obj) { finish(obj, null); }, function (e) { finish(null, e); });
  });
  inflight = p;
  return p;
}

// Where the check-in stands right now, for settings: under way (and doing what, for how long), or
// how the last attempt went.
// A check-in that could not start, so settings can say why instead of nothing.
function note(error) { last = { at: Date.now(), ok: false, error: String(error || 'Did not start.') }; }

function progress() {
  return { running: running ? { since: running.since, step: running.step, source: running.source } : null, last: last };
}

// Only the face's own keys, -5..5.
function cleanBoost(b, candidates) {
  var out = {};
  if (!b || typeof b !== 'object') return out;
  Object.keys(b).forEach(function (k) {
    var v = Math.round(Number(b[k]));
    if (!v || !isFinite(v) || /^idea\./.test(k) || !ratings.labelOf(k)) return;
    out[k] = Math.max(-5, Math.min(5, v));
  });
  return out;
}

// The agent's boosts while its check-in is current (three intervals at most).
function boost(set, now) {
  return set && set.boost && now - set.at < 3 * every() * 60000 ? set.boost : {};
}

function fits(c, now, ctx) {
  if (c.until && c.until <= now) return false;
  if (c.from && c.from > now) return false;
  return !ctx || !c.where || c.where.indexOf('any') >= 0 || c.where.indexOf(ctx) >= 0;
}

// The cards to show now: the most useful still-live ones that suit what you're doing, never two of
// a topic. Cards about as useful as the best take turns, a different one every 10 minutes. Your
// scores for each topic (ratings.js) shift their usefulness; pinned topics come first, blocked ones never.
function pick(set, now, n, R, ctx) {
  if (!set || !set.cards) return [];
  var live = set.cards.filter(function (c) { return fits(c, now, ctx) && !ratings.blocked(R, 'idea.' + (c.type || 'other')); });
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
  var hit = store.getJson(CACHE, null), dg = store.getJson(DIGEST, null);
  var pr = progress();
  return { source: source(), at: hit ? hit.at : null, cards: hit ? hit.cards.length : 0, error: hit ? hit.error : null,
           why: hit ? hit.why : '', boost: hit ? hit.boost || {} : {}, every: every(), digestAt: dg ? dg.at : null,
           running: pr.running, last: pr.last, gemini: mygemini.enabled() ? mygemini.status() : null };
}

// Drops the current check-in so the next get() checks in. keepShown: still tell the agent what was
// shown, so "Fetch new cards?" gets different picks.
function forget(keepShown) {
  var hit = store.getJson(CACHE, null);
  store.setJson(CACHE, keepShown && hit ? { at: 0, source: hit.source, place: hit.place, cards: hit.cards, boost: hit.boost, error: null } : null);
}

// Every still-live card in the check-in that isn't blocked (pinned topics can come from here).
function live(set, now, R) {
  return (set && set.cards || []).filter(function (c) { return fits(c, now) && !ratings.blocked(R, 'idea.' + (c.type || 'other')); });
}

module.exports = { get: get, pick: pick, live: live, generic: generic, clean: clean, situation: situation, personalQuestion: personalQuestion,
                   status: status, progress: progress, note: note, _stuckMs: function (ms) { STUCK_MS = ms; }, forget: forget, boost: boost, due: due, source: source, digest: digest, SYSTEM: SYSTEM, CONTEXTS: CONTEXTS };
