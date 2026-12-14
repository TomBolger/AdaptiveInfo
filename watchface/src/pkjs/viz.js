// The small pictures cards draw beside or instead of words (ui.c draws them). A card's builder
// says what it knows in `c.vz`; which picture the watch draws depends on the form the card is
// shown in, so it is worked out here, as the layout goes out, and by the measure (measure.js),
// which must know how much room a picture in the margin leaves the words.
//
//   vz.timeline { now, live }  a calendar: dots down the margin, one per row, and where now is
//                              among them (now: in 32nds of a row from the first dot; live: bitmask)
//   vz.approach { fill, live } one event or deadline: a track down the margin, filling as it nears
//   vz.ring     0..1           a countdown or goal: a ring round the disc in a one-cell or tall card
//   vz.wx       { cond, moon } the sky: drawn big in a one-cell or tall card instead of the disc
//   vz.progress [0..1, ...]    metrics: a bar under each value
//   vz.sun      0..1           the sun's height, for golden hour and sunset
//   vz.moon     0..360         the moon's elongation (its phase), for moon and meteor cards
//   (vz.wx in one row: the sky drawn at the right end of the row, beside the words)
//
// Bytes: [type, ...]; 0 or none: no picture.

var P = require('./protocol');
var KIND = P.KIND, SIZE = P.SIZE;

var VZ = { AGENDA: 1, APPROACH: 2, GLANCE: 3, PROGRESS: 4, SUN: 5, MOON: 6, SKY: 7 };
var MARGIN = 12;   // px the margin pictures take from the words beside them (ui.c's VZ_MARGIN)
var SKY_W = 30;    // px the sky takes from the right end of a one-row card (ui.c's VZ_SKY_W)

function b8(f) { return Math.max(0, Math.min(255, Math.round(f * 255))); }
function narrowSize(z) { return z === SIZE.T || z === SIZE.Q || z === SIZE.V3 || z === SIZE.V4; }

// The picture this card, in this form at this size, draws: { type, bytes }, or null.
function pick(c, z) {
  var vz = c.vz || {};
  var kind = c.kind || KIND.TEXT;
  if (z == null) z = c.size;
  if (c.vizGlance && (z === SIZE.Q || z === SIZE.V3 || z === SIZE.V4)) {
    var wx = vz.wx;
    return { type: VZ.GLANCE, bytes: [VZ.GLANCE, vz.ring == null ? 255 : b8(vz.ring), wx ? wx.cond + 1 : 0,
                                      wx && wx.moon != null && wx.moon >= 0 ? Math.round(wx.moon / 2) : 255] };
  }
  if (z === SIZE.T || z === SIZE.Q) return null;
  if (kind === KIND.METRICS && vz.progress) {
    return { type: VZ.PROGRESS, bytes: [VZ.PROGRESS].concat(vz.progress.slice(0, 4).map(function (f) { return f == null ? 255 : b8(f); })) };
  }
  if (kind === KIND.LIST && vz.timeline && z !== SIZE.S) {
    var n = Math.max(-128, Math.min(127, Math.round(vz.timeline.now)));
    return { type: VZ.AGENDA, bytes: [VZ.AGENDA, n & 255, vz.timeline.live & 255] };
  }
  if (kind !== KIND.TEXT) return null;
  if (vz.approach) return { type: VZ.APPROACH, bytes: [VZ.APPROACH, b8(vz.approach.fill), vz.approach.live ? 1 : 0] };
  if (vz.moon != null) return { type: VZ.MOON, bytes: [VZ.MOON, Math.round(((vz.moon % 360) + 360) % 360 / 2)] };
  if (vz.sun != null) return { type: VZ.SUN, bytes: [VZ.SUN, b8(vz.sun)] };
  if (vz.wx && z === SIZE.S) return { type: VZ.SKY, bytes: [VZ.SKY, vz.wx.cond + 1, vz.wx.moon != null && vz.wx.moon >= 0 ? Math.round(vz.wx.moon / 2) : 255] };
  return null;
}

// Room the card's picture takes from its words, left of them (px).
function margin(c, z) {
  var p = pick(c, z);
  return p && (p.type === VZ.AGENDA || p.type === VZ.APPROACH || p.type === VZ.SUN || p.type === VZ.MOON) ? MARGIN : 0;
}

// Room it takes from the right end of the words (px).
function right(c, z) { var p = pick(c, z); return p && p.type === VZ.SKY ? SKY_W : 0; }

function bytes(c) { var p = pick(c, c.size); return p ? p.bytes : null; }

module.exports = { VZ: VZ, MARGIN: MARGIN, SKY_W: SKY_W, pick: pick, margin: margin, right: right, bytes: bytes, narrowSize: narrowSize };
