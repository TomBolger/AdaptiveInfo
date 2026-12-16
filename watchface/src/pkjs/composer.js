// The composer: your AI decides what the screen shows right now. Pure; runs in Node tests.
//
// The face's own sources make candidate cards (compose.build: calendar, trip, weather, signals,
// your assistant's knowledge items, ideas from check-ins). The composer sees them all, with the
// situation, what it knows about you and your feedback, and answers with a plan: which cards, in
// what order, sometimes in better words, and a card or two of its own. It writes each card in the
// forms it can take (a title, a one-row line, a value with its label, a body), within the room each
// has on this watch, and gives each card its size on the 2x4 grid: how much room it is worth now.
// The packer (pack.js) is only the ruler: it measures the words at that size, places the cards,
// and uses a smaller form the composer wrote when the words don't fit.
//
// The plan names cards by what they're about, not by their numbers, so it stays good while their
// live values (countdowns, traffic, temperature) change every minute: each render applies the
// plan to fresh candidates and the packer (pack.js) lays them out. A plan is made again when the
// set of things to show changes, when you dismiss a card (keeping the spirit of the rest), when
// you ask for new cards, or when it gets old. Without an AI key, the rules' own ranking stands.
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
var ID_OWN = 80;   // the composer's own cards: 80..83
var MAX_CARDS = 5, MAX_OWN = 2;

// The instructions, with the room each form has on this watch (measured: pack.budgets).
function system(platform) {
  var b = packer.budgets(platform);
  return [
  'You compose the screen of a ' + (platform === 'emery' ? 'small rectangular' : 'small round') + ' smartwatch face for its wearer, right now.',
  'You get the situation, what is known about them, their feedback, and candidate cards the watch can show (each with a ref).',
  'Decide what matters most at this moment: pick the cards, order them (most useful first), and write their words. You may',
  'reword a card marked "words: yours", and add up to ' + MAX_OWN + ' cards of your own, but only to say something the facts given',
  '(the candidates, the situation, what is known about them) already contain: every time, number and amount on a card of your',
  'own must appear in those facts. Their likes and dislikes are only kinds of card they prefer, never facts about today.',
  'Keep every candidate with usefulness 8 or more unless another card already says the same thing.',
  'The watch already shows the time, the date and the weather now in its own corner: never a card that only says what time it',
  'is, where they are or what they are doing ("Evening at home", "It is 6:23pm").',
  'Situations are personal: work out what is going on from the facts (a ski day, a school run, a flight), not from a fixed list.',
  'You choose each card\'s size on the screen, a grid two cells wide and four rows tall. "size" is "<columns>x<rows>":',
  '"1x1" one line (its value and label), "1x2" a value shown big with its label, "2x1" a title and a line,',
  '"1x3" or "1x4" a half-width column (a value under its picture, or a few words), "2x2" a title and about ' + b.M + ' characters,',
  '"2x3" a title and about ' + b.L + ', "2x4" the whole screen alone. Fill the screen: the cards\' cells add up to 8, no empty',
  'row or half-row left over. Give room by what matters now: the most important thing gets the most room; a card bigger',
  'than its words need is wasted room, and weather with an alert, or an event with a note about it, is one bigger card,',
  'not two small ones. The watch places the cards and measures your words at your size: when they do not fit, it uses a',
  'shorter form you wrote. So write each card in the forms it can take, each one complete on its own:',
  '"title": what the card is, at most ' + b.head + ' characters (a card without one reads as blank).',
  '"line": the point of the card in at most ' + b.line + ' characters, shown under the title when the card gets one row',
  '(e.g. title "Dentist with Zoe", line "7:50am · bring the form").',
  '"value" and "label": when the card is about one number, time, countdown, temperature or count: value at most',
  b.value + ' characters ("4°", "8:40", "45m", "12k"), label at most ' + b.label + ' characters ("Bedtime", "Dentist", "Steps");',
  'shown big in one cell, so the label must say on its own what the value is ("Bedtime", not "Target").',
  '"body": everything worth knowing, shown when the card gets two rows (about ' + b.M + ' characters) or three (about ' + b.L + ');',
  'put the most important part first, and separate parts with " · " so the watch can leave the last ones off.',
  'Room is the cost of a card: a card taking half the screen must be worth more than the two or three cards that room would',
  'hold, and "2x4" (the whole screen) only when nothing else matters at all.',
  'Pictures say more than words on a watch, so favour the cards that draw one (each candidate says what it draws): the',
  'calendar draws its events on a timeline with a marker at now; an event or a deadline draws a track that fills as it nears,',
  'and its value a ring that fills; the weather draws the sky hour by hour, or big beside its temperature; metrics draw bars',
  'toward their goal; sky cards draw the sun or the moon. A card with a "value" and "label" can be shown big in one cell or',
  'standing tall in a half-width column beside another card, which fits more on the screen: give them to every card about',
  'a number, time or countdown. Keep words few: a short line and a value beat a paragraph. Your own cards draw no picture.',
  'Things at a set time today (golden hour, bedtime, a pickup) are rows on the calendar\'s timeline when it is there: one line',
  'each instead of a card; the watch leaves the least useful rows off when room is short.',
  'When: anything not today must say its day ("tomorrow 9am", "Tue 2pm"), never a bare time or "in 14h". Events more than a',
  'few hours away are background: show them only when nothing nearer matters, and never as the biggest card. A block that',
  'fills the day ("Work" 9 to 5) is where they are, not news: leave it out or keep it small.',
  'One card alone is a calm screen (that card small under a big clock). Give several when several are worth a glance:',
  'the sky, what is next, an idea; never one big card of a few words.',
  'Each candidate names its category (' + cats.CATS.map(function (c) { return c.id; }).join(', ') + '): at most one card per',
  'category on the screen, the best of it (a card of your own counts in the category of what it is about), so the screen',
  'shows different parts of their life and never says one thing twice. The watch drops any second card of a category.',
  'Only the one card that matters most takes two rows or more across the screen ("2x2" or "2x3"); every other card is "2x1",',
  'a half-width column or a cell (the watch makes any other big card one row). Most screens are three or four cards.',
  'A good screen is two to four cards with nothing repeated: never two cards about the same thing or showing the same',
  'value (an event and a note about it are one card: keep the better one). Leave out what does not matter now.',
  'Cards marked "live" keep their own words (they update every minute); you choose only whether and in what order.',
  text.NO_SEND_OFF + ' No emoji, no markdown.',
  'Reply with JSON only: {"situation":"<=24 chars, what is going on, e.g. Ski day at Crystal","color":"<one of ' + COLORS.join('|') + '>",',
  '"calm":false,"cards":[{"ref":"<a candidate ref>","size":"2x2","title":"<words: yours only>","line":"...","body":"...",',
  '"value":"...","label":"..."},{"size":"2x1","own":{"title":"...","line":"...","body":"...","value":"...","label":"...",',
  '"icon":"<one of ' + ICONS.join('|') + '>","about":"<what it is about, e.g. event:dentist or package:rei>"}}]}.',
  'Leave out any form that does not suit the card. At most ' + MAX_CARDS + ' cards.',
  '"calm":true means nothing needs attention: then give one card and the face shows it small under a big clock.'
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
  input.cands.forEach(function (c) {
    var words = [c.title, c.body, String(c.items || '').replace(/\t/g, ' ').replace(/\n/g, '; ')].filter(Boolean).join(' / ');
    L.push('- ref ' + JSON.stringify(ref(c)) + ': ' + trim(words, 200) + ' (' + cats.ofCard(c) + ', usefulness ' + Math.round(c.prio * 10) / 10 + '/10, ' +
           (own(c) ? 'words: yours' : 'live') + (c.tier > 1 ? ', read ' + (c.tier - 1) + 'x already: only if little else is left' : '') + (c.kind === KIND.MAP ? ', a map' : '') + drawsOf(c) +
           (c.glance ? ', value "' + c.glance.value + '" ' + c.glance.label : '') + (c.line ? ', line "' + c.line + '"' : '') + ')');
  });
  if (input.previous && input.previous.length)
    L.push('The screen until now, top first: ' + input.previous.map(function (p) { return p.title + ' (' + p.size + ')'; }).join(', ') + '.');
  if (input.read && input.read.length)
    L.push('Already read (they know it; the watch did its job): ' + input.read.map(function (t) { return JSON.stringify(t); }).join(', ') +
           '. Leave these out, and do not write cards saying the same thing, unless something new has happened about one.');
  if (input.dismissed)
    L.push('They just marked "' + input.dismissed + '" as read. They did not ask for new cards: the rest of the screen is still ' +
           'wanted. Keep those cards, and give the space to them (bigger, more said) or to something else that matters now.');
  if (input.fresh) L.push('They asked for new cards: everything that was on the screen is read. Show what else matters now; ' +
                          'an empty-ish screen is fine if little does.');
  return L.join('\n');
}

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
  var cards = [], seen = {}, owns = 0, hero = false, facts = null;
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
    if (x.hero === true && !hero) { p.hero = hero = true; }
    var z = sizeOf(x.size != null ? x.size : x.own && x.own.size);
    if (z === SIZE.FULL || x.full === true) p.full = true;
    else if (z != null) p.size = z;
    cards.push(p);
  });
  if (!cards.length) return null;
  // One full-screen card is alone on the screen.
  var full = cards.filter(function (p) { return p.full; })[0];
  if (full) cards = [full];
  return { at: now, situation: trim(o.situation, 24), color: COLORS.indexOf(String(o.color || '')) >= 0 ? o.color : null,
           calm: o.calm === true && cards.length === 1, cards: cards, offered: Object.keys(refs) };
}

// The plan applied to this minute's candidates: its cards in its order, with its words and fresh
// values. A card that has turned urgent since the plan was made (a meeting about to start) joins
// until the next plan; one that's gone is simply skipped.
function apply(plan, cands, card) {
  if (!plan) return cands;
  var byRef = {};
  cands.forEach(function (c) { byRef[ref(c)] = c; });
  var out = [], ownIx = 0, big = false;
  plan.cards.forEach(function (p, i) {
    var c;
    var rank = 10 - i * 0.6;
    if (p.own) {
      var o = p.own;
      c = card({ id: ID_OWN + ownIx++, size: SIZE.M, icon: P.ICON[o.icon.toUpperCase()] || P.ICON.SPARK, color: P.COLOR.purple,
                 title: o.title, body: o.body || o.line || '', prio: rank });
      c.rate = 'composer';
      c.origTitle = o.title;
      c.origPrio = 5;
      if (o.about) { c.key = 'own:' + o.about; c.name = o.title; }
      if (o.line) c.line = o.line;
      if (o.value) c.glance = { value: o.value, label: o.label || o.title };
    } else {
      if (!byRef[p.ref]) return;
      c = Object.assign({}, byRef[p.ref]);
      c.origTitle = c.origTitle || c.title;   // what it is, whatever the plan calls it
      c.origPrio = c.prio;                     // and how much it mattered before the plan ranked it
      c.prio = Math.max(c.prio >= 9 ? c.prio : 0, rank);
      if (p.title) c.title = p.title;
      if (p.body) c.body = p.body;
      if (p.line) c.line = p.line;
      if (p.value) c.glance = { value: p.value, label: p.label || (c.glance && c.glance.label) || c.name || c.title };
    }
    if (p.full) { c.size = SIZE.FULL; c.want = SIZE.FULL; }
    else if (p.size != null) {
      // One card gets the room; the rest take a row (the packer fills what that frees with more
      // cards). A map needs its two rows.
      var across = p.size === SIZE.M || p.size === SIZE.L;
      var z = across && big && c.kind !== KIND.MAP ? SIZE.S : p.size;
      if (across) big = true;
      c.want = z; c.size = z;
    }
    if (c.pinSize != null) { c.want = c.pinSize; c.size = c.pinSize; }   // you pinned its shape (settings)
    if (p.hero) c.hero = true;
    c.planned = true;
    out.push(c);
  });
  var offered = {};
  (plan.offered || []).forEach(function (r) { offered[r] = true; });
  cands.forEach(function (c) {
    // What it wasn't shown, and what you pinned (even if it left it out), stays in the running.
    if ((c.pin || !offered[ref(c)] && c.prio >= 9) && !out.some(function (x) { return ref(x) === ref(c); })) out.push(c);
  });
  return out.length ? out : cands;
}

// The plan's colour for the rail, if it chose one.
function railColor(plan) { return plan && plan.color ? P.COLOR[plan.color] : null; }

module.exports = { SYSTEM: SYSTEM, system: system, factsOf: factsOf, madeUp: madeUp, prompt: prompt, clean: clean, apply: apply, ref: ref, own: own, signature: signature,
                   railColor: railColor, SIZE_NAME: SIZE_NAME, GRID_NAME: GRID_NAME, sizeOf: sizeOf, ID_OWN: ID_OWN };
