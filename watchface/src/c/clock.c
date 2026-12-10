#include "common.h"

// The time. With no cards it is two big lines, hours over minutes, right-aligned against the rail
// as TimeStyle sets it, with AM/PM beside them. With cards it rises to one line across the top in
// the same typeface and colours; with a full-screen card it tucks into the rail.
//
// Digits are filled outlines (see tools/glyphs.py): Pebble can't draw bitmap glyphs this big, so,
// as TimeStyle does, the clock is vector and can be any size.

static const uint32_t FONTS[3][2] = {   // [family][light, bold]
  { RESOURCE_ID_GLYPHS_LECO_LIGHT, RESOURCE_ID_GLYPHS_LECO_REGULAR },
  { RESOURCE_ID_GLYPHS_SANS_MEDIUM, RESOURCE_ID_GLYPHS_SANS_BOLD },
  { RESOURCE_ID_GLYPHS_SERIF_REGULAR, RESOURCE_ID_GLYPHS_SERIF_BOLD },
};

typedef struct { uint32_t res; uint8_t *data; } VFont;
static VFont s_vf[2];   // [hours, minutes]
static char s_hh[4], s_mm[4];
static const char *s_ampm = "";

static uint16_t u16(const uint8_t *p) { return p[0] | (p[1] << 8); }
static int16_t i16(const uint8_t *p) { return (int16_t)u16(p); }

static const uint8_t *vfont(int line) {
  int fam = g.cfg.font < 3 ? g.cfg.font : 0;
  bool bold = line == 0 ? g.cfg.hours_bold : g.cfg.minutes_bold;
  uint32_t res = FONTS[fam][bold];
  VFont *v = &s_vf[line];
  if (v->res == res && v->data) return v->data;
  VFont *other = &s_vf[!line];
  bool shared = v->data && other->data == v->data;
  if (v->data && !shared) free(v->data);
  v->data = NULL;
  v->res = res;
  if (other->res == res && other->data) { v->data = other->data; return v->data; }
  ResHandle h = resource_get_handle(res);
  size_t n = resource_size(h);
  v->data = malloc(n);
  if (v->data) resource_load(h, v->data, n);
  return v->data;
}

void clock_deinit(void) {
  if (s_vf[0].data && s_vf[0].data != s_vf[1].data) free(s_vf[0].data);
  if (s_vf[1].data) free(s_vf[1].data);
  s_vf[0] = s_vf[1] = (VFont){ 0 };
}

static const uint8_t *glyph(const uint8_t *f, char ch) {
  int i = ch == ':' ? 10 : ch - '0';
  if (i < 0 || i > 10) return NULL;
  return f + u16(f + 5 + 2 * i);
}

// Scale, in 1/4096 px per font unit, that makes the digits h pixels tall.
static int32_t scale(const uint8_t *f, int h) { return (int32_t)h * 4096 / i16(f + 2); }

static int text_width(const uint8_t *f, const char *s, int h) {
  if (!f) return 0;
  int32_t k = scale(f, h), w = 0;
  for (; *s; s++) { const uint8_t *gl = glyph(f, *s); if (gl) w += i16(gl); }
  return w * k / 4096;
}

static GPoint s_pts[128];
static GColor s_hole;   // what the digits' holes are filled with: what's behind them

// Fill a string's outlines with its digits' tops on row `top`. Outer contours are filled in `col`
// first, then the holes in the background.
static void draw_text(GContext *ctx, const uint8_t *f, const char *s, int x, int top, int h, GColor col) {
  if (!f) return;
  int32_t k = scale(f, h);
  int base = top + h;
  graphics_context_set_antialiased(ctx, true);
  for (; *s; s++) {
    const uint8_t *gl = glyph(f, *s);
    if (!gl) continue;
    for (int pass = 0; pass < 2; pass++) {
      const uint8_t *p = gl + 3;
      for (int c = 0; c < gl[2]; c++) {
        int n = *p++;
        int32_t area = 0;
        for (int i = 0; i < n; i++) {
          int16_t x0 = i16(p + 4 * i), y0 = i16(p + 4 * i + 2);
          int j = (i + 1) % n;
          area += (int32_t)x0 * i16(p + 4 * j + 2) - (int32_t)i16(p + 4 * j) * y0;
        }
        bool hole = area > 0;   // counter-clockwise, y up
        if (hole == (pass == 1) && n <= 128) {
          for (int i = 0; i < n; i++)
            s_pts[i] = GPoint(x + i16(p + 4 * i) * k / 4096, base - i16(p + 4 * i + 2) * k / 4096);
          GPath path = { .num_points = n, .points = s_pts, .rotation = 0, .offset = GPointZero };
          graphics_context_set_fill_color(ctx, hole ? s_hole : col);
          gpath_draw_filled(ctx, &path);
        }
        p += 4 * n;
      }
    }
    x += i16(gl) * k / 4096;
  }
}

static bool is_24h(void) { return g.cfg.hours24 == 2 || (g.cfg.hours24 == 0 && clock_is_24h_style()); }

void clock_update(struct tm *t) {
  bool h24 = is_24h();
  strftime(s_hh, sizeof s_hh, h24 ? "%H" : "%I", t);
  if (!g.cfg.leading_zero && s_hh[0] == '0') memmove(s_hh, s_hh + 1, strlen(s_hh));
  strftime(s_mm, sizeof s_mm, "%M", t);
  s_ampm = (!h24 && g.cfg.ampm) ? (t->tm_hour < 12 ? "AM" : "PM") : "";
}

GColor clock_color(int line) {
  uint8_t c = line == 0 ? g.cfg.hour_color : g.cfg.minute_color;
  return c ? (GColor){ .argb = c } : ui_fg();
}

// With cards up, AM/PM sits at the very top, centred: the sides of the clock are for widgets.
#define AMPM_TOP (geo.round ? 4 : 2)   // the row its capitals start on

// Where each piece goes in a mode, as the digits' ink: [0] hours, [1] minutes, [2] the colon
// (header only). `h` is the digits' height.
typedef struct { GRect r[3]; int h; } Pose;

static Pose pose(int mode) {
  Pose p;
  const uint8_t *fh = vfont(0), *fm = vfont(1);
  if (mode == 0) {
    p.h = geo.round ? 86 : 84;
    int gap = 6;
    int right = geo.rail_x - 6;
    int wh = text_width(fh, s_hh, p.h), wm = text_width(fm, s_mm, p.h);
    int top = geo.center.y - 3 - p.h - gap / 2;
    int cx = geo.round ? 112 : geo.rail_x / 2;
    int xh = g.cfg.align ? cx - wh / 2 : right - wh;
    int xm = g.cfg.align ? cx - wm / 2 : right - wm;
    p.r[0] = GRect(xh, top, wh, p.h);
    p.r[1] = GRect(xm, top + p.h + gap, wm, p.h);
    p.r[2] = GRect(xm, top + p.h + gap / 2, 0, 0);
  } else if (mode == 3) {
    // Calm: one line, as big as fits between the top of the glass and the card, beside the rail.
    int wa = s_ampm[0] ? 24 : 0;
    int top0 = geo.round ? 16 : 4, bottom0 = g.calm_top - (geo.round ? 10 : 8);
    int box = bottom0 - top0;
    int h = box * 4 / 5;
    if (h > 76) h = 76;
    int l = 4, r = geo.rail_x - 6, y0 = top0;
    for (;; h -= 2) {
      if (h < 28) h = 28;
      y0 = top0 + (box - h) * 2 / 3;   // nearer the card than the bezel, where the glass is wider
      if (geo.round) {
        int ra = geo.radius - 8, da = y0 - geo.center.y, db = y0 + h - geo.center.y;
        int ca = isqrt(ra * ra - da * da), cb = isqrt(ra * ra - db * db);
        int c = ca < cb ? ca : cb;
        l = geo.center.x - c;
        r = geo.center.x + c;
        int ga = geom_rail_left(y0, 6), gb = geom_rail_left(y0 + h, 6);
        if (ga < r) r = ga;
        if (gb < r) r = gb;
      }
      int w = text_width(fh, s_hh, h) + text_width(fm, ":", h) + text_width(fm, s_mm, h) + wa;
      if (w <= r - l || h <= 28) break;
    }
    p.h = h;
    int wh = text_width(fh, s_hh, h), wm = text_width(fm, s_mm, h), wc = text_width(fm, ":", h);
    int x = (l + r - wa) / 2 - (wh + wc + wm) / 2;
    p.r[0] = GRect(x, y0, wh, h);
    p.r[2] = GRect(x + wh, y0, wc, h);
    p.r[1] = GRect(x + wh + wc, y0, wm, h);
  } else {
    p.h = 28;
    int wh = text_width(fh, s_hh, p.h), wm = text_width(fm, s_mm, p.h), wc = text_width(fm, ":", p.h);
    int cx = geo.header.origin.x + geo.header.size.w / 2;
    int top = geo.header.origin.y + (geo.header.size.h - p.h) / 2;
    if (s_ampm[0]) top = AMPM_TOP + 10 + 3;   // under the AM/PM at the top of the glass
    int x = cx - (wh + wc + wm) / 2;
    p.r[0] = GRect(x, top, wh, p.h);
    p.r[2] = GRect(x + wh, top, wc, p.h);
    p.r[1] = GRect(x + wh + wc, top, wm, p.h);
  }
  return p;
}

static bool one_line(int mode) { return mode == 1 || mode == 3; }


static void draw_ampm(GContext *ctx, const Pose *p, bool header) {
  if (!s_ampm[0]) return;
  GFont f = fonts_get_system_font(header && p->h < 40 ? FONT_KEY_GOTHIC_14_BOLD : FONT_KEY_GOTHIC_18_BOLD);
  graphics_context_set_text_color(ctx, clock_color(1));
  if (header && p->h < 40) {   // the one-line header: over the middle of the clock, at the top of the glass
    int cx = (p->r[0].origin.x + p->r[1].origin.x + p->r[1].size.w) / 2;
    graphics_draw_text(ctx, s_ampm, f, GRect(cx - 20, AMPM_TOP - 4, 40, 18), GTextOverflowModeFill, GTextAlignmentCenter, NULL);
    return;
  }
  if (header) {   // the calm screen's big line: after the minutes, on their baseline
    GRect m = p->r[1];
    graphics_draw_text(ctx, s_ampm, f, GRect(m.origin.x + m.size.w + 3, m.origin.y + m.size.h - 18, 30, 22),
                       GTextOverflowModeFill, GTextAlignmentLeft, NULL);
    return;
  }
  // Left of the lines, centred on the gap between them, as TimeStyle has it.
  int left = p->r[0].origin.x < p->r[1].origin.x ? p->r[0].origin.x : p->r[1].origin.x;
  int y = p->r[1].origin.y - 3;
  graphics_draw_text(ctx, s_ampm, f, GRect(left - 10 - 40, y - 12, 40, 22), GTextOverflowModeFill,
                     GTextAlignmentRight, NULL);
}

static void draw_pose(GContext *ctx, const Pose *p, bool colon) {
  s_hole = ui_bg();
  draw_text(ctx, vfont(0), s_hh, p->r[0].origin.x, p->r[0].origin.y, p->h, clock_color(0));
  draw_text(ctx, vfont(1), s_mm, p->r[1].origin.x, p->r[1].origin.y, p->h, clock_color(1));
  if (colon) draw_text(ctx, vfont(1), ":", p->r[2].origin.x, p->r[2].origin.y, p->h, clock_color(1));
}

// The time inside the rail when a card fills the screen: hours over minutes, centred on c, in
// your typeface and weights, as big as the rail allows.
static void draw_in_rail(GContext *ctx, GPoint c, GColor col) {
  const uint8_t *fh = vfont(0), *fm = vfont(1);
  int room = geo.round ? 50 : geo.screen.size.w - geo.rail_x - 6;
  int h = 20, gap = 4;
  while (h > 12 && (text_width(fh, s_hh, h) > room || text_width(fm, s_mm, h) > room)) h -= 2;
  int wh = text_width(fh, s_hh, h), wm = text_width(fm, s_mm, h);
  s_hole = ui_rail();
  draw_text(ctx, fh, s_hh, c.x - wh / 2, c.y - gap / 2 - h, h, col);
  draw_text(ctx, fm, s_mm, c.x - wm / 2, c.y + gap / 2, h, col);
}

// Driving: the middle of the rail, between your widgets. Other full cards: the middle (round) or
// the top (rect), with the card's icons below.
static GPoint rail_spot(void) {
  int x = geo.rail_x + (geo.screen.size.w - geo.rail_x) / 2;
  if (nav_present()) return GPoint(x, geo.center.y + 2);
  return GPoint(x, geo.round ? geo.center.y : 28);
}

static GRect shift(GRect r, int dx, int dy) { return GRect(r.origin.x + dx, r.origin.y + dy, r.size.w, r.size.h); }

void clock_draw(GContext *ctx) {
  int to = g.time_mode, from = g.time_mode_from;
  bool moving = g.animating && from != to;
  GColor on_rail = ui_rail_text();
  if (!moving) {
    if (to == 2) { draw_in_rail(ctx, rail_spot(), on_rail); return; }
    Pose p = pose(to);
    draw_pose(ctx, &p, one_line(to));
    draw_ampm(ctx, &p, one_line(to));
    if (to == 1)   // the first two widgets ride beside the one-line clock, on the row above the cards
      widgets_header(ctx, p.r[0].origin.x, p.r[1].origin.x + p.r[1].size.w, geo.grid.origin.y - 2);
    return;
  }
  int32_t e = spring(g.t);
  bool late = g.t >= 350;   // the size changes partway through the move
  if (to == 2 || from == 2) {
    // Into or out of the rail: the whole time slides between there and its place.
    int other = to == 2 ? from : to;
    Pose p = pose(other);
    GPoint home = GPoint(p.r[0].origin.x + p.r[0].size.w / 2, p.r[0].origin.y);
    GPoint rail = rail_spot();
    GPoint at = anim_point(from == 2 ? rail : home, to == 2 ? rail : home, e);
    if ((to == 2) ? late : !late) { draw_in_rail(ctx, at, on_rail); return; }
    for (int i = 0; i < 3; i++) p.r[i] = shift(p.r[i], at.x - home.x, at.y - home.y);
    draw_pose(ctx, &p, one_line(other));
    return;
  }
  // Between two lines and the header: hours and minutes each fly to their new place, and the
  // digits grow or shrink on the way.
  Pose a = pose(from), b = pose(to), m;
  m.h = a.h + (b.h - a.h) * e / 1000;
  for (int i = 0; i < 3; i++) {
    GPoint o = anim_point(a.r[i].origin, b.r[i].origin, e);
    m.r[i] = GRect(o.x, o.y, 0, m.h);
  }
  draw_pose(ctx, &m, late ? one_line(to) : one_line(from));
}
