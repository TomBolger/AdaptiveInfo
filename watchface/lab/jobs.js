// The layout lab: a layout (compose.arrange's output) as the messages the phone sends the watch,
// for lab/render.py. Mirrors index.js's sendCfg, sendRail and sendLayout with default settings.
var P = require('../src/pkjs/protocol');
var text = require('../src/pkjs/text');
var viz = require('../src/pkjs/viz');

function cfg(o) {
  o = o || {};
  var m = { cmd: P.CMD.CFG, anim: 0, vibe: 0, dbl: 0, font: 0, hBold: 1, mBold: 0, lead: 0, h24: 1, ampm: 1, align: 0,
            hColor: 0, mColor: 0, bg: P.rgb(3, 3, 3), railFixed: 0, status: 1, btVibe: 0, hourly: 0, restful: 0, metric: 0,
            voiceOn: 0, scrollEvery: 0 };
  var w = o.widgets || ['weather', 'date', 'battery'];
  for (var i = 0; i < 3; i++) m['widget+' + i] = P.WIDGET[w[i]] || 0;
  return m;
}

function rail(w) {
  return { cmd: P.CMD.RAIL, wxIcon: w ? w.icon : 0, wxText: w ? w.temp + '°' : '', wxHiLo: w && w.high != null ? w.high + '/' + w.low : '',
           wxPrecip: -1, wxUv: -1, sunrise: -1, sunset: -1, altName: '', altOffset: 0, railColor: P.CTX_COLOR[P.CTX.IDLE] };
}

function layoutMsgs(layout) {
  var msgs = [{ cmd: P.CMD.BEGIN, ctx: layout.ctx, count: layout.cards.length, railColor: layout.railColor, calm: layout.calm ? 1 : 0, driveOff: 0 }];
  layout.cards.forEach(function (c) {
    msgs.push({ cmd: P.CMD.CARD, cid: c.id, kind: c.kind, size: c.size, col: c.col, row: c.row, icon: c.icon, color: c.color,
                value: c.value, title: text.fitBytes(c.title, 31), body: text.fitBytes(c.body, 255), items: text.itemBytes(c.items, 199),
                photo: 0 });
    var vb = viz.bytes(c);
    if (vb) msgs[msgs.length - 1].viz = vb;
  });
  msgs.push({ cmd: P.CMD.COMMIT });
  return msgs;
}

// One render job: everything the watch needs to draw this layout from scratch.
function job(id, layout, weather, opts) {
  return { id: id, msgs: [cfg(opts), rail(weather)].concat(layoutMsgs(layout)), wait: (opts && opts.wait) || 1500 };
}

module.exports = { job: job, layoutMsgs: layoutMsgs, cfg: cfg, rail: rail };
