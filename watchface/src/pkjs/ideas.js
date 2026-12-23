// Ideas picked for you: the cards Gather's "life" pass suggests for the next few hours (a recipe at
// dinner time, a place near you, a next step for a project), saved with your other knowledge items as
// "idea:<topic>" (knowledge.js). This file turns those items into the face's idea cards and picks
// which fit now. Nothing here asks an AI.
//
// Each idea has a topic the AI named itself ("recipe", "maps-review", "board-games"): the face never
// shows two of a topic, and your scores and dismissals follow it (ratings.js, as "idea.<topic>").
var text = require('./text');
var ratings = require('./ratings');
var history = require('./history');
var relevance = require('./relevance');
var gplaces = require('./gplaces');

var ICONS = ['spark', 'fork', 'calendar', 'pin', 'alert', 'sun', 'rain', 'car', 'home', 'briefcase', 'walk', 'run', 'clock', 'mountain', 'moon',
             'flight', 'gift', 'money', 'tide'];
var CONTEXTS = ['idle', 'home', 'desk', 'walk', 'run', 'drive', 'ski', 'venue'];
var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
var USEFUL = [0, 3, 4, 5.5, 7, 9];   // an item's importance (1-5) as a card's usefulness (0-10)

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

// Knowledge items about ideas ("idea:recipe") as idea cards: {title, body, icon, type, label, useful,
// from, until, where, place, show}.
function fromItems(items, now) {
  return (items || []).filter(function (it) { return /^idea:/.test(it.about || ''); }).map(function (it) {
    var type = ratings.slug(String(it.about).slice(5).split(/[-:]/)[0] || 'other');
    var c = { title: String(it.title || '').slice(0, 31), body: text.noAddress(String(it.detail || it.why || '')).slice(0, 255), about: it.about };
    if (!c.title || !c.body || otherDay(c, now) || text.sendsOff(c.title, c.body)) return null;
    if (!relevance.says({ rate: 'idea.' + type, title: c.title, body: c.body })) return null;   // a name and nothing about it
    c.seen = it.at || null; c.asof = it.asof || null; c.missed = it.missed || 0;
    if (it.missed > 1) return null;   // not in the last answers any more
    var useful = USEFUL[it.importance] || 4;
    if (type === 'news' && useful > 3) useful = 3;
    if (generic(c.title + ' ' + c.body)) useful = 1;
    var icon = String(it.icon || '').toLowerCase();
    c.icon = ICONS.indexOf(icon) >= 0 ? icon : 'spark';
    c.type = type;
    c.label = String(it.label || type.replace(/-/g, ' ')).slice(0, 40);
    c.useful = useful;
    c.from = it.from == null ? null : it.from;
    c.until = it.until;
    c.where = Array.isArray(it.where) && it.where.length ? it.where : ['any'];
    var pname = it.place && typeof it.place === 'object' ? it.place.name : it.place;
    // Only a particular place, and one the card names, gets its stars and distance.
    if (pname && gplaces.named(pname) && gplaces.mentions(c.title + ' ' + c.body, pname)) { c.place = String(pname).slice(0, 80); c.show = ['photo', 'stars', 'distance']; }
    return c;
  }).filter(Boolean);
}

function fits(c, now, ctx) {
  if (c.until && c.until <= now) return false;
  if (c.from && c.from > now) return false;
  return !ctx || !c.where || c.where.indexOf('any') >= 0 || c.where.indexOf(ctx) >= 0;
}

// The ideas to show now: the most useful still-live ones that suit what you're doing, never two of a
// topic. Ideas about as useful as the best take turns, a different one every 10 minutes. Your scores
// for each topic (ratings.js) shift their usefulness; pinned topics come first, blocked ones never.
function pick(list, now, n, R, ctx) {
  var live = (list || []).filter(function (c) { return fits(c, now, ctx) && !ratings.blocked(R, 'idea.' + (c.type || 'other')); });
  var score = function (c) {
    var r = ratings.eff(R, 'idea.' + (c.type || 'other'));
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

// Every still-live idea that isn't blocked (pinned topics can come from here).
function live(list, now, R) {
  return (list || []).filter(function (c) { return fits(c, now) && !ratings.blocked(R, 'idea.' + (c.type || 'other')); });
}

// How you've rated the kinds of idea, as lines for the question that asks for them.
function tasteLines(R) {
  var taste = ratings.ideaTaste(R), out = [];
  if (taste.likes.length) out.push('Kinds of idea I especially want: ' + taste.likes.join(', ') + '.');
  if (taste.fewer.length) out.push('Kinds I rarely want: ' + taste.fewer.join(', ') + '.');
  if (taste.never.length) out.push('Never suggest: ' + taste.never.join(', ') + '.');
  // Your thumbs on single cards (history.js).
  var v = history.taste();
  if (v.liked.length) out.push('Past suggestions I liked (more like these): ' + v.liked.join('; ') + '.');
  if (v.disliked.length) out.push('Past suggestions I did not want (fewer like these, never these again): ' + v.disliked.join('; ') + '.');
  return out;
}

module.exports = { fromItems: fromItems, pick: pick, live: live, fits: fits, generic: generic, otherDay: otherDay, tasteLines: tasteLines,
                   ICONS: ICONS, CONTEXTS: CONTEXTS };
