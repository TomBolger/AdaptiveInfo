// The composer: your AI scores and writes the cards; the watch's rules lay them out. Pure; runs in
// Node tests.
//
// The face's own sources make candidate cards (compose.build: calendar, trip, weather, signals,
// your assistant's knowledge items, ideas from check-ins). The composer sees them all, with the
// situation, what it knows about you and your feedback, and answers with a score for each (how
// much it matters right now, 0-10), better words for the ones it may reword, in every length the
// watch can show (a value and its label for one cell, a line for one row, a body for two or three),
// and a few cards of its own. It doesn't place or size anything: the packer (pack.js) does, by
// rules, from the scores and your shape preferences, so a dismissed card's replacement is ready at
// once, with no new question to the AI.
//
// The plan names cards by what they're about, not by their numbers, so it stays good while their
// live values (countdowns, traffic, temperature) change every minute: each render applies the
// scores to fresh candidates. A plan is made again when the set of things to show changes, when
// you ask for new cards, or when it gets old. Without an AI key, the rules' own scores stand.
var P = require('./protocol');
var cats = require('./categories');
var text = require('./text');
var packer = require('./pack');
var SIZE = P.SIZE, KIND = P.KIND;

var SIZES = { T: SIZE.T, Q: SIZE.Q, S: SIZE.S, M: SIZE.M, L: SIZE.L, V3: SIZE.V3, V4: SIZE.V4, FULL: SIZE.FULL };
var SIZE_NAME = {};
Object.keys(SIZES).forEach(function (k) { SIZE_NAME[SIZES[k]] = k; });
// The composer's sizes, columns x rows, and the old names.
var GRID = { '1x1': SIZE.T, '1x2': SIZE.Q, '2x1': SIZE.S, '1x3': SIZE.V3, '2x2': SIZE.M, '1x4': SIZE.V4, '2x3': SIZE.L, '2x4': SIZE.FULL };
var GRID_NAME = {};
Object.keys(GRID).forEach(function (k) { GRID_NAME[GRID[k]] = k; });
function sizeOf(v) {
  var t = String(v == null ? '' : v).toLowerCase().replace(/\s+/g, '').replace('×', 'x');
  if (GRID[t] != null) return GRID[t];
  var u = t.toUpperCase();
  return SIZES[u] != null ? SIZES[u] : null;
}
var COLORS = ['blue', 'cerulean', 'picton', 'green', 'jaeger', 'purple', 'indigo', 'orange', 'red', 'folly', 'yellow', 'teal'];
var ICONS = ['spark', 'calendar', 'sun', 'cloud', 'rain', 'snow', 'run', 'walk', 'car', 'mountain', 'fork', 'briefcase', 'home',
             'pin', 'alert', 'lift', 'clock', 'wind', 'gift', 'money', 'flight', 'tide', 'moon'];
var relevance = require('./relevance');
var ID_OWN = 80;   // the composer's own cards: 80..83
var MAX_CARDS = 40, MAX_OWN = 3;

// The instructions, with the room each form has on this watch (measured: pack.budgets).
function system(platform) {
  var b = packer.budgets(platform);
  return [
  'You score and write the cards of a ' + (platform === 'emery' ? 'small rectangular' : 'small round') + ' smartwatch face for its wearer, right now.',
  'You get the situation, what is known about them, their feedback, and candidate cards the watch can show (each with a ref).',
  'Score EVERY candidate: how much it matters to them at this moment, 0 to 10. The watch shows the highest scores, as many',
  'as fit, and lays them out itself; when one is dismissed the next one takes its place at once, so a long, well-ordered list',
  'is what you are making. Scores: 9-10 needs attention now (leave soon, starts within the hour, an alert); 7-8 useful in',
  'the next hours; 4-6 good to know today; 1-3 background, only when little else is left; 0 not now (over, said by another',
  'card, or already read with nothing new). Use the whole range: equal scores say nothing about which goes first.',
  'Their likes and dislikes are kinds of card they prefer: score those kinds up or down. They are never facts about today.',
  'Ask of each card: is it still true, does it matter where they are and with what they are doing now, and does it tell them',
  'something they would not know anyway? A fact says when it was checked, or how old its source is, when that was a while ago:',
  'facts that change (where something is, whether it is open, when to leave, what is on hold) are doubtful once they are old, and',
  'anything a newer fact contradicts is wrong. Score doubtful ones low, and 0 for what has been overtaken, for what their being',
  'where they are makes pointless (the way to a place they are at, a place they pass every day), and for a card that only names',
  'a thing or a place without saying what about it.',
  'You may reword a card marked "words: yours", and add up to ' + MAX_OWN + ' cards of your own, but only to say something the',
  'facts given (the candidates, the situation, what is known about them) already contain: every time, number and amount on',
  'a card of your own must appear in those facts.',
  'The watch already shows the time, the date and the weather now in its own corner: never a card that only says what time it',
  'is, where they are or what they are doing ("Evening at home", "It is 6:23pm").',
  'Situations are personal: work out what is going on from the facts (a ski day, a school run, a flight), not from a fixed list.',
  'The watch gives each card the room it has: one cell, one row, or two or three rows. Write each card you word in every form',
  'that suits it, each complete on its own, so it reads in any room:',
  '"title": what the card is, at most ' + b.head + ' characters (a card without one reads as blank).',
  '"line": the point of the card in at most ' + b.line + ' characters, shown under the title in one row',
  '(e.g. title "Dentist with Zoe", line "7:50am · bring the form"). Write a line for every card you word.',
  '"value" and "label": when the card is about one number, time, countdown, temperature or count: value at most',
  b.value + ' characters ("4°", "8:40", "45m", "12k"), label at most ' + b.label + ' characters ("Bedtime", "Dentist", "Steps");',
  'shown big in one cell, so the label must say on its own what the value is ("Bedtime", not "Target").',
  '"body": everything worth knowing, shown with two rows (about ' + b.M + ' characters) or three (about ' + b.L + ');',
  'put the most important part first, and separate parts with " · " so the watch can leave the last ones off.',
  'A card of words gets two or three rows, so give it a body that fills two with facts worth reading: what, when, why it matters',
  'now. One with only a few words to say is seldom worth its place next to one that says something. Only a value (a time, a',
  'countdown, a temperature) is good short.',
  'When: anything not today must say its day ("tomorrow 9am", "Tue 2pm"), never a bare time or "in 14h". Events more than a',
  'few hours away are background unless they need something done before then. A block that fills the day ("Work" 9 to 5)',
  'is where they are, not news: score it low.',
  'Each candidate names its category (' + cats.CATS.map(function (c) { return c.id; }).join(', ') + '): the watch shows one card',
  'per category, the highest scored, so the screen shows different parts of their life. Never two cards about the same',
  'thing: score the weaker one 0 (an event and a note about it are one card).',
  'Cards marked "live" keep their own words (they update every minute); you only score them.',
  text.NO_SEND_OFF + ' No emoji, no markdown.',
  'Reply with JSON only: {"situation":"<=24 chars, what is going on, e.g. Ski day at Crystal","color":"<one of ' + COLORS.join('|') + '>",',
  '"cards":[{"ref":"<a candidate ref>","score":8,"title":"<words: yours only>","line":"...","body":"...","value":"...","label":"..."},',
  '{"score":6,"own":{"title":"...","line":"...","body":"...","value":"...","label":"...",',
  '"icon":"<one of ' + ICONS.join('|') + '>","about":"<what it is about, e.g. event:dentist or package:rei>"}}]}.',
  'List every candidate, highest score first. Leave out any form that does not suit the card.'
  ].join(' ');
}
var SYSTEM = system('gabbro');

function trim(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

// A card's stable name: what it's about, not its id (ids shift as lists change) or its words
// (countdowns change every minute).
function ref(c) {
  if (c.key) return c.key;
  var r = c.rate || '';
  if (/^(idea\.|tips|insight|order)/.test(r) || !r) return (r || 'card') + '|' + trim(c.title, 40).toLowerCase();
  return r;
}

// Words the composer may rewrite: ideas, insights, your assistant's items. Everything else is live.
function own(c) { return c.kind === KIND.TEXT && (/^(idea\.|tips|insight|know\.|order)/.test(c.rate || '')); }

// What makes a new plan worth asking for: the things on offer and the situation, not their values.
function signature(ctx, cands) {
  return ctx + '|' + cands.map(ref).sort().join(',');
}

function hhmm(ms) { var d = new Date(ms); return (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes(); }

// On Watch Hub's AI the input comes from privacy.forHub('screen', ...): private candidates as labels
// (c.hubLabel), input.hub set.
// input: { now, situation: {ctx, place, moving, weather}, cands, about: [text], likes: [text], dislikes: [text],
//          likedCards: [text], dislikedCards: [text], previous: [{ref,title,size}], read: [title], dismissed: title|null, fresh: bool }
function prompt(input) {
  var L = [];
  var s = input.situation || {};
  L.push('Now: ' + new Date(input.now).toDateString() + ' ' + hhmm(input.now) + '.');
  L.push('Situation the phone senses: ' + [s.ctx && 'mode ' + s.ctx, s.place && 'at ' + s.place, s.moving && s.moving,
                                           s.weather && 'weather ' + s.weather].filter(Boolean).join(', ') + '.');
  if (input.about && input.about.length) L.push('About the wearer: ' + input.about.join('; ') + '.');
  if (input.twelve != null) L.push('Their watch shows ' + (input.twelve ? '12-hour times: write times like 7:35am or 10pm.' : '24-hour times: write times like 07:35 or 22:00.'));
  // Preferences, not facts: "Snow tomorrow" here means they like such cards when there is snow.
  if (input.likes && input.likes.length) L.push('Kinds of card they rate up (preferences only, NOT facts about now): ' + input.likes.join(', ') + '.');
  if (input.dislikes && input.dislikes.length) L.push('Kinds of card they rate down (preferences only): ' + input.dislikes.join(', ') + '.');
  if (input.likedCards && input.likedCards.length) L.push('Past cards they gave a thumbs up (more like these; preferences only, NOT facts about now): ' + input.likedCards.join('; ') + '.');
  if (input.dislikedCards && input.dislikedCards.length) L.push('Past cards they gave a thumbs down (fewer like these): ' + input.dislikedCards.join('; ') + '.');
  L.push('Candidate cards:');
  if (input.hub && input.cands.some(function (c) { return c.hubLabel; }))
    L.push('Cards marked "private" are shown by their kind and time only: score them, write no words for them, and never name or ' +
           'describe them in a card of your own.');
  input.cands.forEach(function (c) {
    // A private card on hosted AI (privacy.js): its label only, never its words.
    if (c.hubLabel) {
      var h = c.hubLabel;
      L.push('- ref ' + JSON.stringify(c.key) + ': private ' + h.cat + ' card (usefulness ' + Math.round(c.prio * 10) / 10 + '/10, live' +
             (c.tier > 1 ? ', read ' + (c.tier - 1) + 'x already: only if little else is left' : '') + (c.kind === KIND.MAP ? ', a map' : '') +
             (h.when ? ', at ' + h.when : '') + (h.lengths.length ? ', its words come in ' + h.lengths.join(', ') + ' characters' : '') + ')');
      return;
    }
    var words = [c.title, c.body, String(c.items || '').replace(/\t/g, ' ').replace(/\n/g, '; ')].filter(Boolean).join(' / ');
    L.push('- ref ' + JSON.stringify(ref(c)) + ': ' + trim(words, 200) + ' (' + cats.ofCard(c) + ', usefulness ' + Math.round(c.prio * 10) / 10 + '/10, ' +
           (own(c) ? 'words: yours' : 'live') + (c.tier > 1 ? ', read ' + (c.tier - 1) + 'x already: only if little else is left' : '') + (c.kind === KIND.MAP ? ', a map' : '') + drawsOf(c) + age(c, input.now) +
           (c.glance ? ', value "' + c.glance.value + '" ' + c.glance.label : '') + (c.line ? ', line "' + c.line + '"' : '') + ')');
  });
  if (input.previous && input.previous.length)
    L.push('On the screen until now: ' + input.previous.map(function (p) { return p.title; }).join(', ') + '.');
  if (input.read && input.read.length)
    L.push('Already read (they know it; the watch did its job): ' + input.read.map(function (t) { return JSON.stringify(t); }).join(', ') +
           '. Score these low (1-3), and write no card saying the same thing, unless something new has happened about one.');
  if (input.dismissed)
    L.push('They just marked "' + input.dismissed + '" as read: score it 0 unless something new happened about it.');
  if (input.fresh) L.push('They asked for new cards: everything that was on the screen is read. Score up what else matters now.');
  return L.join('\n');
}

function age(c, now) { var a = relevance.ageNote(c, now); return a ? ', ' + a : ''; }

// What a candidate draws besides its words (viz.js), in the prompt's terms.
function drawsOf(c) {
  var v = c.vz || {}, d = [];
  if (c.kind === KIND.HOURLY) d.push('the sky hour by hour (or stacked, standing tall)');
  if (v.timeline) d.push(c.also && c.also.some(function (r) { return r !== 'agenda'; }) ? 'its events and today\'s timed things on a timeline' : 'its events on a timeline');
  else if (v.approach) d.push('a track filling as it nears');
  if (v.ring != null && c.glance) d.push('a ring round its value');
  if (v.wx && c.kind !== KIND.HOURLY) d.push('the sky');
  if (v.progress) d.push('bars toward goals');
  if (v.sun != null) d.push('the sun');
  if (v.moon != null) d.push('the moon in its phase');
  return d.length ? ', draws ' + d.join(', ') : '';
}

// A form the model wrote, kept only if it holds in its room on this watch.
function within(v, n) { v = String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); return v && v.length <= n ? v : ''; }

// The words the model wrote for a card, checked against the room each form has.
function words(x, b) {
  var w = {};
  var title = trim(x.title, 31), line = within(x.line, b.line + 4), body = trim(x.body, 127);
  var value = within(x.value, b.value + 1), label = within(x.label, b.label + 4);
  if (title) w.title = title;
  if (line) w.line = line;
  if (body) w.body = body;
  if (value) { w.value = value; if (label) w.label = label; }
  return w;
}

// The numbers a text states ("7:35", "150", "34"), to check a card of the model's own against
// the facts it was given: one stating a number found nowhere in them was made up.
function numbers(t) { return (String(t || '').match(/\d+(?:[:.,]\d+)?/g) || []).map(function (n) { return n.replace(/^0+(?=\d)/, ''); }); }
function factsOf(cands, extra) {
  var all = {};
  cands.map(function (c) { return [c.title, c.body, c.items, c.line, c.glance && c.glance.value, c.glance && c.glance.label].join(' '); })
    .concat(extra || []).forEach(function (t) {
      numbers(t).forEach(function (n) { all[n] = true; n.split(/[:.,]/).forEach(function (p) { all[p.replace(/^0+(?=\d)/, '')] = true; }); });
    });
  return all;
}
// The time now, as the model was told it and as it might write it.
function nowText(now) {
  if (!now) return [];
  var d = new Date(now), h = d.getHours(), m = (d.getMinutes() < 10 ? '0' : '') + d.getMinutes();
  return [hhmm(now), (h % 12 || 12) + ':' + m, String(d.getDate()), String(d.getFullYear())];
}
function madeUp(w, facts) {
  return numbers([w.title, w.line, w.body, w.value, w.label].join(' ')).some(function (n) { return !facts[n] && !n.split(/[:.,]/).every(function (p) { return facts[p.replace(/^0+(?=\d)/, '')]; }); });
}

// The model's answer, checked against the candidates. Returns null if there's nothing usable.
// extra: other facts it was given (what's known about the wearer, the situation), as text.
function clean(o, cands, now, platform, extra) {
  if (!o || !Array.isArray(o.cards)) return null;
  var b = packer.budgets(platform);
  var refs = {};
  cands.forEach(function (c) { refs[ref(c)] = c; });
  var cards = [], seen = {}, owns = 0, facts = null;
  o.cards.forEach(function (x) {
    if (!x || cards.length >= MAX_CARDS) return;
    var p;
    if (x.own) {
      var w = words(x.own, b);
      if (!w.title || owns >= MAX_OWN || text.sendsOff(w.title, [w.body, w.line].join(' '))) return;
      if (madeUp(w, facts || (facts = factsOf(cands, (extra || []).concat(nowText(now)))))) return;   // a number from nowhere
      owns++;
      w.icon = ICONS.indexOf(String(x.own.icon || '').toLowerCase()) >= 0 ? String(x.own.icon).toLowerCase() : 'spark';
      w.about = trim(x.own.about, 60);
      p = { own: w };
    } else {
      var r = String(x.ref || '');
      if (!refs[r] || seen[r]) return;
      seen[r] = true;
      p = { ref: r };
      var v = words(x, b);
      if (own(refs[r]) && !text.sendsOff(v.title, [v.body, v.line].join(' '))) Object.assign(p, v);
      else if (v.value && !refs[r].glance) { p.value = v.value; if (v.label) p.label = v.label; }   // a live card's value is still its own
    }
    var sc = Number(x.score);
    p.score = isFinite(sc) && x.score !== null && x.score !== '' ? Math.max(0, Math.min(10, sc)) : null;
    cards.push(p);
  });
  if (!cards.length) return null;
  // Highest first, as asked; one it didn't score ranks by where it put it.
  cards.forEach(function (p, i) { if (p.score == null) p.score = Math.max(0, 9 - i * 0.5); });
  return { at: now, situation: trim(o.situation, 24), color: COLORS.indexOf(String(o.color || '')) >= 0 ? o.color : null,
           cards: cards, offered: Object.keys(refs) };
}

// The plan applied to this minute's candidates: its cards in its order, with its words and fresh
// values. A card that has turned urgent since the plan was made (a meeting about to start) joins
// until the next plan; one that's gone is simply skipped.
function apply(plan, cands, card) {
  if (!plan) return cands;
  var byRef = {}, owns = [];
  plan.cards.forEach(function (p, i) {
    // A plan from before scores (kept from an older version): its order is its score.
    var score = p.score != null ? p.score : Math.max(0, 10 - i * 0.6);
    if (p.own) owns.push({ p: p, score: score });
    else if (p.ref && !byRef[p.ref]) byRef[p.ref] = { p: p, score: score };
  });
  var out = cands.map(function (c0) {
    var x = byRef[ref(c0)];
    if (!x) return c0;   // not scored (new since): its own usefulness
    var p = x.p, c = Object.assign({}, c0);
    c.origTitle = c.origTitle || c.title;   // what it is, whatever the plan calls it
    c.origPrio = c.prio;                     // and how much it mattered by the rules
    // Something urgent by the facts (a meeting about to start) stays urgent.
    c.prio = c.prio >= 9 ? Math.max(c.prio, x.score) : x.score;
    c.scored = true;
    if (p.title) c.title = p.title;
    if (p.body) c.body = p.body;
    if (p.line) c.line = p.line;
    // Worded down to nothing: it keeps the words it came with.
    if (!relevance.says(c) && relevance.says(c0)) { c.title = c0.title; c.body = c0.body; c.line = c0.line; }
    if (p.value) c.glance = { value: p.value, label: p.label || (c.glance && c.glance.label) || c.name || c.title };
    return c;
  });
  owns.forEach(function (x, k) {
    var o = x.p.own;
    var c = card({ id: ID_OWN + k, size: SIZE.S, icon: P.ICON[String(o.icon || 'spark').toUpperCase()] || P.ICON.SPARK, color: P.COLOR.purple,
                   title: o.title, body: o.body || o.line || '', prio: x.score });
    c.rate = 'composer';
    if (!plan.hub) c.priv = true;   // written by your own AI from everything it was told; Watch Hub's saw labels only
    c.origTitle = o.title;
    c.origPrio = 5;
    c.scored = true;
    if (o.about) { c.key = 'own:' + o.about; c.name = o.title; }
    if (o.line) c.line = o.line;
    if (o.value) c.glance = { value: o.value, label: o.label || o.title };
    out.push(c);
  });
  return out;
}

// The plan's colour for the rail, if it chose one.
function railColor(plan) { return plan && plan.color ? P.COLOR[plan.color] : null; }

module.exports = { SYSTEM: SYSTEM, system: system, factsOf: factsOf, madeUp: madeUp, prompt: prompt, clean: clean, apply: apply, ref: ref, own: own, signature: signature,
                   railColor: railColor, SIZE_NAME: SIZE_NAME, GRID_NAME: GRID_NAME, sizeOf: sizeOf, ID_OWN: ID_OWN };
