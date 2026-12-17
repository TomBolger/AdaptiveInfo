// Words written for the room: once the screen is planned (pack.js), each card your AI may word
// whose words don't fit where it landed is written again by the AI for exactly that room, and
// the words are measured before they're used. Pure; runs in Node tests.
//
// It happens ahead of time on the phone: for the screen about to go up, and for the screens a
// dismiss would bring (index.js), so the next cards are ready, worded for their room, before you
// ask. What was written is kept by card and spot (the same words fit the same room again), and
// dropped when the card's own words change.
var measure = require('./measure');
var packer = require('./pack');
var text = require('./text');

var MAX_KEEP = 160, KEEP_MS = 3 * 86400000, RETRY_MS = 30 * 60000;
var SLACK = 0.92;   // ask for a little less than fits: letters differ in width

// The card's own words, which the written ones must say: a change means writing again. Not its
// numbers: a countdown in its title ("in 1h 15m") changes every minute, and the title, live, is
// kept wherever it fits (only the words under it are written, then).
function source(c) { return [c.origTitle || c.title, c.body, c.line].join('\u0001').replace(/\d+/g, '#'); }
function hash(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
function cacheKey(ref, spot, platform, c) { return [platform, ref, spot, hash(source(c))].join('|'); }

// What's kept for this card, by spot: { 'z:col:row': {title, body} or {failed: true} }.
function forCard(cache, ref, c, platform, now) {
  var out = null, pre = platform + '|' + ref + '|', tail = '|' + hash(source(c));
  Object.keys(cache || {}).forEach(function (k) {
    var e = cache[k];
    if (k.indexOf(pre) !== 0 || k.slice(-tail.length) !== tail || !e) return;
    if (e.failed && now && now - e.at >= RETRY_MS) return;   // time to try that room again
    // A room it couldn't write for (yet): the packer doesn't count on words there.
    (out = out || {})[k.slice(pre.length, k.length - tail.length)] = e.failed ? { failed: true } : { title: e.title, body: e.body };
  });
  return out;
}

// The rooms still to write for, from placed cards (several screens: now and after a dismiss).
// ref(c) names a card the way the plan does (composer.ref).
function needs(screens, cache, platform, ref, now) {
  var out = [], seen = {}, bySize = {};
  screens.forEach(function (cards) {
    (cards || []).forEach(function (c) {
      var n = packer.fitNeed(c, platform);
      if (!n) return;
      var r = ref(c), k = cacheKey(r, n.key, platform, c);
      if (seen[k]) return;
      var e = cache && cache[k];
      if (e && (!e.failed || now - e.at < RETRY_MS)) return;   // written, or it failed a moment ago
      seen[k] = true;
      var spot = { key: k, col: n.col, row: n.row, room: n.room };
      // The same card at the same size elsewhere (after a dismiss): one ask, for the smaller room.
      var q = bySize[r + '|' + n.z];
      if (q) {
        q.spots.push(spot);
        q.room = { title: Math.min(q.room.title, n.room.title), body: Math.min(q.room.body, n.room.body) };
        return;
      }
      var title = c.title;
      q = bySize[r + '|' + n.z] = { id: out.length + 1, ref: r, z: n.z, spots: [spot], room: n.room,
            card: { kind: c.kind, vz: c.vz, title: title, body: c.body, line: c.line || '' } };
      // A private card (privacy.js) and its own words at several lengths: on Watch Hub's AI it is
      // worded here, from those (fromLines), never by the AI.
      if (c.priv) { q.card.priv = true; q.card.lines = Array.isArray(c.lines) ? c.lines.slice() : []; }
      out.push(q);
    });
  });
  // Its own title stays (live: a countdown) where it fits the room; only the words are written.
  out.forEach(function (q) { q.keepTitle = q.spots.every(function (sp) { return titleFits(q.card, q.z, sp, platform); }); });
  return out.slice(0, 12);
}

function titleFits(card, z, sp, platform) {
  var m = measure.card({ kind: card.kind, vz: card.vz, title: card.title, body: 'x', items: '' }, z, sp.col, sp.row, platform);
  return m.parts.some(function (p) { return p.name === 'title' && p.fate === 'fit' && !p.cramped; });
}

function system() {
  return [
    'You write the words of cards on a small smartwatch face, each for the exact room it has on the screen.',
    'For each card you get what it says now (its title and its words) and its room: how many characters its title',
    'can have, and how many its words under the title can have. Write a title and words that each fit their room',
    '(when its title is marked "keep", write only the words: the title stays as it is;',
    'count the characters: spaces count), keep the most important part, and say it plainly, as a glance would read it.',
    'Every time, number and name you write must be in what the card says now: never add a fact. Do not repeat the',
    'title in the words. A row of about 25 characters is one short phrase ("7:50am · bring the form"); more room is',
    'a sentence or two, the key part first, parts separated with " · ". ' + text.NO_SEND_OFF + ' No emoji, no markdown.',
    'Reply with JSON only: {"cards":[{"id":1,"title":"...","words":"..."}]}, one entry for each card.'
  ].join(' ');
}

function prompt(reqs) {
  return reqs.map(function (q) {
    var t = Math.floor(q.room.title * SLACK), b = Math.floor(q.room.body * SLACK);
    return 'Card ' + q.id + ': ' + (q.keepTitle ? 'title: keep' : 'title up to ' + t + ' characters') + ', words up to ' + b + ' characters' +
      (q.z === 2 ? ' (one row)' : '') + '.\n  Says now: title ' + JSON.stringify(q.card.title) + '; words ' +
      JSON.stringify([q.card.body, q.card.line].filter(Boolean).join(' / '));
  }).join('\n');
}

// The answer, measured: kept only where it reads whole at its spot and adds no number. Returns
// the cache entries to keep, failures marked (tried again later, not at once).
function clean(json, reqs, platform, now, madeUp, factsOf) {
  var got = {}, out = {};
  ((json && json.cards) || []).forEach(function (x) { if (x && x.id != null) got[x.id] = x; });
  reqs.forEach(function (q) {
    var x = got[q.id];
    var title = x && !q.keepTitle ? String(x.title || '').replace(/\s+/g, ' ').trim() : '';
    var body = x ? String(x.words || x.body || '').replace(/\s+/g, ' ').trim() : '';
    var honest = x && body && !text.sendsOff(title || q.card.title, body) && (!madeUp || !madeUp({ title: title, body: body }, factsOf([q.card])));
    q.spots.forEach(function (sp) {
      var e = { at: now, failed: true };
      if (honest) {
        var d = { kind: q.card.kind, vz: q.card.vz, title: title || q.card.title, body: body, items: '' };
        var m = measure.card(d, q.z, sp.col, sp.row, platform);
        // Kept with no title of its own: the card's, live, shows.
        if (m.shown >= packer.FIT_OK && m.lost.length === 0) e = { at: now, title: title, body: body };
      }
      out[sp.key] = e;
    });
  });
  return out;
}

// Words for private cards, on the phone: of the card's own lines (written by your Gemini at about
// 16, 30, 60 and 120 characters), the longest that reads whole at each spot, under the card's own
// title, or as its title where the title has no room with words under it. Cache entries as clean()
// makes them; a spot none fits is marked failed (tried again later, like an AI that couldn't).
function fromLines(reqs, platform, now) {
  var out = {};
  reqs.forEach(function (q) {
    var title = String(q.card.title || ''), same = title.replace(/\s+/g, ' ').trim().toLowerCase();
    var lines = (q.card.lines || []).filter(function (l) { return typeof l === 'string'; })
      .map(function (l) { return l.replace(/\s+/g, ' ').trim(); })
      .filter(function (l) { return l && l.toLowerCase() !== same; })
      .sort(function (a, b) { return b.length - a.length; });
    q.spots.forEach(function (sp) {
      var e = { at: now, failed: true };
      function whole(d) {
        var m = measure.card(Object.assign({ kind: q.card.kind, vz: q.card.vz, items: '' }, d), q.z, sp.col, sp.row, platform);
        return m.shown >= packer.FIT_OK && m.lost.length === 0;
      }
      var i;
      for (i = 0; i < lines.length && e.failed; i++) if (whole({ title: title, body: lines[i] })) e = { at: now, title: '', body: lines[i] };
      for (i = 0; i < lines.length && e.failed; i++) if (whole({ title: lines[i], body: '' })) e = { at: now, title: lines[i], body: '' };
      out[sp.key] = e;
    });
  });
  return out;
}

// Kept: the newest, at most MAX_KEEP, none older than KEEP_MS.
function merge(cache, add, now) {
  var all = Object.assign({}, cache || {}, add || {});
  var keys = Object.keys(all).filter(function (k) { return now - all[k].at < KEEP_MS; })
    .sort(function (a, b) { return all[b].at - all[a].at; }).slice(0, MAX_KEEP);
  var out = {};
  keys.forEach(function (k) { out[k] = all[k]; });
  return out;
}

module.exports = { fromLines: fromLines, forCard: forCard, needs: needs, system: system, prompt: prompt, clean: clean, merge: merge, cacheKey: cacheKey };
