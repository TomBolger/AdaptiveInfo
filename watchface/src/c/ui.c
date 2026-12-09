#include "common.h"

static Window *s_window;
static Layer *s_canvas;
static char s_time[8], s_hh[4], s_mm[4], s_date[24];

// ---- Colours --------------------------------------------------------------------
GColor ui_bg(void) { return g.cfg.theme ? GColorBlack : GColorWhite; }
GColor ui_fg(void) { return g.cfg.theme ? GColorWhite : GColorBlack; }

static uint8_t ch(uint8_t argb, int shift) { return (argb >> shift) & 3; }
static GColor rgb(int r, int g_, int b) { return (GColor){ .argb = 0xC0 | (r << 4) | (g_ << 2) | b }; }

static GColor card_title(GColor a) {
  int r = ch(a.argb, 4), gg = ch(a.argb, 2), b = ch(a.argb, 0);
  if (!g.cfg.theme) return rgb(r / 2, gg / 2, b / 2);
  return rgb((r + 4) / 2 > 3 ? 3 : (r + 4) / 2, (gg + 4) / 2 > 3 ? 3 : (gg + 4) / 2, (b + 4) / 2 > 3 ? 3 : (b + 4) / 2);
}

static GColor rail_color(void) { return color8(g.rail_color); }

// ---- Text helpers ------------------------------------------------------------------
static void text(GContext *ctx, const char *s, const char *font, GRect r, GTextAlignment al, GColor c) {
  graphics_context_set_text_color(ctx, c);
  graphics_draw_text(ctx, s, fonts_get_system_font(font), r, GTextOverflowModeTrailingEllipsis, al, NULL);
}

// Copy the n-th line ('\n' separated) of src, split at '\t' into left/right.
static bool item_at(const char *src, int n, char *left, int ll, char *right, int rl) {
  const char *p = src;
  for (int i = 0; i < n && p; i++) { p = strchr(p, '\n'); if (p) p++; }
  if (!p || !*p) return false;
  const char *end = strchr(p, '\n');
  if (!end) end = p + strlen(p);
  const char *tab = memchr(p, '\t', end - p);
  const char *lend = tab ? tab : end;
  int n1 = lend - p; if (n1 >= ll) n1 = ll - 1;
  memcpy(left, p, n1); left[n1] = 0;
  right[0] = 0;
  if (tab) { int n2 = end - tab - 1; if (n2 >= rl) n2 = rl - 1; if (n2 > 0) { memcpy(right, tab + 1, n2); right[n2] = 0; } }
  return true;
}

// ---- Time --------------------------------------------------------------------------
static void update_time_strings(void) {
  time_t now = time(NULL);
  struct tm *t = localtime(&now);
  strftime(s_time, sizeof s_time, clock_is_24h_style() ? "%H:%M" : "%I:%M", t);
  if (!clock_is_24h_style() && s_time[0] == '0') memmove(s_time, s_time + 1, strlen(s_time));
  strftime(s_hh, sizeof s_hh, clock_is_24h_style() ? "%H" : "%I", t);
  if (!clock_is_24h_style() && s_hh[0] == '0') memmove(s_hh, s_hh + 1, strlen(s_hh));
  strftime(s_mm, sizeof s_mm, "%M", t);
  strftime(s_date, sizeof s_date, "%a %b %e", t);
  for (char *c = s_date; *c; c++) if (*c >= 'a' && *c <= 'z') *c -= 32;
}

typedef struct { GPoint center; const char *font; } TimeAnchor;

static TimeAnchor time_anchor(int mode) {
  TimeAnchor a;
  if (mode == 1) {
    a.center = GPoint(geo.header.origin.x + geo.header.size.w / 2, geo.header.origin.y + geo.header.size.h / 2);
    a.font = FONT_KEY_LECO_32_BOLD_NUMBERS;
  } else if (mode == 2) {
    int x = geo.rail_x + (geo.screen.size.w - geo.rail_x) / 2;   // the middle of the mandorla
    a.center = GPoint(x, geo.round ? geo.center.y : 28);
    a.font = FONT_KEY_LECO_20_BOLD_NUMBERS;
  } else {
    int left = geo.round ? geo.screen.size.w * 14 / 260 : 0;
    a.center = GPoint((left + geo.rail_x) / 2, geo.center.y - (g.cfg.show_date ? 12 : 0));
    GSize sz = graphics_text_layout_get_content_size(s_time, fonts_get_system_font(FONT_KEY_LECO_60_NUMBERS_AM_PM),
                                                     GRect(0, 0, 400, 100), GTextOverflowModeFill, GTextAlignmentLeft);
    a.font = sz.w <= geo.rail_x - left - 10 ? FONT_KEY_LECO_60_NUMBERS_AM_PM : FONT_KEY_LECO_42_NUMBERS;
  }
  return a;
}

static void draw_time_at(GContext *ctx, GPoint c, const char *font, int mode, GColor col) {
  GFont f = fonts_get_system_font(font);
  if (mode == 2) {
    GRect r1 = GRect(c.x - 40, c.y - 26, 80, 24);
    GRect r2 = GRect(c.x - 40, c.y - 1, 80, 24);
    graphics_context_set_text_color(ctx, col);
    graphics_draw_text(ctx, s_hh, f, r1, GTextOverflowModeFill, GTextAlignmentCenter, NULL);
    graphics_draw_text(ctx, s_mm, f, r2, GTextOverflowModeFill, GTextAlignmentCenter, NULL);
    return;
  }
  GSize sz = graphics_text_layout_get_content_size(s_time, f, GRect(0, 0, 400, 100), GTextOverflowModeFill, GTextAlignmentLeft);
  int h = sz.h;
  GRect r = GRect(c.x - sz.w / 2 - 4, c.y - h / 2 - h / 5, sz.w + 8, h + 8);
  graphics_context_set_text_color(ctx, col);
  graphics_draw_text(ctx, s_time, f, r, GTextOverflowModeFill, GTextAlignmentCenter, NULL);
}

static void draw_time(GContext *ctx) {
  int32_t e = g.animating ? spring(g.t) : 1000;
  TimeAnchor to = time_anchor(g.time_mode);
  GColor col = g.time_mode == 2 ? GColorWhite : ui_fg();
  if (g.animating && g.time_mode_from != g.time_mode) {
    TimeAnchor from = time_anchor(g.time_mode_from);
    GPoint p = anim_point(from.center, to.center, e);
    bool early = g.t < 350;
    int mode = early ? g.time_mode_from : g.time_mode;
    GColor c = (mode == 2) ? GColorWhite : ui_fg();
    draw_time_at(ctx, p, early ? from.font : to.font, mode, c);
  } else {
    draw_time_at(ctx, to.center, to.font, g.time_mode, col);
  }
  if (g.time_mode == 0 && g.cfg.show_date && !(g.animating && g.time_mode_from != 0)) {
    GRect r = GRect(to.center.x - 80, to.center.y + 30, 160, 24);
    text(ctx, s_date, FONT_KEY_GOTHIC_18_BOLD, r, GTextAlignmentCenter, ui_fg());
  }
}

// ---- Shapes ------------------------------------------------------------------------------
#define STROKE 2
#define PAD 6      // content inset from a card's outline
#define DISC_R 15  // icon disc radius

// A card's outline and fill. Round: row by row, as the Weather app draws its round cards, the
// outline 2px across at the straight top and bottom and 2px in from each arc on the sides.
// Rect: the Weather app's 8px-corner rounded rectangle.
void ui_card_shape(GContext *ctx, GRect rc, GColor fill, GColor stroke) {
  if (!geo.round) {
    graphics_context_set_fill_color(ctx, stroke);
    graphics_fill_rect(ctx, rc, 8, GCornersAll);
    graphics_context_set_fill_color(ctx, fill);
    graphics_fill_rect(ctx, grect_inset(rc, GEdgeInsets(STROKE)), 8 - STROKE, GCornersAll);
    return;
  }
  int y0 = rc.origin.y < 0 ? 0 : rc.origin.y;
  int y1 = rc.origin.y + rc.size.h;
  if (y1 > geo.screen.size.h) y1 = geo.screen.size.h;
  for (int y = y0; y < y1; y++) {
    int16_t l0, r0, l2, r2;
    if (!geom_span(rc, y, 0, &l0, &r0)) continue;
    bool rail = y < rc.origin.y + STROKE || y >= rc.origin.y + rc.size.h - STROKE ||
                !geom_span(rc, y, STROKE, &l2, &r2);
    graphics_context_set_fill_color(ctx, stroke);
    if (rail) {
      graphics_fill_rect(ctx, GRect(l0, y, r0 - l0 + 1, 1), 0, GCornerNone);
      continue;
    }
    graphics_fill_rect(ctx, GRect(l0, y, l2 - l0, 1), 0, GCornerNone);
    graphics_fill_rect(ctx, GRect(r2 + 1, y, r0 - r2, 1), 0, GCornerNone);
    graphics_context_set_fill_color(ctx, fill);
    graphics_fill_rect(ctx, GRect(l2, y, r2 - l2 + 1, 1), 0, GCornerNone);
  }
}

// Paint the background over whatever was drawn in a card's box outside its shape.
static void mask_shape(GContext *ctx, GRect rc) {
  if (!geo.round) return;
  graphics_context_set_fill_color(ctx, ui_bg());
  int x1 = rc.origin.x + rc.size.w;
  for (int y = rc.origin.y < 0 ? 0 : rc.origin.y; y < rc.origin.y + rc.size.h && y < geo.screen.size.h; y++) {
    int16_t l, r;
    if (!geom_span(rc, y, 0, &l, &r)) {
      graphics_fill_rect(ctx, GRect(rc.origin.x, y, rc.size.w, 1), 0, GCornerNone);
      continue;
    }
    if (l > rc.origin.x) graphics_fill_rect(ctx, GRect(rc.origin.x, y, l - rc.origin.x, 1), 0, GCornerNone);
    if (r + 1 < x1) graphics_fill_rect(ctx, GRect(r + 1, y, x1 - r - 1, 1), 0, GCornerNone);
  }
}

// The Weather app's dotted rule, across a card at row y.
static void dotted_rule(GContext *ctx, GRect rc, int y) {
  GRect c = geom_content(rc, y, 2, PAD);
  graphics_context_set_fill_color(ctx, ui_fg());
  for (int x = c.origin.x; x + 2 <= c.origin.x + c.size.w; x += 4)
    graphics_fill_rect(ctx, GRect(x, y, 2, 2), 0, GCornerNone);
}

// ---- Map ---------------------------------------------------------------------------
static bool clip_line(GRect r, int *x0, int *y0, int *x1, int *y1) {
  int xmin = r.origin.x, ymin = r.origin.y, xmax = r.origin.x + r.size.w - 1, ymax = r.origin.y + r.size.h - 1;
  for (int iter = 0; iter < 6; iter++) {
    int c0 = (*x0 < xmin) | ((*x0 > xmax) << 1) | ((*y0 < ymin) << 2) | ((*y0 > ymax) << 3);
    int c1 = (*x1 < xmin) | ((*x1 > xmax) << 1) | ((*y1 < ymin) << 2) | ((*y1 > ymax) << 3);
    if (!(c0 | c1)) return true;
    if (c0 & c1) return false;
    int c = c0 ? c0 : c1, x = 0, y = 0;
    if (c & 8) { x = *x0 + (*x1 - *x0) * (ymax - *y0) / (*y1 - *y0); y = ymax; }
    else if (c & 4) { x = *x0 + (*x1 - *x0) * (ymin - *y0) / (*y1 - *y0); y = ymin; }
    else if (c & 2) { y = *y0 + (*y1 - *y0) * (xmax - *x0) / (*x1 - *x0); x = xmax; }
    else { y = *y0 + (*y1 - *y0) * (xmin - *x0) / (*x1 - *x0); x = xmin; }
    if (c == c0) { *x0 = x; *y0 = y; } else { *x1 = x; *y1 = y; }
  }
  return false;
}

static void map_style(GContext *ctx, int st) {
  bool dark = g.cfg.theme;
  GColor c; int w = 1;
  switch (st) {
    case MS_ROAD_MINOR: c = dark ? GColorDarkGray : GColorWhite; w = 2; break;
    case MS_ROAD_MAJOR: c = dark ? GColorLightGray : GColorIcterine; w = 3; break;
    case MS_HIGHWAY: c = GColorChromeYellow; w = 4; break;
    case MS_PATH: c = dark ? GColorDarkGray : GColorWindsorTan; w = 1; break;
    case MS_PISTE_EASY: c = GColorIslamicGreen; w = 2; break;
    case MS_PISTE_MID: c = GColorBlue; w = 2; break;
    case MS_PISTE_HARD: c = GColorRed; w = 2; break;
    case MS_PISTE_EXPERT: c = dark ? GColorWhite : GColorBlack; w = 2; break;
    case MS_LIFT: c = dark ? GColorLightGray : GColorDarkGray; w = 1; break;
    case MS_ROUTE: c = GColorFolly; w = 4; break;
    case MS_TRAIL: c = GColorVividViolet; w = 3; break;
    case MS_WATER: c = GColorPictonBlue; w = 2; break;
    default: c = GColorDarkGray; break;
  }
  graphics_context_set_stroke_color(ctx, c);
  graphics_context_set_stroke_width(ctx, w);
}

// A label on a pill of the card's colour, as map labels are.
static void pill(GContext *ctx, const char *s, GRect box, GColor fill, bool center) {
  GFont f = fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD);
  GSize sz = graphics_text_layout_get_content_size(s, f, GRect(0, 0, box.size.w - 12, 18),
                                                   GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft);
  int w = sz.w + 12;
  int x = center ? box.origin.x + (box.size.w - w) / 2 : box.origin.x;
  graphics_context_set_fill_color(ctx, fill);
  graphics_fill_rect(ctx, GRect(x, box.origin.y, w, 20), 9, GCornersAll);
  text(ctx, s, FONT_KEY_GOTHIC_14_BOLD, GRect(x + 6, box.origin.y + 1, sz.w + 2, 18), GTextAlignmentLeft, GColorWhite);
}

static void draw_map(GContext *ctx, GRect rc, const Card *c, bool full) {
  bool snow = false;
  for (int i = 0; i + 1 < g.map_len;) {
    int st = g.map[i], n = g.map[i + 1];
    if (st >= MS_PISTE_EASY && st <= MS_LIFT) { snow = true; break; }
    i += 2 + n * 2;
  }
  GColor bg = g.cfg.theme ? (snow ? GColorOxfordBlue : GColorBlack) : (snow ? GColorWhite : GColorLightGray);
  GRect clip = grect_crop(rc, 0);
  if (clip.origin.x < 0) { clip.size.w += clip.origin.x; clip.origin.x = 0; }
  if (clip.origin.x + clip.size.w > geo.screen.size.w) clip.size.w = geo.screen.size.w - clip.origin.x;
  if (clip.size.w <= 0) return;
  graphics_context_set_fill_color(ctx, bg);
  graphics_fill_rect(ctx, clip, 0, GCornerNone);
  // Full screen, the map is centred on the watch; in a card, on the card's shape.
  GRect body = full ? geo.screen : geom_content(rc, rc.origin.y, rc.size.h, 0);
  int S = body.size.w > rc.size.h ? body.size.w : rc.size.h;
  int cx = body.origin.x + body.size.w / 2;
  int cy = rc.origin.y + rc.size.h / 2;
  graphics_context_set_antialiased(ctx, true);
  for (int pass = 0; pass < 2; pass++) {   // majors, routes and lifts over minors
    for (int i = 0; i + 1 < g.map_len;) {
      int st = g.map[i], n = g.map[i + 1];
      const uint8_t *p = &g.map[i + 2];
      i += 2 + n * 2;
      if (i > g.map_len) break;
      bool top = st == MS_ROAD_MAJOR || st == MS_HIGHWAY || st == MS_ROUTE || st == MS_TRAIL || st == MS_LIFT;
      if (top != (pass == 1)) continue;
      map_style(ctx, st);
      for (int k = 0; k + 1 < n; k++) {
        int x0 = cx + ((int)p[k * 2] - 128) * S / 256, y0 = cy + ((int)p[k * 2 + 1] - 128) * S / 256;
        int x1 = cx + ((int)p[k * 2 + 2] - 128) * S / 256, y1 = cy + ((int)p[k * 2 + 3] - 128) * S / 256;
        if (clip_line(clip, &x0, &y0, &x1, &y1)) graphics_draw_line(ctx, GPoint(x0, y0), GPoint(x1, y1));
      }
    }
  }
  // You are here: the heading as an arrow, else a dot.
  GColor accent = color8(c->color);
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_circle(ctx, GPoint(cx, cy), 8);
  graphics_context_set_fill_color(ctx, accent);
  if (c->value >= 0) {
    int32_t a = DEG_TO_TRIGANGLE(c->value);
    GPoint pts[3];
    int rr[3] = { 9, 6, 6 };
    int32_t ang[3] = { a, a + TRIG_MAX_ANGLE * 140 / 360, a - TRIG_MAX_ANGLE * 140 / 360 };
    for (int k = 0; k < 3; k++)
      pts[k] = GPoint(cx + rr[k] * sin_lookup(ang[k]) / TRIG_MAX_RATIO, cy - rr[k] * cos_lookup(ang[k]) / TRIG_MAX_RATIO);
    GPath path = { .num_points = 3, .points = pts, .rotation = 0, .offset = GPointZero };
    gpath_draw_filled(ctx, &path);
  } else {
    graphics_fill_circle(ctx, GPoint(cx, cy), 5);
  }
  if (!full) {
    mask_shape(ctx, rc);
    // The outline only: the map is the fill.
    if (geo.round) {
      for (int y = rc.origin.y < 0 ? 0 : rc.origin.y; y < rc.origin.y + rc.size.h; y++) {
        int16_t l0, r0, l2, r2;
        if (!geom_span(rc, y, 0, &l0, &r0)) continue;
        graphics_context_set_fill_color(ctx, ui_fg());
        if (y < rc.origin.y + STROKE || y >= rc.origin.y + rc.size.h - STROKE || !geom_span(rc, y, STROKE, &l2, &r2)) {
          graphics_fill_rect(ctx, GRect(l0, y, r0 - l0 + 1, 1), 0, GCornerNone);
        } else {
          graphics_fill_rect(ctx, GRect(l0, y, l2 - l0, 1), 0, GCornerNone);
          graphics_fill_rect(ctx, GRect(r2 + 1, y, r0 - r2, 1), 0, GCornerNone);
        }
      }
    } else {
      graphics_context_set_stroke_color(ctx, ui_fg());
      graphics_context_set_stroke_width(ctx, STROKE);
      graphics_draw_round_rect(ctx, grect_inset(rc, GEdgeInsets(1)), 7);
    }
  }
  if (c->title[0]) {
    GRect box = full ? geom_content(geo.screen, geo.round ? 34 : 6, 20, 4)
                     : geom_content(rc, rc.origin.y + STROKE + 3, 20, 2);
    pill(ctx, c->title, box, accent, full && geo.round);
  }
  if (c->body[0] && full) {
    int y = geo.screen.size.h - (geo.round ? 56 : 28);
    GRect b = geom_content(geo.screen, y, 22, 4);
    graphics_context_set_fill_color(ctx, ui_bg());
    graphics_fill_rect(ctx, b, 6, GCornersAll);
    text(ctx, c->body, FONT_KEY_GOTHIC_18_BOLD, GRect(b.origin.x + 4, b.origin.y - 3, b.size.w - 8, 22), GTextAlignmentCenter, ui_fg());
  }
}

// ---- Cards ---------------------------------------------------------------------------
// Text whose glyphs' tops land on row y: Gothic draws its caps a few rows below its box's top.
static int font_dy(const char *font) {
  if (!strcmp(font, FONT_KEY_GOTHIC_14) || !strcmp(font, FONT_KEY_GOTHIC_14_BOLD)) return 4;
  if (!strcmp(font, FONT_KEY_GOTHIC_18) || !strcmp(font, FONT_KEY_GOTHIC_18_BOLD)) return 6;
  if (!strcmp(font, FONT_KEY_GOTHIC_24_BOLD)) return 8;
  return 10;
}
static int font_h(const char *font) {
  if (!strcmp(font, FONT_KEY_GOTHIC_14) || !strcmp(font, FONT_KEY_GOTHIC_14_BOLD)) return 10;
  if (!strcmp(font, FONT_KEY_GOTHIC_18) || !strcmp(font, FONT_KEY_GOTHIC_18_BOLD)) return 13;
  if (!strcmp(font, FONT_KEY_GOTHIC_24_BOLD)) return 17;
  return 20;
}

// One line of text in a card, its glyphs from row y, fitted to the card's shape at those rows.
// Returns the row below it.
static int line(GContext *ctx, GRect rc, int y, const char *s, const char *font, GTextAlignment al,
                GColor col, int x_from) {
  int h = font_h(font);
  GRect c = geom_content(rc, y, h, PAD);
  if (x_from > c.origin.x) { c.size.w -= x_from - c.origin.x; c.origin.x = x_from; }
  if (c.size.w > 4)
    text(ctx, s, font, GRect(c.origin.x, y - font_dy(font), c.size.w, h + font_dy(font) + 6), al, col);
  return y + h;
}

// Wrapped text from row y down to `bottom`, a line at a time so each fits the shape.
static void para(GContext *ctx, GRect rc, int y, int bottom, const char *s, const char *font, GColor col) {
  int h = font_h(font), lh = h + 6;
  GFont f = fonts_get_system_font(font);
  char buf[BODY_LEN];
  const char *p = s;
  while (*p && y + h <= bottom) {
    GRect c = geom_content(rc, y, h, PAD);
    // Longest run of words that fits this line's width.
    int n = strlen(p), best = 0;
    for (int i = 1; i <= n; i++) {
      if (p[i] != ' ' && p[i] != 0 && p[i] != '\n') continue;
      if (i >= (int)sizeof buf) break;
      memcpy(buf, p, i); buf[i] = 0;
      GSize sz = graphics_text_layout_get_content_size(buf, f, GRect(0, 0, 400, 40), GTextOverflowModeFill, GTextAlignmentLeft);
      if (sz.w > c.size.w && best) break;
      best = i;
      if (p[i] == '\n') break;
    }
    if (!best) best = n < (int)sizeof buf - 1 ? n : (int)sizeof buf - 1;
    bool last = y + h + lh > bottom;
    int len = last ? (n < (int)sizeof buf - 1 ? n : (int)sizeof buf - 1) : best;
    memcpy(buf, p, len); buf[len] = 0;
    text(ctx, buf, font, GRect(c.origin.x, y - font_dy(font), c.size.w, lh + 4), GTextAlignmentLeft, col);
    p += best;
    while (*p == ' ' || *p == '\n') p++;
    y += lh;
    if (last) break;
  }
}

// Icon disc and title across the top of a card. Returns the row below it.
static int header(GContext *ctx, GRect rc, const Card *c, GColor accent, GColor tc, int y) {
  GRect row = geom_content(rc, y, DISC_R * 2, PAD);
  int x = row.origin.x;
  if (c->icon) {
    icon_disc(ctx, c->icon, GPoint(x + DISC_R, y + DISC_R), DISC_R, accent);
    x += DISC_R * 2 + 5;
  }
  if (c->title[0]) line(ctx, rc, y + DISC_R - 6, c->title, FONT_KEY_GOTHIC_18_BOLD, GTextAlignmentLeft, tc, x);
  return y + DISC_R * 2;
}

static void metric(GContext *ctx, GRect box, const char *label, const char *value, const char *vfont,
                   GColor fg, GColor tc, GTextAlignment al) {
  int vh = font_h(vfont);
  text(ctx, value, vfont, GRect(box.origin.x, box.origin.y - font_dy(vfont), box.size.w, vh + font_dy(vfont) + 6), al, fg);
  text(ctx, label, FONT_KEY_GOTHIC_14, GRect(box.origin.x, box.origin.y + vh + 4 - font_dy(FONT_KEY_GOTHIC_14), box.size.w, 18), al, tc);
}

static void draw_card(GContext *ctx, Card *c) {
  GRect rc = anim_rect(c, g.t);
  bool full = c->size == SZ_FULL;
  GColor accent = color8(c->color);
  if (c->phase == PH_EXIT && g.animating) {   // speed lines trail a card as it zips away
    graphics_context_set_stroke_color(ctx, accent);
    graphics_context_set_stroke_width(ctx, 2);
    int len = 12 + 60 * g.t / 1000;
    for (int k = 1; k <= 3; k++) {
      int y = rc.origin.y + rc.size.h * k / 4;
      GRect span = geom_content(rc, y, 1, 0);
      int x = span.origin.x + span.size.w + 4 + (k == 2 ? 6 : 0);
      graphics_draw_line(ctx, GPoint(x, y), GPoint(x + len - (k == 2 ? 10 : 0), y));
    }
  }
  if (c->kind == KIND_MAP) { draw_map(ctx, rc, c, full); return; }

  GColor fg = ui_fg(), tc = card_title(accent);
  ui_card_shape(ctx, rc, ui_bg(), fg);
  if (rc.size.h < 24 || rc.size.w < 24) return;   // still stretching out of the rail
  int top = rc.origin.y + STROKE + 4, bottom = rc.origin.y + rc.size.h - STROKE - 4;
  if (full && geo.round) { top = 34; bottom = geo.screen.size.h - 30; }
  char left[40], right[40];
  int sz = c->size;
  bool narrow = sz == SZ_T || sz == SZ_Q || sz == SZ_V3 || sz == SZ_V4;
  int mid = (top + bottom) / 2;

  // One-row cards: disc, then the line or two beside it.
  if (sz == SZ_T || sz == SZ_S) {
    GRect row = geom_content(rc, mid - DISC_R, DISC_R * 2, PAD);
    int x = row.origin.x;
    if (c->icon) { icon_disc(ctx, c->icon, GPoint(x + DISC_R, mid), DISC_R, accent); x += DISC_R * 2 + 5; }
    if (c->kind == KIND_METRICS && sz == SZ_S) {
      GRect span = geom_content(rc, mid - 14, 30, PAD);
      int w = (span.origin.x + span.size.w - x) / 2;
      for (int k = 0; k < 2; k++)
        if (item_at(c->items, k, left, sizeof left, right, sizeof right))
          metric(ctx, GRect(x + k * w, mid - 14, w - 2, 30), left, right, FONT_KEY_GOTHIC_18_BOLD, fg, tc, GTextAlignmentLeft);
      return;
    }
    const char *a = c->title, *b = c->body;
    if (c->kind != KIND_TEXT && item_at(c->items, 0, left, sizeof left, right, sizeof right)) {
      if (c->kind == KIND_METRICS) { a = left; b = right; }
      else { b = left; }
    }
    if (sz == SZ_T || !a[0]) {
      line(ctx, rc, mid - 7, b[0] ? b : a, FONT_KEY_GOTHIC_18_BOLD, GTextAlignmentLeft, fg, x);
    } else {
      line(ctx, rc, mid - 13, a, FONT_KEY_GOTHIC_14_BOLD, GTextAlignmentLeft, tc, x);
      if (c->kind == KIND_LIST && right[0]) {
        // The item's value on the right, its name in what is left of the row.
        GRect span = geom_content(rc, mid + 2, 13, PAD);
        GSize rs = graphics_text_layout_get_content_size(right, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                                                         GRect(0, 0, span.size.w / 2, 22), GTextOverflowModeTrailingEllipsis, GTextAlignmentRight);
        int rx = span.origin.x + span.size.w - rs.w - 1;
        text(ctx, right, FONT_KEY_GOTHIC_18_BOLD, GRect(rx, mid + 2 - 6, rs.w + 2, 24), GTextAlignmentRight, tc);
        if (rx - 4 > x) text(ctx, b, FONT_KEY_GOTHIC_18_BOLD, GRect(x, mid + 2 - 6, rx - 4 - x, 24), GTextAlignmentLeft, fg);
      } else {
        line(ctx, rc, mid + 2, b, FONT_KEY_GOTHIC_18_BOLD, GTextAlignmentLeft, fg, x);
      }
    }
    return;
  }

  // Quadrant: disc on top, a big value, its label.
  if (sz == SZ_Q && c->kind != KIND_LIST) {
    const char *val = c->body, *lab = c->title;
    if (c->kind == KIND_METRICS && item_at(c->items, 0, left, sizeof left, right, sizeof right)) { val = right; lab = left; }
    GRect row = geom_content(rc, top, DISC_R * 2, PAD);
    if (c->icon) icon_disc(ctx, c->icon, GPoint(row.origin.x + row.size.w / 2, top + DISC_R), DISC_R, accent);
    int y = line(ctx, rc, top + DISC_R * 2 + 6, val, FONT_KEY_GOTHIC_24_BOLD, GTextAlignmentCenter, fg, 0);
    para(ctx, rc, y + 6, bottom, lab, FONT_KEY_GOTHIC_14, tc);
    return;
  }

  // Metrics, two or more rows: a grid of values (a column, in a strip).
  if (c->kind == KIND_METRICS) {
    int y = top;
    if (sz != SZ_M && (c->icon || c->title[0])) { y = header(ctx, rc, c, accent, tc, top) + 4; dotted_rule(ctx, rc, y); y += 6; }
    const char *vf = (sz == SZ_L || full) ? FONT_KEY_GOTHIC_24_BOLD : FONT_KEY_GOTHIC_18_BOLD;
    int cols = narrow ? 1 : 2, rows = narrow ? 4 : 2;
    int rh = (bottom - y) / rows;
    if (narrow && rh > 38) rh = 38;
    for (int k = 0; k < cols * rows; k++) {
      int ry = y + (k / cols) * rh;
      if (ry + font_h(vf) + 14 > bottom + 2) break;
      if (!item_at(c->items, k, left, sizeof left, right, sizeof right)) break;
      GRect span = geom_content(rc, ry, font_h(vf) + 14, PAD);
      int w = span.size.w / cols;
      metric(ctx, GRect(span.origin.x + (k % cols) * w, ry, w - 2, rh), left, right, vf, fg, tc, GTextAlignmentLeft);
    }
    return;
  }

  // Text and lists: header, the Weather app's dotted rule, then the body.
  int y = header(ctx, rc, c, accent, tc, top) + 4;
  dotted_rule(ctx, rc, y);
  y += 7;
  if (c->kind == KIND_TEXT) {
    const char *font = (full || sz == SZ_L) ? FONT_KEY_GOTHIC_18_BOLD : FONT_KEY_GOTHIC_18;
    para(ctx, rc, y, bottom, c->body, font, fg);
    return;
  }
  for (int k = 0; k < 8; k++) {
    if (!item_at(c->items, k, left, sizeof left, right, sizeof right)) break;
    if (narrow) {
      if (y + 30 > bottom) break;
      line(ctx, rc, y, left, FONT_KEY_GOTHIC_14, GTextAlignmentLeft, tc, 0);
      line(ctx, rc, y + 13, right, FONT_KEY_GOTHIC_18_BOLD, GTextAlignmentLeft, fg, 0);
      y += 34;
    } else {
      if (y + 13 > bottom) break;
      GRect span = geom_content(rc, y, 13, PAD);
      GSize rs = graphics_text_layout_get_content_size(right, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                                                       GRect(0, 0, span.size.w / 2, 22), GTextOverflowModeTrailingEllipsis, GTextAlignmentRight);
      text(ctx, right, FONT_KEY_GOTHIC_18_BOLD, GRect(span.origin.x + span.size.w - rs.w - 1, y - 6, rs.w + 2, 24), GTextAlignmentRight, tc);
      text(ctx, left, FONT_KEY_GOTHIC_18, GRect(span.origin.x, y - 6, span.size.w - rs.w - 6, 24), GTextAlignmentLeft, fg);
      y += 21;
    }
  }
}

// ---- Rail ------------------------------------------------------------------------------
static void draw_rail(GContext *ctx) {
  graphics_context_set_fill_color(ctx, rail_color());
  if (geo.round) graphics_fill_circle(ctx, geo.rail_c, geo.rail_r);
  else graphics_fill_rect(ctx, GRect(geo.rail_x, 0, geo.screen.size.w - geo.rail_x, geo.screen.size.h), 0, GCornerNone);
  bool any = false;
  int32_t e = g.animating ? spring(g.t) : 1000;
  for (int i = 0; i < MAX_SLOTS; i++) {
    Card *c = &g.cards[i];
    if (!c->used || !c->icon) continue;
    if (c->phase == PH_EXIT) {
      if (g.animating && g.t < 300) icon_draw(ctx, c->icon, c->rail_from);
      continue;
    }
    any = true;
    icon_draw(ctx, c->icon, anim_point(c->rail_from, c->rail_to, e));
  }
  if (!any && g.time_mode == 0) {
    // Idle complications: the weather and the watch's battery.
    int n = g.wx_icon ? 2 : 1, k = 0;
    if (g.wx_icon) {
      GPoint p = geom_rail_point(k++, n, false);
      icon_draw(ctx, g.wx_icon, GPoint(p.x, p.y - 9));
      text(ctx, g.wx_text, FONT_KEY_GOTHIC_14_BOLD, GRect(p.x - 26, p.y + 2, 52, 18), GTextAlignmentCenter, GColorWhite);
    }
    GPoint p = geom_rail_point(k, n, false);
    icon_draw(ctx, ICON_BATTERY, GPoint(p.x, p.y - 9));
    char pct[8];
    snprintf(pct, sizeof pct, "%d%%", battery_state_service_peek().charge_percent);
    text(ctx, pct, FONT_KEY_GOTHIC_14_BOLD, GRect(p.x - 26, p.y + 2, 52, 18), GTextAlignmentCenter, GColorWhite);
  }
}

// ---- Canvas -------------------------------------------------------------------------------
static void canvas_update(Layer *layer, GContext *ctx) {
  graphics_context_set_fill_color(ctx, ui_bg());
  graphics_fill_rect(ctx, layer_get_bounds(layer), 0, GCornerNone);
  graphics_context_set_antialiased(ctx, true);
  // exiting cards first so live ones sit on top
  for (int pass = 0; pass < 2; pass++)
    for (int i = 0; i < MAX_SLOTS; i++) {
      Card *c = &g.cards[i];
      if (!c->used || ((c->phase == PH_EXIT) != (pass == 0))) continue;
      draw_card(ctx, c);
    }
  draw_rail(ctx);
  draw_time(ctx);
  menu_draw(ctx);
}

void ui_dirty(void) { if (s_canvas) layer_mark_dirty(s_canvas); }

// ---- Layout diff --------------------------------------------------------------------------
static Card *find_live(uint8_t id) {
  for (int i = 0; i < MAX_SLOTS; i++)
    if (g.cards[i].used && g.cards[i].phase != PH_EXIT && g.cards[i].id == id) return &g.cards[i];
  return NULL;
}

static Card *alloc_slot(void) {
  for (int i = 0; i < MAX_SLOTS; i++) if (!g.cards[i].used) return &g.cards[i];
  return NULL;
}

static bool same_content(const Card *a, const Card *b) {
  return a->kind == b->kind && a->value == b->value && a->icon == b->icon && a->color == b->color &&
         !strcmp(a->title, b->title) && !strcmp(a->body, b->body) && !strcmp(a->items, b->items);
}

static GPoint rail_enter_from(GPoint to) {
  return geo.round ? GPoint(to.x + 40, to.y) : GPoint(to.x + 40, to.y);
}

static void exit_all_but(bool keep[MAX_SLOTS]) {
  for (int i = 0; i < MAX_SLOTS; i++) {
    Card *c = &g.cards[i];
    if (c->used && c->phase != PH_EXIT && !keep[i]) { c->phase = PH_EXIT; c->from = c->to; }
  }
}

void ui_apply_layout(void) {
  if (g.dismissed && g.pending_ctx == g.dismissed_ctx) return;   // stay quiet until restored
  g.dismissed = false;
  anim_snapshot();
  bool keep[MAX_SLOTS] = { false };
  bool full = false;
  int icons = 0;
  for (int k = 0; k < g.pending_count; k++) {
    if (g.pending[k].size == SZ_FULL) full = true;
    if (g.pending[k].icon) icons++;
  }
  int icon_i = 0;
  for (int k = 0; k < g.pending_count; k++) {
    Card *p = &g.pending[k];
    GRect rect = geom_card_rect(p->size, p->col, p->row);
    GPoint rail = geom_rail_point(icon_i, icons, full);
    if (p->icon) icon_i++;
    Card *c = find_live(p->id);
    if (c) {
      bool moved = !grect_equal(&c->to, &rect);
      bool changed = !same_content(c, p) || c->size != p->size;
      GRect from = c->to;
      GPoint rfrom = c->rail_to;
      *c = *p;
      c->used = true;
      c->from = from;
      c->to = rect;
      c->rail_from = rfrom;
      c->rail_to = rail;
      c->phase = moved ? PH_MOVE : (changed ? PH_REFRESH : PH_STATIC);
      if (c->phase == PH_REFRESH) c->from = grect_inset(rect, GEdgeInsets(rect.size.h / 10, rect.size.w / 14));
    } else {
      c = alloc_slot();
      if (!c) continue;
      *c = *p;
      c->used = true;
      c->phase = PH_ENTER;
      c->to = rect;
      // Cards emerge from the rail and stretch into place.
      c->from = GRect(geo.rail_x - 6, rect.origin.y, 6, rect.size.h);
      if (p->size == SZ_FULL) c->from = GRect(geo.rail_x - 10, 0, 10, geo.screen.size.h);
      c->rail_to = rail;
      c->rail_from = rail_enter_from(rail);
    }
    keep[c - g.cards] = true;
  }
  exit_all_but(keep);
  g.ctx = g.pending_ctx;
  g.rail_color = g.pending_rail_color;
  g.time_mode_from = g.time_mode;
  g.time_mode = full ? 2 : (g.pending_count > 0 ? 1 : 0);
  anim_start();
}

void ui_dismiss_all(void) {
  anim_snapshot();
  bool keep[MAX_SLOTS] = { false };
  exit_all_but(keep);
  g.dismissed = true;
  g.dismissed_ctx = g.ctx;
  g.time_mode_from = g.time_mode;
  g.time_mode = 0;
  anim_start();
}

void ui_restore(void) {
  g.dismissed = false;
  ui_apply_layout();
}

bool ui_has_cards(void) {
  for (int i = 0; i < MAX_SLOTS; i++) if (g.cards[i].used && g.cards[i].phase != PH_EXIT) return true;
  return false;
}

// ---- Lifecycle ----------------------------------------------------------------------------
static void tick(struct tm *t, TimeUnits changed) {
  update_time_strings();
  ui_dirty();
  comm_send_heartbeat();
}

void ui_init(Window *w) {
  s_window = w;
  Layer *root = window_get_root_layer(w);
  GRect b = layer_get_bounds(root);
  geom_init(b);
  s_canvas = layer_create(b);
  layer_set_update_proc(s_canvas, canvas_update);
  layer_add_child(root, s_canvas);
  update_time_strings();
  tick_timer_service_subscribe(MINUTE_UNIT, tick);
}

void ui_deinit(void) {
  tick_timer_service_unsubscribe();
  icons_deinit();
  layer_destroy(s_canvas);
  s_canvas = NULL;
}
