// Card text tidying: no street addresses on the watch. A place's name is enough; you can look up
// where it is. Long street names otherwise eat a whole card.
var SUFFIX = '(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Way|Place|Pl|Court|Ct|Highway|Hwy|' +
             'Parkway|Pkwy|Terrace|Ter|Circle|Cir|Square|Sq|Plaza|Alley|Row|Pike|Turnpike|Broadway)';
var NAME = "(?:[A-Z0-9][\\w'.&-]*\\s+){0,4}";
var TAIL = "(?:\\s*,?\\s*(?:#|Suite|Ste\\.?|Unit|Apt\\.?)\\s*[\\w-]+)?" +          // unit
           "(?:,\\s*[A-Z][A-Za-z'-]*(?:\\s+[A-Z][A-Za-z'-]*){0,3})?" +              // city
           "(?:,?\\s*[A-Z]{2}\\b)?(?:\\s+\\d{5}(?:-\\d{4})?)?" +                   // state, ZIP
           "(?:,\\s*(?:USA|United States|UK|Canada))?";
var NUMBERED = '\\b\\d{1,6}[A-Za-z]?\\s+(?:[NSEW]\\.?\\s+)?' + NAME + SUFFIX + '\\b' + TAIL;
var BROADWAY = '\\b\\d{1,6}\\s+Broadway\\b' + TAIL;

var RE_PAREN = new RegExp('\\s*\\(\\s*(?:' + NUMBERED + '|' + BROADWAY + ')[^)]*\\)', 'g');
var RE_JOINED = new RegExp('\\s*(?:,|\\s[-–—·|]|\\s(?:at|on|is at|located at))\\s+(?:' + NUMBERED + '|' + BROADWAY + ')', 'g');
var RE_BARE = new RegExp('(?:' + NUMBERED + '|' + BROADWAY + ')', 'g');
var RE_ON_STREET = new RegExp('\\s+on\\s+(?:the\\s+)?(?:[A-Z][\\w\'.-]*\\s+){1,4}' + SUFFIX + '\\b\\.?', 'g');

function noAddress(s) {
  s = String(s || '');
  if (!/\d|\bon\b/.test(s)) return s;
  var out = s.replace(RE_PAREN, '').replace(RE_JOINED, '').replace(RE_BARE, '').replace(RE_ON_STREET, '');
  if (out === s) return s;
  return out.replace(/\s+([,.;:!?])/g, '$1').replace(/([,;:])\s*([.!?]|$)/g, '$2').replace(/^[\s,;:·-]+/, '')
            .replace(/\s{2,}/g, ' ').replace(/\.\./g, '.').trim()
            .replace(/\s+(?:for|to|at|on|near|from)(?=[.,;!?]|$)/g, '');
}

// A calendar event's location as a name: "Joe's Pizza, 12 Main St, Town" -> "Joe's Pizza";
// a bare address -> ''.
function placeName(loc) {
  var first = String(loc || '').split(/,|\n/)[0].trim();
  if (!first || /^\d/.test(first) || new RegExp('\\b' + SUFFIX + '\\.?$').test(first)) return '';
  return first.length > 28 ? '' : first;
}

// A name short enough for its place, in whole words: "Work ends / head home" in 14 characters is
// "Work ends", never "Work ends / he". What comes before a slash, dash or bracket stands on its own.
var DANGLING = /[\s\/|·:,;&+–—-]+$|\s+(?:a|an|the|to|at|in|on|of|for|from|by|and|or|with|your|my)$/i;
function shorten(s, n) {
  s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  if (s.length <= n) return s;
  var head = s.split(/\s*[\/|·(:;,–—]\s*|\s+-\s+/)[0];
  if (head.length >= 3 && head.length <= n) return head;
  var out = s.slice(0, n + 1).replace(/\s+\S*$/, '');
  if (out.length > n) return s.slice(0, n - 1) + '…';   // one long word
  for (var was = ''; was !== out;) { was = out; out = out.replace(DANGLING, ''); }
  return out || s.slice(0, n - 1) + '…';
}

// The watch keeps a title in 31 bytes, a body in 255: text longer than that is cut here, between
// characters and with an ellipsis, rather than there, in the middle of a "…" or "·" (Pebble draws
// none of a string with half a character in it).
function bytes(s) { return unescape(encodeURIComponent(s)).length; }
function fitBytes(s, max) {
  s = String(s == null ? '' : s);
  if (bytes(s) <= max) return s;
  var chars = Array.from ? Array.from(s) : s.split('');
  while (chars.length && bytes(chars.join('') + '…') > max) chars.pop();
  return chars.join('').replace(/\s+$/, '') + '…';
}

// A card that sends you off to find something out ("Check local forecasts", "Monitor road
// conditions", "Look up the store's hours") instead of telling you: the watch is where you look,
// so an AI that doesn't know the fact leaves the card out. "Check in" (a flight) and "check out"
// (a place worth trying) are not that.
var SEND_OFF = /^\s*(please\s+)?(be sure to |remember to |make sure to |don'?t forget to )?(check(?!\s*(-|\s)\s*(in|out)\b)|look (up|into)|verify|confirm|consult|monitor|keep an eye|stay (updated|informed|tuned|alert)|refer to|research|search)\b/i;
var SEND_OFF_ANY = /\b(check|consult|monitor|look up|refer to|keep an eye on|stay (updated|informed) (on|about|with))\b[^.;]{0,30}\b(local|official|the latest|latest|forecasts?|news|websites?|apps?|updates?|conditions|reports?|advisories|sources?|your (email|inbox|calendar|account|phone))\b/i;
function sendsOff(title, body) {
  return SEND_OFF.test(String(title || '')) || SEND_OFF.test(String(body || '')) || SEND_OFF_ANY.test(String(title || '') + '. ' + String(body || ''));
}
// The rule as the AIs read it.
var NO_SEND_OFF = 'Every card states the fact itself. Never a card telling me to check, look up, monitor, verify or stay ' +
  'updated on something (no "Check local forecasts", no "Monitor road conditions"): if you do not know the fact, leave the card out.';

// A list's lines, as many whole ones as fit in the watch's bytes (the last one cut if need be).
function itemBytes(items, max) {
  var out = '';
  String(items || '').split('\n').some(function (l) {
    var next = out ? out + '\n' + l : l;
    if (bytes(next) <= max) { out = next; return false; }
    var room = max - bytes(out ? out + '\n' : '');
    if (room > 6) out = (out ? out + '\n' : '') + fitBytes(l, room);
    return true;
  });
  return out;
}

module.exports = { shorten: shorten, itemBytes: itemBytes, noAddress: noAddress, placeName: placeName, fitBytes: fitBytes, bytes: bytes, sendsOff: sendsOff, NO_SEND_OFF: NO_SEND_OFF };
