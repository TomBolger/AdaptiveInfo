#include "common.h"

// The time. With no cards it is two big lines, hours over minutes, in the chosen typeface, weight
// and colours. With cards it rises to one line across the top in the same typeface; with a
// full-screen card it tucks into the rail.
//
// Fonts are digits-only resources. Pebble's font generator puts the baseline at the font's pixel
// size, so a digit's ink starts size * (1 - yMax/em) below the text box: `top` holds that in
// thousandths of the size, and the digits are `ink` thousandths tall.

typedef struct {
  uint32_t big[2], small[2];   // [light, bold]
  uint8_t big_px, small_px;
  uint16_t top, ink;
} Family;

static const Family FAMILIES[] = {
  { { RESOURCE_ID_CLOCK_LECO_LIGHT_108, RESOURCE_ID_CLOCK_LECO_REGULAR_108 },
    { RESOURCE_ID_CLOCK_LECO_LIGHT_40, RESOURCE_ID_CLOCK_LECO_REGULAR_40 }, 108, 40, 300, 700 },
  { { RESOURCE_ID_CLOCK_SANS_MEDIUM_98, RESOURCE_ID_CLOCK_SANS_BOLD_98 },
    { RESOURCE_ID_CLOCK_SANS_MEDIUM_40, RESOURCE_ID_CLOCK_SANS_BOLD_40 }, 98, 40, 287, 713 },
  { { RESOURCE_ID_CLOCK_SERIF_REGULAR_108, RESOURCE_ID_CLOCK_SERIF_BOLD_108 },
    { RESOURCE_ID_CLOCK_SERIF_REGULAR_44, RESOURCE_ID_CLOCK_SERIF_BOLD_44 }, 108, 44, 357, 643 },
};
#define NUM_FAMILIES (sizeof FAMILIES / sizeof FAMILIES[0])

// Loaded fonts: [big, small][hours, minutes]
static GFont s_font[2][2];
static uint32_t s_font_res[2][2];
static char s_hh[4], s_mm[4];

static const Family *fam(void) { return &FAMILIES[g.cfg.font < NUM_FAMILIES ? g.cfg.font : 0]; }

static GFont load(int sz, int line, uint32_t res) {
  if (s_font_res[sz][line] == res) return s_font[sz][line];
  // Another slot may already hold it (hours and minutes in the same weight).
  GFont f = NULL;
  for (int a = 0; a < 2 && !f; a++)
    for (int b = 0; b < 2 && !f; b++)
      if (s_font_res[a][b] == res) f = s_font[a][b];
  GFont old = s_font[sz][line];
  uint32_t old_res = s_font_res[sz][line];
  s_font[sz][line] = f ? f : fonts_load_custom_font(resource_get_handle(res));
  s_font_res[sz][line] = res;
  // Unload the old font once nothing else uses it.
  bool used = false;
  for (int a = 0; a < 2; a++)
    for (int b = 0; b < 2; b++)
      if (s_font_res[a][b] == old_res) used = true;
  if (old && !used) fonts_unload_custom_font(old);
  return s_font[sz][line];
}

static GFont font(int sz, int line) {
  const Family *f = fam();
  bool bold = line == 0 ? g.cfg.hours_bold : g.cfg.minutes_bold;
  return load(sz, line, sz == 0 ? f->big[bold] : f->small[bold]);
}

void clock_deinit(void) {
  for (int a = 0; a < 2; a++)
    for (int b = 0; b < 2; b++) {
      if (!s_font[a][b]) continue;
      GFont f = s_font[a][b];
      for (int c = 0; c < 2; c++)
        for (int d = 0; d < 2; d++)
          if (s_font[c][d] == f) { s_font[c][d] = NULL; s_font_res[c][d] = 0; }
      fonts_unload_custom_font(f);
    }
}

void clock_update(struct tm *t) {
  strftime(s_hh, sizeof s_hh, clock_is_24h_style() ? "%H" : "%I", t);
  if (!g.cfg.leading_zero && s_hh[0] == '0') memmove(s_hh, s_hh + 1, strlen(s_hh));
  strftime(s_mm, sizeof s_mm, "%M", t);
}

GColor clock_color(int line) {
  uint8_t c = line == 0 ? g.cfg.hour_color : g.cfg.minute_color;
  return c ? (GColor){ .argb = c } : ui_fg();
}

static int width(const char *s, GFont f) {
  return graphics_text_layout_get_content_size(s, f, GRect(0, 0, 300, 200), GTextOverflowModeFill,
                                               GTextAlignmentLeft).w;
}

// Where each piece's ink box goes in a mode: [0] hours, [1] minutes, [2] the colon (header only).
// Rects are ink boxes: the digits' visible top and height.
typedef struct { GRect r[3]; int sz; } Pose;

static Pose pose(int mode) {
  Pose p = { .sz = mode == 0 ? 0 : 1 };
  const Family *f = fam();
  int px = mode == 0 ? f->big_px : f->small_px;
  int ink = px * f->ink / 1000;
  GFont fh = font(p.sz, 0), fm = font(p.sz, 1);
  int wh = width(s_hh, fh), wm = width(s_mm, fm);
  if (mode == 0) {
    int gap = geo.round ? 12 : 14;
    int cx = geo.round ? 108 : geo.rail_x / 2;
    int top = geo.center.y - (ink * 2 + gap) / 2;
    p.r[0] = GRect(cx - wh / 2, top, wh, ink);
    p.r[1] = GRect(cx - wm / 2, top + ink + gap, wm, ink);
    p.r[2] = GRect(cx, top + ink + gap / 2, 0, 0);
  } else {
    int wc = width(":", fm);
    int cx = geo.header.origin.x + geo.header.size.w / 2;
    int top = geo.header.origin.y + (geo.header.size.h - ink) / 2;
    int x = cx - (wh + wc + wm) / 2;
    p.r[0] = GRect(x, top, wh, ink);
    p.r[2] = GRect(x + wh, top, wc, ink);
    p.r[1] = GRect(x + wh + wc, top, wm, ink);
  }
  return p;
}

static void piece(GContext *ctx, const char *s, GFont f, int px, GRect ink, GColor c) {
  int top = px * fam()->top / 1000;
  graphics_context_set_text_color(ctx, c);
  graphics_draw_text(ctx, s, f, GRect(ink.origin.x - 4, ink.origin.y - top, ink.size.w + 12, px + 20),
                     GTextOverflowModeFill, GTextAlignmentLeft, NULL);
}

static void draw_pose(GContext *ctx, int sz, GRect r[3], bool colon) {
  const Family *f = fam();
  int px = sz == 0 ? f->big_px : f->small_px;
  piece(ctx, s_hh, font(sz, 0), px, r[0], clock_color(0));
  piece(ctx, s_mm, font(sz, 1), px, r[1], clock_color(1));
  if (colon) piece(ctx, ":", font(sz, 1), px, r[2], clock_color(1));
}

// The time inside the rail, two small lines, when a card fills the screen.
static void draw_in_rail(GContext *ctx, GPoint c, GColor col) {
  GFont f = fonts_get_system_font(FONT_KEY_LECO_20_BOLD_NUMBERS);
  graphics_context_set_text_color(ctx, col);
  graphics_draw_text(ctx, s_hh, f, GRect(c.x - 40, c.y - 26, 80, 24), GTextOverflowModeFill, GTextAlignmentCenter, NULL);
  graphics_draw_text(ctx, s_mm, f, GRect(c.x - 40, c.y - 1, 80, 24), GTextOverflowModeFill, GTextAlignmentCenter, NULL);
}

static GPoint rail_spot(void) {
  int x = geo.rail_x + (geo.screen.size.w - geo.rail_x) / 2;
  return GPoint(x, geo.round ? geo.center.y : 28);
}

static GRect shift(GRect r, int dx, int dy) { return GRect(r.origin.x + dx, r.origin.y + dy, r.size.w, r.size.h); }

static GRect lerp(GRect a, GRect b, int32_t e) {
  GPoint p = anim_point(a.origin, b.origin, e);
  return GRect(p.x, p.y, a.size.w + (b.size.w - a.size.w) * e / 1000, a.size.h);
}

void clock_draw(GContext *ctx) {
  int to = g.time_mode, from = g.time_mode_from;
  bool moving = g.animating && from != to;
  GColor on_rail = ui_rail_text();
  if (!moving) {
    if (to == 2) { draw_in_rail(ctx, rail_spot(), on_rail); return; }
    Pose p = pose(to);
    draw_pose(ctx, p.sz, p.r, to == 1);
    return;
  }
  int32_t e = spring(g.t);
  bool late = g.t >= 350;        // the pieces take their new size partway through the move
  if (to == 2 || from == 2) {
    // Into or out of the rail: the whole time slides between there and its place.
    int other = to == 2 ? from : to;
    Pose p = pose(other);
    GPoint home = GPoint(p.r[0].origin.x + p.r[0].size.w / 2, p.r[0].origin.y);
    GPoint rail = rail_spot();
    GPoint at = anim_point(from == 2 ? rail : home, to == 2 ? rail : home, e);
    bool in_rail = (to == 2) ? late : !late;
    if (in_rail) { draw_in_rail(ctx, at, on_rail); return; }
    GRect r[3];
    for (int i = 0; i < 3; i++) r[i] = shift(p.r[i], at.x - home.x, at.y - home.y);
    draw_pose(ctx, p.sz, r, other == 1);
    return;
  }
  // Between two lines and the header: hours and minutes each fly to their new place.
  Pose a = pose(from), b = pose(to);
  GRect r[3];
  for (int i = 0; i < 3; i++) r[i] = lerp(a.r[i], b.r[i], e);
  draw_pose(ctx, late ? b.sz : a.sz, r, late ? to == 1 : from == 1);
}

