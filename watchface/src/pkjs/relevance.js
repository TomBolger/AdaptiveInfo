// Is it still true, does it matter where you are, and does it tell you anything? Asked of every card,
// whoever made it, before the screen is laid out (compose.js). Pure; runs in Node tests.
//
// A card is a claim made at some moment from some source. Facts that change (where something is, whether
// a door is open, when to leave) go out of date; facts about a set time don't until it passes. So a card
// can carry:
//   seen    when it was last checked against its source (ms)
//   asof    the date of the source itself (the email it's from), if older
//   when    a set time it's about: it holds until then
//   missed  how many later looks at the same source didn't find it any more (knowledge.js)
//   spot    {lat, lon}: the place it's about
//   go      true when it suggests going there, or tells how to get there
// and `me` says how things stand: { now, pos, posAt, familiar(spot) }.
//
// weigh() leaves out what's out of date or moot, and sets c.cap, the most usefulness a doubtful one can
// have, whatever the AI or the rules score it. The AI is told how old each fact is too (ageNote).

var MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;

// How long a kind of fact can be taken as true after it was checked: [rate, good for, gone after]
// (minutes). In between, it counts for less and less.
var HOLDS = [
  [/^know\.car$/, 60, 240],               // a door open, charging: re-read (or known asleep) every so often
  [/^know\.(trip|drive|travel|traffic)$/, 60, 180],   // when to leave, with traffic
  [/^know\.mountain$/, 90, 240],          // a lift on hold
  [/^idea\./, 240, 480],
  [/^(weather|tripWeather)$/, 90, 240],
  [/^know\./, 720, 2160]                  // mail, lists: things that are settled by the next day or so
];
function holds(rate) {
  for (var i = 0; i < HOLDS.length; i++) if (HOLDS[i][0].test(rate || '')) return { good: HOLDS[i][1] * MIN, gone: HOLDS[i][2] * MIN };
  return null;
}

function slide(age, good, gone) { return age <= good ? 1 : age >= gone ? 0 : 1 - (age - good) / (gone - good); }

// 1: as good as new; 0: can't be relied on.
function fresh(c, now) {
  var h = holds(c.rate), ahead = c.when && c.when > now, f = 1;
  // A set time ahead doesn't change by getting old, but when to leave for it does.
  if (h && c.seen && !(ahead && !/^know\.(trip|drive|travel|traffic|car|mountain)$/.test(c.rate))) f = slide(now - c.seen, h.good, h.gone);
  // From an old email, about nothing with a time still to come: probably dealt with.
  if (c.asof && !ahead) f = Math.min(f, slide(now - c.asof, 2 * DAY, 7 * DAY));
  // Its source was looked at again and it wasn't there any more.
  if (c.missed) f = Math.min(f, ahead ? (c.missed >= 4 ? 0 : 1 - 0.2 * c.missed) : c.missed >= 2 ? 0 : 0.5);
  return Math.max(0, f);
}

// ---- does it say anything? -------------------------------------------------------------------------
// Words that tell nothing by themselves: grammar, praise, and "a place near you".
var EMPTY = {};
('the a an and or of in on at to for with from by is are was be it its this that your you my our near nearby around close here there ' +
 'local area areas neighborhood neighbourhood neighborhoods district region location place places spot spots city town downtown ' +
 'park parks trail trails restaurant restaurants cafe cafes shop shops store stores bar bars attraction venue ' +
 'visit visiting explore exploring enjoy enjoying discover try see go check out great good nice popular beautiful lovely pretty scenic ' +
 'known famous favorite favourite best top perfect fun cozy relaxing interesting featured suggestion suggested idea ideas ' +
 'work working continue continuing keep start finish project hobby home house ' +
 'today tonight now some something more very well also just get have has time day').split(' ').forEach(function (w) { EMPTY[w] = 1; });
function tokens(t) { return String(t || '').toLowerCase().replace(/[’']/g, '').split(/[^a-z0-9\u00c0-\uffff]+/).filter(Boolean); }

// How much a text adds to what's said already: a telling word counts 1, a number or time 2.
function telling(t, said) {
  var seen = {}, n = 0;
  tokens(said).forEach(function (w) { seen[w] = 1; });
  tokens(t).forEach(function (w) {
    if (seen[w]) return;
    seen[w] = 1;
    if (/\d/.test(w)) n += 2; else if (w.length > 1 && !EMPTY[w]) n += 1;
  });
  return n;
}
// Cards an AI wrote, or a suggestion: they have to earn their place with words. A card from live data (the
// weather, your calendar) says its value.
function written(c) { return /^(idea\.|know\.|composer|tips|insight|order)/.test(c.rate || ''); }
function suggests(c) { return /^(idea\.|composer|tips)/.test(c.rate || ''); }
var ENOUGH = 3;
function says(c) {
  if (!written(c) || c.headline || c.pin || c.keep) return true;
  var body = [c.body, c.line].filter(Boolean).join(' ');
  // A suggestion must say something its title doesn't; news may be all in its title ("REI package today").
  if (c.glance && c.glance.value && /\d/.test(c.glance.value)) return true;
  return suggests(c) ? telling(body, c.title) >= ENOUGH : telling(c.title + ' ' + body, '') >= ENOUGH - 1;
}

// Only words: nothing on it to look at but text, so it needs the room to say something.
function wordsOnly(c, KIND) {
  return (c.kind == null || c.kind === KIND.TEXT || c.kind === KIND.RICH && !c.photo && !c.items) &&
    !c.photo && !(c.vz && Object.keys(c.vz).length) && !c.oneRow && !c.headline;
}
var SHORT = 45;
function brief(c) { return written(c) && (String(c.title || '') + String(c.body || '')).length < SHORT; }

// ---- does it matter where you are? -------------------------------------------------------------------
var NEARBY = 150, POS_OLD = 60 * MIN;
function metres(a, b) {
  var k = Math.PI / 180, x = (b.lon - a.lon) * k * Math.cos((a.lat + b.lat) / 2 * k), y = (b.lat - a.lat) * k;
  return Math.sqrt(x * x + y * y) * 6371000;
}
// Why a card has no point just now, or ''.
function moot(c, me) {
  if (!c.go || !c.spot || c.spot.lat == null) return '';
  if (!me.pos || me.posAt && me.now - me.posAt > POS_OLD) return '';   // not sure where you are: no claim
  if (metres(me.pos, c.spot) < NEARBY) return 'you\'re there';
  // A place you know well is no news; something happening there is (it has a time or a number).
  if (suggests(c) && me.familiar && me.familiar(c.spot) && !/\d/.test(String(c.body || ''))) return 'you know the place';
  return '';
}

// Every card weighed: { cards (what's left, some with a cap), out: [{title, why}] }.
function weigh(cards, me) {
  var out = [];
  var left = (cards || []).filter(function (c) {
    var f = fresh(c, me.now), why = f <= 0.15 ? 'out of date' : moot(c, me) || (says(c) ? '' : 'says too little');
    if (why && !((c.pin || c.keep) && why !== 'out of date')) { out.push({ rate: c.rate || '', title: c.title || '', why: why }); return false; }
    c.cap = f < 1 ? Math.round(100 * f) / 10 : null;
    c.brief = brief(c);
    return true;
  });
  return { cards: left, out: out };
}
// A score, held to what the card is worth at best: a doubtful fact to its cap, a very short one a little less.
function score(c, prio) {
  var p = c.cap != null ? Math.min(prio, c.cap) : prio;
  return c.brief && p < 8 && !c.pin && !c.keep ? Math.max(0, p - 1) : p;
}

function span(ms) {
  return ms < 90 * MIN ? Math.round(ms / MIN) + ' min' : ms < 36 * HOUR ? Math.round(ms / HOUR) + ' h' : Math.round(ms / DAY) + ' days';
}
// How old a fact is, for the AI that scores it.
function ageNote(c, now) {
  var o = [];
  if (c.seen && now - c.seen > 30 * MIN) o.push('checked ' + span(now - c.seen) + ' ago');
  if (c.asof && now - c.asof > DAY) o.push('its source is ' + span(now - c.asof) + ' old');
  if (c.missed) o.push('not found when its source was last looked at');
  return o.join(', ');
}

// ---- where the car is --------------------------------------------------------------------------------
// The newest word on it that nothing since has overtaken. o: { now, pos, steps,
//   parked: {pos, at, steps}  where a drive ended, as the phone saw it: a guess (a long light, a pickup),
//   reading: {pos, seen, driving}  from the car itself; seen: when it was last known to be so,
//   rodeAt  when you last moved faster than feet do }.
// Riding since then means the car most likely moved with you, as does being a way off without the steps
// to have walked it. Returns {pos, at} or null: nobody knows, so nothing should say.
var STEP_M = 0.75;
function whereCar(o) {
  var r = o.reading && o.reading.pos && !o.reading.driving ? { pos: o.reading.pos, at: o.reading.seen, own: true } : null;
  var p = o.parked && o.parked.pos ? { pos: o.parked.pos, at: o.parked.at, steps: o.parked.steps } : null;
  var best = r && (!p || r.at >= p.at) ? r : p;
  if (!best) return null;
  if (o.rodeAt && o.rodeAt > best.at + 2 * MIN) return null;
  if (!best.own && o.pos && best.steps != null && o.steps != null && o.steps >= best.steps &&
      (o.steps - best.steps) * STEP_M < 0.4 * metres(o.pos, best.pos)) return null;
  return { pos: best.pos, at: best.at };
}

module.exports = { fresh: fresh, says: says, telling: telling, written: written, wordsOnly: wordsOnly, moot: moot, weigh: weigh, score: score,
                   ageNote: ageNote, whereCar: whereCar, metres: metres, holds: holds };
