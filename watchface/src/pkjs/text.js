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

module.exports = { noAddress: noAddress, placeName: placeName };
