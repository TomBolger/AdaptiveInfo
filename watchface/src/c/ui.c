#include "common.h"

static Window *s_window;
static Layer *s_canvas;

// ---- Colours --------------------------------------------------------------------
GColor ui_bg(void) { return (GColor){ .argb = g.cfg.bg_color ? g.cfg.bg_color : GColorWhiteARGB8 }; }
GColor ui_fg(void) { return contrast(ui_bg()); }
static bool dark(void) { return gcolor_equal(ui_fg(), GColorWhite); }
GColor ui_rail(void) { return g.cfg.rail_fixed ? (GColor){ .argb = g.cfg.rail_fixed } : color8(g.rail_color); }
GColor ui_rail_text(void) { return contrast(ui_rail()); }

static uint8_t ch(uint8_t argb, int shift) { return (argb >> shift) & 3; }
static GColor rgb(int r, int g_, int b) { return (GColor){ .argb = 0xC0 | (r << 4) | (g_ << 2) | b }; }

static GColor card_title(GColor a) {
  int r = ch(a.argb, 4), gg = ch(a.argb, 2), b = ch(a.argb, 0);
  if (!dark()) return rgb(r / 2, gg / 2, b / 2);
  return rgb((r + 4) / 2 > 3 ? 3 : (r + 4) / 2, (gg + 4) / 2 > 3 ? 3 : (gg + 4) / 2, (b + 4) / 2 > 3 ? 3 : (b + 4) / 2);
}


// ---- Lab trace ----------------------------------------------------------------------
// The layout lab's build (lab/build-render.sh defines LAB_TRACE) logs what each card's text
// needed and had, once per layout, so lab/check.js can hold src/pkjs/measure.js to the watch.
// The width of s on one line (src/pkjs/measure.js's width).
static int str_w(const char *s, const char *font) {
  return graphics_text_layout_get_content_size(s, fonts_get_system_font(font), GRect(0, 0, 3000, 40), GTextOverflowModeFill, GTextAlignmentLeft).w;
}
#ifdef LAB_TRACE
static bool s_tr, s_tr_armed;
static int s_tr_id;
#define TRACE(...) do { if (s_tr) APP_LOG(APP_LOG_LEVEL_INFO, __VA_ARGS__); } while (0)
#define tr_w str_w
#else
#define TRACE(...) do {} while (0)
#endif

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

// Span of a card's shape at row y, k px in from its outline: geom_span, with the rect cards'
// rounded corners.
static bool shape_span(GRect rc, int y, int k, int16_t *l, int16_t *r) {
  if (geo.round) return geom_span(rc, y, k, l, r);
  int top = rc.origin.y + k, bot = rc.origin.y + rc.size.h - 1 - k;
  if (y < top || y > bot) return false;
  int rad = 8 - k, dy = 0;
  if (rad < 0) rad = 0;
  if (y < top + rad) dy = top + rad - y; else if (y > bot - rad) dy = y - (bot - rad);
  int in = dy ? rad - isqrt(rad * rad - dy * dy) : 0;
  *l = rc.origin.x + k + in;
  *r = rc.origin.x + rc.size.w - 1 - k - in;
  return *r >= *l;
}

// For a card whose content was drawn edge to edge (the driving view): the background over
// everything outside its shape, then its outline on top, so it reads as a card like the others.
void ui_card_frame(GContext *ctx, GRect rc) {
  GColor bg = ui_bg(), fg = ui_fg();
  int w = geo.screen.size.w;
  for (int y = 0; y < geo.screen.size.h; y++) {
    int16_t l0, r0, l2, r2;
    if (!shape_span(rc, y, 0, &l0, &r0)) {
      graphics_context_set_fill_color(ctx, bg);
      graphics_fill_rect(ctx, GRect(0, y, w, 1), 0, GCornerNone);
      continue;
    }
    graphics_context_set_fill_color(ctx, bg);
    if (l0 > 0) graphics_fill_rect(ctx, GRect(0, y, l0, 1), 0, GCornerNone);
    if (r0 + 1 < w) graphics_fill_rect(ctx, GRect(r0 + 1, y, w - r0 - 1, 1), 0, GCornerNone);
    graphics_context_set_fill_color(ctx, fg);
    if (!shape_span(rc, y, STROKE, &l2, &r2)) {
      graphics_fill_rect(ctx, GRect(l0, y, r0 - l0 + 1, 1), 0, GCornerNone);
      continue;
    }
    graphics_fill_rect(ctx, GRect(l0, y, l2 - l0, 1), 0, GCornerNone);
    graphics_fill_rect(ctx, GRect(r2 + 1, y, r0 - r2, 1), 0, GCornerNone);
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
  bool dark_ = dark();
  GColor c; int w = 1;
  switch (st) {
    case MS_ROAD_MINOR: c = dark_ ? GColorDarkGray : GColorWhite; w = 2; break;
    case MS_ROAD_MAJOR: c = dark_ ? GColorLightGray : GColorIcterine; w = 3; break;
    case MS_HIGHWAY: c = GColorChromeYellow; w = 4; break;
    case MS_PATH: c = dark_ ? GColorDarkGray : GColorWindsorTan; w = 1; break;
    case MS_PISTE_EASY: c = GColorIslamicGreen; w = 2; break;
    case MS_PISTE_MID: c = GColorBlue; w = 2; break;
    case MS_PISTE_HARD: c = GColorRed; w = 2; break;
    case MS_PISTE_EXPERT: c = dark_ ? GColorWhite : GColorBlack; w = 2; break;
    case MS_LIFT: c = dark_ ? GColorLightGray : GColorDarkGray; w = 1; break;
    case MS_ROUTE: c = GColorFolly; w = 4; break;
    case MS_TRAIL: c = GColorVividViolet; w = 3; break;
    case MS_WATER: c = GColorPictonBlue; w = 2; break;
    case MS_TRAFFIC_OK: c = dark_ ? GColorGreen : GColorIslamicGreen; w = 4; break;
    case MS_TRAFFIC_SLOW: c = GColorChromeYellow; w = 4; break;
    case MS_TRAFFIC_JAM: c = GColorRed; w = 4; break;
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

// The phone's polylines (a 256-unit square) drawn S pixels across, centred on (cx, cy).
void ui_map_lines(GContext *ctx, GRect clip, int cx, int cy, int S) {
  for (int pass = 0; pass < 2; pass++) {   // majors, routes and lifts over minors
    for (int i = 0; i + 1 < g.map_len;) {
      int st = g.map[i], n = g.map[i + 1];
      const uint8_t *p = &g.map[i + 2];
      i += 2 + n * 2;
      if (i > g.map_len) break;
      bool top = st == MS_ROAD_MAJOR || st == MS_HIGHWAY || st == MS_ROUTE || st == MS_TRAIL || st == MS_LIFT || st >= MS_TRAFFIC_OK;
      if (top != (pass == 1)) continue;
      map_style(ctx, st);
      for (int k = 0; k + 1 < n; k++) {
        int x0 = cx + ((int)p[k * 2] - 128) * S / 256, y0 = cy + ((int)p[k * 2 + 1] - 128) * S / 256;
        int x1 = cx + ((int)p[k * 2 + 2] - 128) * S / 256, y1 = cy + ((int)p[k * 2 + 3] - 128) * S / 256;
        if (clip_line(clip, &x0, &y0, &x1, &y1)) graphics_draw_line(ctx, GPoint(x0, y0), GPoint(x1, y1));
      }
    }
  }
}

// A map card's edge: the background over what spilled outside its shape, then the outline only
// (the map is the fill).
static void map_outline(GContext *ctx, GRect rc) {
  mask_shape(ctx, rc);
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

// The trip card. Its words go where the route's shape leaves room: an east-west route gets the
// long band between a pill across the top (where, when to leave) and one across the bottom (how
// long, traffic); anything squarer or north-south gets those as two-line boxes down the left, and
// the route the tall space to their right. The route is fitted to whichever space draws it
// bigger, its ends kept clear of the words, and the phone is told that space so Google's picture
// is cut to match.
#define TRIP_END_R 7      // the destination marker's radius: the route's ends stay this far inside
#define TRIP_LINE 14      // a line of GOTHIC_14_BOLD in a two-line box
#define TRIP_BOX_H (2 * TRIP_LINE + 5)

// "School · leave 8:05" -> "School", "leave 8:05" (at the last " · "); no dot: all in a.
static void split_dot(const char *s, char *a, char *b, int n) {
  const char *dot = NULL;
  for (const char *p = s; *p; p++) if (p[0] == ' ' && (uint8_t)p[1] == 0xC2 && (uint8_t)p[2] == 0xB7 && p[3] == ' ') dot = p;
  if (!dot) { snprintf(a, n, "%s", s); b[0] = 0; return; }
  int k = dot - s < n - 1 ? dot - s : n - 1;
  memcpy(a, s, k);
  a[k] = 0;
  snprintf(b, n, "%s", dot + 4);
}

static int text_w(const char *s) {
  if (!s[0]) return 0;
  return graphics_text_layout_get_content_size(s, fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD), GRect(0, 0, 200, 18),
                                               GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft).w;
}

// A two-line box (one line if b is empty) at the left of rows y.., in fill. Returns its right edge.
static int trip_box(GContext *ctx, GRect rc, int y, const char *a, const char *b, GColor fill, bool draw) {
  int lines = b[0] ? 2 : 1, h = lines == 2 ? TRIP_BOX_H : 20;
  GRect row = geom_content(rc, y, h, 2);
  int wa = text_w(a), wb = text_w(b), w = (wa > wb ? wa : wb) + 12;
  if (w > row.size.w) w = row.size.w;
  if (draw) {
    graphics_context_set_fill_color(ctx, fill);
    graphics_fill_rect(ctx, GRect(row.origin.x, y, w, h), 8, GCornersAll);
    text(ctx, a, FONT_KEY_GOTHIC_14_BOLD, GRect(row.origin.x + 6, y + 1, w - 10, 18), GTextAlignmentLeft, GColorWhite);
    if (lines == 2) text(ctx, b, FONT_KEY_GOTHIC_14_BOLD, GRect(row.origin.x + 6, y + 1 + TRIP_LINE, w - 10, 18), GTextAlignmentLeft, GColorWhite);
  }
  return row.origin.x + w;
}

static bool is_route(int st) { return st >= MS_TRAFFIC_OK && st <= MS_TRAFFIC_JAM; }

// The route's extent in map units (the phone sends it fitted to the 256 square); with all, the
// whole map's (an area map: every run and lift, and you).
static bool route_bounds(bool all, int *x0, int *y0, int *x1, int *y1) {
  *x0 = *y0 = 255; *x1 = *y1 = 0;
  bool any = false;
  for (int i = 0; i + 1 < g.map_len;) {
    int st = g.map[i], n = g.map[i + 1];
    const uint8_t *p = &g.map[i + 2];
    if (i + 2 + n * 2 > g.map_len) break;
    i += 2 + n * 2;
    if (!all && !is_route(st)) continue;
    for (int k = 0; k < n; k++) {
      int x = p[k * 2], y = p[k * 2 + 1];
      if (x < *x0) *x0 = x;
      if (x > *x1) *x1 = x;
      if (y < *y0) *y0 = y;
      if (y > *y1) *y1 = y;
      any = true;
    }
  }
  return any;
}

// How many 1/1024 pixels per map unit fit a w x h route into box.
static int fit_scale(GRect box, int w, int h) {
  if (box.size.w <= 0 || box.size.h <= 0) return 0;
  int sx = w > 0 ? box.size.w * 1024 / w : 1 << 20, sy = h > 0 ? box.size.h * 1024 / h : 1 << 20;
  return sx < sy ? sx : sy;
}

// The right edge of a one-line pill's box at rows y.. (as pill() draws it).
static int pill_right(GRect rc, int y, const char *s) {
  GRect row = geom_content(rc, y, 20, 2);
  int w = text_w(s) + 12;
  return row.origin.x + (w < row.size.w ? w : row.size.w);
}

// Words at the card's left: rows y..y+h-1, out to x = right (0: none).
typedef struct { int y, h, right; } Words;

// The biggest the route (w x h map units) can be drawn in the card clear of its two blocks of
// words, its ends inside by the marker. Tries every few rows top and bottom: on round the card
// narrows away from the middle, so a shorter box is often wider. Returns the box; *scale as
// fit_scale.
static GRect best_room(GRect rc, int w, int h, const Words *words, int *scale) {
  GRect best = GRectZero;
  int bs = 0, lo = rc.origin.y + STROKE, hi = rc.origin.y + rc.size.h - STROKE, m = TRIP_END_R + 1;
  for (int y0 = lo; y0 < hi; y0 += 3) {
    for (int y1 = hi; y1 - y0 > 2 * m + 6; y1 -= 3) {
      GRect row = geom_content(rc, y0, y1 - y0, 0);
      int l = row.origin.x, r = row.origin.x + row.size.w;
      for (int i = 0; i < 2; i++) {
        const Words *wd = &words[i];
        if (wd->right > 0 && wd->y < y1 && wd->y + wd->h > y0 && wd->right + 2 > l) l = wd->right + 2;
      }
      GRect cand = grect_inset(GRect(l, y0, r - l, y1 - y0), GEdgeInsets(m));
      int sc = fit_scale(cand, w, h);
      if (sc > bs) { bs = sc; best = cand; }
    }
  }
  *scale = bs;
  return best;
}

static uint32_t s_area_sent, s_frame_sent;
static void send_area(void *ctx) { comm_send_area((int)s_area_sent, (int)s_frame_sent); }

// Also an area map (value -4: a ski area's runs and lifts, all of it in the card, and you on it).
static void draw_trip(GContext *ctx, GRect rc, const Card *c) {
  bool area = c->value == -4;
  GColor accent = color8(c->color);
  char t1[TITLE_LEN], t2[TITLE_LEN], b1[BODY_LEN], b2[BODY_LEN];
  split_dot(c->title, t1, t2, sizeof t1);
  split_dot(c->body, b1, b2, sizeof b1);
  int top = rc.origin.y + STROKE + 3, bottom = rc.origin.y + rc.size.h - STROKE - 3;
  int bx0, by0, bx1, by1;
  bool have = route_bounds(area, &bx0, &by0, &bx1, &by1);
  int bw = bx1 - bx0, bh = by1 - by0;
  // The words either way: one-line pills across the top and bottom, or two-line boxes.
  int h2t = t2[0] ? TRIP_BOX_H : 20, h2b = b2[0] ? TRIP_BOX_H : 20;
  // The search is a few thousand row measurements: done once per card, route and words, not on
  // every frame the face redraws.
  static struct { GRect rc; int bx0, by0, bx1, by1; uint32_t words; GRect box; int s; bool side; } memo;
  uint32_t words = area ? 2166136262u : 2166136261u;
  for (const char *q = c->title; *q; q++) words = (words ^ (uint8_t)*q) * 16777619u;
  for (const char *q = c->body; *q; q++) words = (words ^ (uint8_t)*q) * 16777619u;
  if (!have) words = 0;
  if (!grect_equal(&memo.rc, &rc) || memo.bx0 != bx0 || memo.by0 != by0 || memo.bx1 != bx1 || memo.by1 != by1 ||
      memo.words != words) {
    Words one[2] = {
      { top, 20, c->title[0] ? pill_right(rc, top, c->title) : 0 },
      { bottom - 20, 20, c->body[0] ? pill_right(rc, bottom - 20, c->body) : 0 } };
    Words two[2] = {
      { top, h2t, t1[0] ? trip_box(ctx, rc, top, t1, t2, accent, false) : 0 },
      { bottom - h2b, h2b, b1[0] ? trip_box(ctx, rc, bottom - h2b, b1, b2, GColorBlack, false) : 0 } };
    int s1 = 0, s2 = 0;
    GRect box1 = have ? best_room(rc, bw, bh, one, &s1) : GRectZero;
    GRect box2 = have ? best_room(rc, bw, bh, two, &s2) : GRectZero;
    memo.side = s2 > s1;   // whichever draws the route bigger
    memo.box = memo.side ? box2 : box1;
    memo.s = memo.side ? s2 : s1;
    memo.rc = rc; memo.bx0 = bx0; memo.by0 = by0; memo.bx1 = bx1; memo.by1 = by1; memo.words = words;
  }
  bool side = memo.side;
  GRect box = memo.box;
  int s = memo.s;
  uint32_t rect = (uint32_t)(box.origin.x - rc.origin.x) | (uint32_t)(box.origin.y - rc.origin.y) << 8 |
                  (uint32_t)box.size.w << 16 | (uint32_t)box.size.h << 24;
  uint32_t frame = (uint32_t)rc.size.w | (uint32_t)rc.size.h << 10;
  int key = (int)((((rect * 31u) + frame) * 2654435761u) >> 17) | 0x8000;
  // The map picture was cut for one box on this card. While the card keeps its size, the route
  // stays in that box even when the words change ("12 min" to "14 min" moves the best room a few
  // pixels): a new box would mean a new picture, and grey until it came.
  static struct { uint32_t rect, frame; int key; } pin;
  if (!area && have && g.img && g.img_id != key && g.img_id == pin.key && pin.frame == frame) {
    rect = pin.rect;
    key = pin.key;
    box = GRect(rc.origin.x + (int)(rect & 255), rc.origin.y + (int)(rect >> 8 & 255), (int)(rect >> 16 & 255), (int)(rect >> 24));
    s = fit_scale(box, bw, bh);
  }
  if (s > 4 * 1024) s = 4 * 1024;   // a route this short is a few units: don't blow it up past its detail
  int ox = box.origin.x + (box.size.w - bw * s / 1024) / 2, oy = box.origin.y + (box.size.h - bh * s / 1024) / 2;
#define TX(u) (ox + ((u) - bx0) * s / 1024)
#define TY(v) (oy + ((v) - by0) * s / 1024)

  // Tell the phone (once per change) where the route goes, in the card's own pixels.
  if (!area && have && box.size.w > 0 && box.size.h > 0 && (rect != s_area_sent || frame != s_frame_sent)) {
    s_area_sent = rect;
    s_frame_sent = frame;
    pin.rect = rect; pin.frame = frame; pin.key = key;
    app_timer_register(0, send_area, NULL);
  }

  GRect clip = rc;
  if (clip.origin.x < 0) { clip.size.w += clip.origin.x; clip.origin.x = 0; }
  if (clip.origin.x + clip.size.w > geo.screen.size.w) clip.size.w = geo.screen.size.w - clip.origin.x;
  if (clip.size.w <= 0) return;
  bool picture = !area && g.img && g.img_id == key;
  graphics_context_set_fill_color(ctx, area ? (dark() ? GColorOxfordBlue : GColorWhite) : dark() ? GColorBlack : GColorLightGray);
  graphics_fill_rect(ctx, clip, 0, GCornerNone);
  if (picture) {   // Google's map, cut by the phone to this card
    GSize is = gbitmap_get_bounds(g.img).size;
    int x0 = clip.origin.x, y0 = clip.origin.y > 0 ? clip.origin.y : 0;
    int x1 = rc.origin.x + is.w < clip.origin.x + clip.size.w ? rc.origin.x + is.w : clip.origin.x + clip.size.w;
    int y1 = rc.origin.y + is.h < clip.origin.y + clip.size.h ? rc.origin.y + is.h : clip.origin.y + clip.size.h;
    if (x1 > x0 && y1 > y0) {
      GBitmap *part = gbitmap_create_as_sub_bitmap(g.img, GRect(x0 - rc.origin.x, y0 - rc.origin.y, x1 - x0, y1 - y0));
      if (part) {
        graphics_context_set_compositing_mode(ctx, GCompOpAssign);
        graphics_draw_bitmap_in_rect(ctx, part, GRect(x0, y0, x1 - x0, y1 - y0));
        gbitmap_destroy(part);
      }
    }
  }
  // The route, by traffic, and its ends. An area map: its runs, the lifts over them, and you.
  graphics_context_set_antialiased(ctx, true);
  bool first = true, here = false;
  GPoint a = GPointZero, b = GPointZero, you = GPointZero;
  for (int pass = 0; area && have && pass < 2; pass++) {
    for (int i = 0; i + 1 < g.map_len;) {
      int st = g.map[i], n = g.map[i + 1];
      const uint8_t *p = &g.map[i + 2];
      if (i + 2 + n * 2 > g.map_len) break;
      i += 2 + n * 2;
      if (st == MS_HERE && n >= 1) { here = true; you = GPoint(TX(p[0]), TY(p[1])); continue; }
      if ((st == MS_LIFT) != (pass == 1)) continue;
      map_style(ctx, st);
      for (int k = 0; k + 1 < n; k++) {
        int x0 = TX(p[k * 2]), y0 = TY(p[k * 2 + 1]), x1 = TX(p[k * 2 + 2]), y1 = TY(p[k * 2 + 3]);
        if (clip_line(clip, &x0, &y0, &x1, &y1)) graphics_draw_line(ctx, GPoint(x0, y0), GPoint(x1, y1));
      }
    }
  }
  for (int i = 0; !area && have && i + 1 < g.map_len;) {
    int st = g.map[i], n = g.map[i + 1];
    const uint8_t *p = &g.map[i + 2];
    if (i + 2 + n * 2 > g.map_len) break;
    i += 2 + n * 2;
    if (!is_route(st) || n < 1) continue;
    map_style(ctx, st);
    for (int k = 0; k + 1 < n; k++) {
      int x0 = TX(p[k * 2]), y0 = TY(p[k * 2 + 1]), x1 = TX(p[k * 2 + 2]), y1 = TY(p[k * 2 + 3]);
      if (clip_line(clip, &x0, &y0, &x1, &y1)) graphics_draw_line(ctx, GPoint(x0, y0), GPoint(x1, y1));
    }
    if (first) a = GPoint(TX(p[0]), TY(p[1]));
    b = GPoint(TX(p[n * 2 - 2]), TY(p[n * 2 - 1]));
    first = false;
  }
#undef TX
#undef TY
  if (here) {
    graphics_context_set_fill_color(ctx, GColorWhite);
    graphics_fill_circle(ctx, you, 7);
    graphics_context_set_fill_color(ctx, accent);
    graphics_fill_circle(ctx, you, 5);
  }
  if (!first) {
    graphics_context_set_fill_color(ctx, GColorWhite);
    graphics_fill_circle(ctx, a, 5);
    graphics_context_set_fill_color(ctx, GColorBlack);
    graphics_fill_circle(ctx, a, 3);
    graphics_fill_circle(ctx, b, TRIP_END_R);
    graphics_context_set_fill_color(ctx, GColorWhite);
    graphics_fill_circle(ctx, b, 4);
    graphics_context_set_fill_color(ctx, accent);
    graphics_fill_circle(ctx, b, 2);
  }
  map_outline(ctx, rc);
  if (side) {
    trip_box(ctx, rc, top, t1, t2, accent, true);
    if (b1[0]) trip_box(ctx, rc, bottom - h2b, b1, b2, GColorBlack, true);
  } else {
    if (c->title[0]) pill(ctx, c->title, geom_content(rc, top, 20, 2), accent, false);
    if (c->body[0]) pill(ctx, c->body, geom_content(rc, bottom - 20, 20, 2), GColorBlack, false);
  }
}

static void draw_map(GContext *ctx, GRect rc, const Card *c, bool full) {
  if ((!full && (c->value == -2 || c->value == -3)) || c->value == -4) { draw_trip(ctx, rc, c); return; }
  bool snow = false;
  for (int i = 0; i + 1 < g.map_len;) {
    int st = g.map[i], n = g.map[i + 1];
    if (st >= MS_PISTE_EASY && st <= MS_LIFT) { snow = true; break; }
    i += 2 + n * 2;
  }
  GColor bg = dark() ? (snow ? GColorOxfordBlue : GColorBlack) : (snow ? GColorWhite : GColorLightGray);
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
  bool picture = c->value == -3 && g.img && !full;
  if (picture) {
    // Google's map picture, centred on the card's open area; the card's shape is masked after.
    // Only the part inside the card: a picture taller than a squeezed card must not spill into
    // its neighbours.
    GSize is = gbitmap_get_bounds(g.img).size;
    GRect at = GRect(cx - is.w / 2, cy - is.h / 2, is.w, is.h);
    int x0 = at.origin.x > clip.origin.x ? at.origin.x : clip.origin.x;
    int y0 = at.origin.y > clip.origin.y ? at.origin.y : clip.origin.y;
    int x1 = at.origin.x + is.w < clip.origin.x + clip.size.w ? at.origin.x + is.w : clip.origin.x + clip.size.w;
    int y1 = at.origin.y + is.h < clip.origin.y + clip.size.h ? at.origin.y + is.h : clip.origin.y + clip.size.h;
    if (x1 > x0 && y1 > y0) {
      GBitmap *part = gbitmap_create_as_sub_bitmap(g.img, GRect(x0 - at.origin.x, y0 - at.origin.y, x1 - x0, y1 - y0));
      if (part) {
        graphics_context_set_compositing_mode(ctx, GCompOpAssign);
        graphics_draw_bitmap_in_rect(ctx, part, GRect(x0, y0, x1 - x0, y1 - y0));
        gbitmap_destroy(part);
      }
    }
  }
  if (!picture) ui_map_lines(ctx, clip, cx, cy, S);
  GColor accent = color8(c->color);
  if (picture) {
    // Google drew the route and its ends.
  } else if (c->value == -2 || c->value == -3) {
    // Route overview: you at the start, a target at the end. No "you are here" in the middle.
    bool have = false;
    GPoint a = GPointZero, b = GPointZero;
    for (int i = 0; i + 1 < g.map_len;) {
      int st = g.map[i], n = g.map[i + 1];
      const uint8_t *p = &g.map[i + 2];
      if (i + 2 + n * 2 > g.map_len) break;
      i += 2 + n * 2;
      if (!is_route(st) || n < 1) continue;
      GPoint f = GPoint(cx + ((int)p[0] - 128) * S / 256, cy + ((int)p[1] - 128) * S / 256);
      GPoint l = GPoint(cx + ((int)p[n * 2 - 2] - 128) * S / 256, cy + ((int)p[n * 2 - 1] - 128) * S / 256);
      if (!have) a = f;
      b = l;
      have = true;
    }
    if (have) {
      graphics_context_set_fill_color(ctx, GColorWhite);
      graphics_fill_circle(ctx, a, 5);
      graphics_context_set_fill_color(ctx, GColorBlack);
      graphics_fill_circle(ctx, a, 3);
      graphics_fill_circle(ctx, b, 7);
      graphics_context_set_fill_color(ctx, GColorWhite);
      graphics_fill_circle(ctx, b, 4);
      graphics_context_set_fill_color(ctx, accent);
      graphics_fill_circle(ctx, b, 2);
    }
  } else {
  // You are here: the heading as an arrow, else a dot.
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
  }
  if (!full) map_outline(ctx, rc);
  if (c->title[0]) {
    GRect box = full ? geom_content(geo.screen, geo.round ? 34 : 6, 20, 4)
                     : geom_content(rc, rc.origin.y + STROKE + 3, 20, 2);
    pill(ctx, c->title, box, accent, full && geo.round);
  }
  if (c->body[0] && !full) {   // ETA and the like, on a dark pill across the bottom
    GRect box = geom_content(rc, rc.origin.y + rc.size.h - STROKE - 23, 20, 2);
    pill(ctx, c->body, box, GColorBlack, false);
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

// A picture down the margin (a calendar's timeline, an event's approach, the sun, the moon) takes
// this much from the words beside it while they're drawn (src/pkjs/measure.js's inset).
static int s_inset, s_rinset;   // and from the right end of a row (the sky in a one-row card)
static GRect tbox(GRect rc, int y, int h) {
  GRect c = geom_content(rc, y, h, PAD);
  c.origin.x += s_inset;
  c.size.w -= s_inset + s_rinset;
  if (c.size.w < 0) c.size.w = 0;
  return c;
}

// One line of text in a card, its glyphs from row y, fitted to the card's shape at those rows.
// Returns the row below it.
static int line(GContext *ctx, GRect rc, int y, const char *s, const char *font, GTextAlignment al,
                GColor col, int x_from) {
  int h = font_h(font);
  GRect c = tbox(rc, y, h);
  if (x_from > c.origin.x) { c.size.w -= x_from - c.origin.x; c.origin.x = x_from; }
  TRACE("LAB %d line %d %d %d", s_tr_id, y, tr_w(s, font), c.size.w);
  if (c.size.w > 4)
    text(ctx, s, font, GRect(c.origin.x, y - font_dy(font), c.size.w, h + font_dy(font) + 6), al, col);
  return y + h;
}

// ---- Scrolling --------------------------------------------------------------------------
// Text too long for its card glides up at reading speed (a one-line body glides sideways): it
// waits a moment at the start, scrolls, waits at the end, then glides back. Once when the cards
// change, then every few minutes. Rows outside the text's window are put back from a copy of the
// frame buffer, so a line can slide half out of view instead of popping. While every text is
// holding still (the waits at the start and end) no frames are drawn: one timer to the next move.
#define SCROLL_FRAME 50     // ms between frames while gliding
#define SCROLL_V 20         // px a second, up
#define SCROLL_VX 34        // px a second, sideways
#define HOLD_START 1600
#define HOLD_END 1800
#define BACK_FASTER 4       // gliding back is this much quicker
static uint32_t s_pass_at;          // when the current pass started (0: none)
static uint32_t s_pass_len;         // how long the slowest text needs (from the last frame)
static uint32_t s_frame_need;       // ... worked out as this frame's cards are drawn
static uint32_t s_frame_wait;       // ms until any text on this frame next moves
static uint32_t s_wait;             // ... from the last frame
static AppTimer *s_scroll_timer;
#define LIT_HOLD 500        // the wait at the start when the screen has just lit
static uint32_t s_hold_start = HOLD_START;

static uint32_t ms_now(void) {
  time_t t; uint16_t ms;
  time_ms(&t, &ms);
  return (uint32_t)t * 1000 + ms;
}

static void scroll_tick(void *ctx) {
  s_scroll_timer = NULL;
  if (!s_pass_at) return;
  if (!g.animating && ms_now() - s_pass_at > s_pass_len + SCROLL_FRAME) { s_pass_at = 0; ui_dirty(); return; }
  ui_dirty();
  uint32_t left = s_pass_len + SCROLL_FRAME + 1 - (ms_now() - s_pass_at);   // to the pass's end
  uint32_t wait = s_wait < left ? s_wait : left;
  if (g.animating || wait < SCROLL_FRAME) wait = SCROLL_FRAME;
  s_scroll_timer = app_timer_register(wait, scroll_tick, NULL);
}

static void scroll_start(void *ctx) {
  s_scroll_timer = NULL;
  s_pass_at = ms_now();
  s_pass_len = 0;
  ui_dirty();
  s_scroll_timer = app_timer_register(SCROLL_FRAME, scroll_tick, NULL);
}

// restart: a new layout starts over (after a pause); otherwise a pass under way carries on.
static void scroll_pass(int delay, bool restart) {
  if (!restart && (s_scroll_timer || s_pass_at)) return;
  s_hold_start = HOLD_START;
  if (s_scroll_timer) app_timer_cancel(s_scroll_timer);
  s_pass_at = 0;
  s_scroll_timer = app_timer_register(delay, scroll_start, NULL);
}

// The screen just lit (the back button, a flick of the wrist, a shake): text too long for its card
// scrolls now, while you're looking, starting sooner than the periodic pass. One under way goes on.
void ui_scroll_now(void) {
  if (s_scroll_timer || s_pass_at) return;
  s_hold_start = LIT_HOLD;
  s_scroll_timer = app_timer_register(150, scroll_start, NULL);
}

// How far (px) text that runs `over` px past its window has scrolled, now.
static int scroll_off(int over, int speed) {
  if (over <= 0) return 0;
  uint32_t run = (uint32_t)over * 1000 / speed, back = run / BACK_FASTER + 1;
  uint32_t need = s_hold_start + run + HOLD_END + back;
  if (need > s_frame_need) s_frame_need = need;
  if (!s_pass_at || g.animating) return 0;
  uint32_t t = ms_now() - s_pass_at;
#define WAIT(ms) do { if ((ms) < s_frame_wait) s_frame_wait = (ms); } while (0)
  if (t < s_hold_start) { WAIT(s_hold_start - t); return 0; }
  t -= s_hold_start;
  if (t < run) { WAIT(0); return (int)((uint32_t)over * t / run); }
  t -= run;
  if (t < HOLD_END) { WAIT(HOLD_END - t); return over; }
  t -= HOLD_END;
  if (t < back) { WAIT(0); int32_t k = 1000 - (int32_t)(t * 1000 / back); return over * k * k / 1000000; }   // eases in
#undef WAIT
  return 0;
}

// A copy of a rectangle of the frame buffer, to put back after drawing over it.
typedef struct { GRect r; uint8_t *buf; } Saved;

static bool fb_copy(GContext *ctx, Saved *sv, bool back) {
  GBitmap *fb = graphics_capture_frame_buffer(ctx);
  if (!fb) return false;
  GBitmapFormat fmt = gbitmap_get_format(fb);
  bool ok = fmt == GBitmapFormat8Bit || fmt == GBitmapFormat8BitCircular;
  for (int y = 0; ok && y < sv->r.size.h; y++) {
    GBitmapDataRowInfo ri = gbitmap_get_data_row_info(fb, sv->r.origin.y + y);
    int x0 = sv->r.origin.x > ri.min_x ? sv->r.origin.x : ri.min_x;
    int x1 = sv->r.origin.x + sv->r.size.w - 1 < ri.max_x ? sv->r.origin.x + sv->r.size.w - 1 : ri.max_x;
    if (x1 < x0) continue;
    uint8_t *row = sv->buf + y * sv->r.size.w + (x0 - sv->r.origin.x);
    if (back) memcpy(ri.data + x0, row, x1 - x0 + 1);
    else memcpy(row, ri.data + x0, x1 - x0 + 1);
  }
  graphics_release_frame_buffer(ctx, fb);
  return ok;
}

// Keeps a copy of r (clipped to the screen). Returns false if it couldn't (then don't draw over it).
static bool fb_save(GContext *ctx, GRect r, Saved *sv) {
  sv->buf = NULL;
  GRect scr = geo.screen;
  int x0 = r.origin.x < 0 ? 0 : r.origin.x, y0 = r.origin.y < 0 ? 0 : r.origin.y;
  int x1 = r.origin.x + r.size.w, y1 = r.origin.y + r.size.h;
  if (x1 > scr.size.w) x1 = scr.size.w;
  if (y1 > scr.size.h) y1 = scr.size.h;
  sv->r = GRect(x0, y0, x1 - x0, y1 - y0);
  if (sv->r.size.w <= 0 || sv->r.size.h <= 0) { sv->r.size = GSize(0, 0); return true; }
  sv->buf = malloc(sv->r.size.w * sv->r.size.h);
  if (!sv->buf) return false;
  if (!fb_copy(ctx, sv, false)) { free(sv->buf); sv->buf = NULL; return false; }
  return true;
}

static void fb_restore(GContext *ctx, Saved *sv) {
  if (!sv->buf) return;
  fb_copy(ctx, sv, true);
  free(sv->buf);
  sv->buf = NULL;
}

// Characters of p (whole words) that fit in width w; 0 if not even one word does.
static int fit(const char *p, GFont f, int w) {
  char buf[BODY_LEN];
  int n = strlen(p), best = 0;
  for (int i = 1; i <= n; i++) {
    if (p[i] != ' ' && p[i] != 0 && p[i] != '\n') continue;
    if (i >= (int)sizeof buf) break;
    memcpy(buf, p, i); buf[i] = 0;
    GSize sz = graphics_text_layout_get_content_size(buf, f, GRect(0, 0, 400, 40), GTextOverflowModeFill, GTextAlignmentLeft);
    if (sz.w > w && best) break;
    best = i;
    if (p[i] == '\n') break;
  }
  return best;
}

static const char *next_line(const char *p, GFont f, int w) {
  int n = fit(p, f, w);
  if (!n) n = strlen(p) < BODY_LEN - 1 ? (int)strlen(p) : BODY_LEN - 1;
  p += n;
  while (*p == ' ' || *p == '\n') p++;
  return p;
}

// Line breaks are worked out once and kept: gliding redraws the same text 20 times a second.
#define MAX_LINES 24
#define WROWS 64     // rows sampled across a gliding text's window
#define LAYOUTS 8
typedef struct { uint32_t key; uint8_t n; uint16_t at[MAX_LINES]; } Layout;
static Layout s_layouts[LAYOUTS];
static int s_layout_next;

static uint32_t hash_text(const char *s, uint32_t h) {
  while (*s) h = (h ^ (uint8_t)*s++) * 16777619u;
  return h;
}

// Line starts of s laid out at widths w[0..rows-1] (past the last row, at the last row's).
static const Layout *layout(const char *s, GFont f, const int16_t *w, int rows) {
  uint32_t key = hash_text(s, 2166136261u ^ (uint32_t)(uintptr_t)f);
  for (int r = 0; r < rows; r++) key = (key ^ (uint16_t)w[r]) * 16777619u;
  for (int i = 0; i < LAYOUTS; i++) if (s_layouts[i].key == key && s_layouts[i].n) return &s_layouts[i];
  Layout *L = &s_layouts[s_layout_next];
  s_layout_next = (s_layout_next + 1) % LAYOUTS;
  L->key = key; L->n = 0;
  for (const char *p = s; *p && L->n < MAX_LINES; L->n++) {
    L->at[L->n] = p - s;
    p = next_line(p, f, w[L->n < rows ? L->n : rows - 1]);
  }
  if (!L->n) { L->n = 1; L->at[0] = 0; }
  return L;
}

static void draw_span(GContext *ctx, const char *s, const Layout *L, int i, const char *font, GRect box, GColor col, bool rest) {
  char buf[BODY_LEN];
  int from = L->at[i], to = rest || i + 1 >= L->n ? (int)strlen(s) : L->at[i + 1];
  int len = to - from;
  if (len >= (int)sizeof buf) len = sizeof buf - 1;
  memcpy(buf, s + from, len); buf[len] = 0;
  text(ctx, buf, font, box, GTextAlignmentLeft, col);
}

// Wrapped text from row y down to `bottom`. Text that fits follows the card's shape a line at a
// time; text that doesn't is laid out at the narrowest row's width and glides.
static void para(GContext *ctx, GRect rc, int y, int bottom, const char *s, const char *font, GColor col) {
  int h = font_h(font), lh = h + 6, dy = font_dy(font);
  GFont f = fonts_get_system_font(font);
  int rows = 0;
  for (int yy = y; yy + h <= bottom; yy += lh) rows++;
  if (rows <= 0 || !*s) return;
  if (rows > MAX_LINES) rows = MAX_LINES;
  int16_t w[MAX_LINES];
  for (int r = 0; r < rows; r++) w[r] = tbox(rc, y + r * lh, h).size.w;
  const Layout *L = layout(s, f, w, rows);
  TRACE("LAB %d para %d %d %d", s_tr_id, y, L->n, rows);
  if (L->n <= rows) {
    for (int r = 0; r < L->n; r++) {
      GRect c = tbox(rc, y + r * lh, h);
      draw_span(ctx, s, L, r, font, GRect(c.origin.x, y + r * lh - dy, c.size.w, lh + 4), col, false);
    }
    return;
  }
  // Gliding: each line gets the room of the narrowest row it passes through on its way (the first
  // lines never reach the bottom, the last never reach the top), and is drawn from the left edge
  // of the row it is on at the moment, so it follows the curve. Widths come from a first layout at
  // the narrowest row: that one glides furthest, so the rows it says a line crosses are enough.
  int last = bottom - h;
  int16_t rw[WROWS];
  int nr = 0, step = (last - y) / (WROWS - 1) + 1;
  int16_t bw = 999, minx = 999, maxx = 0;
  for (int yy = y; nr < WROWS; yy += step) {
    if (yy > last) yy = last;
    GRect c = tbox(rc, yy, h);
    rw[nr++] = c.size.w;
    if (c.size.w < bw) bw = c.size.w;
    if (c.origin.x < minx) minx = c.origin.x;
    if (c.origin.x + c.size.w > maxx) maxx = c.origin.x + c.size.w;
    if (yy >= last) break;
  }
  if (bw < 10) return;
  L = layout(s, f, &bw, 1);
  int far = L->n * lh - (bottom - y) + 2;
  int16_t lw[MAX_LINES];
  for (int i = 0; i < MAX_LINES; i++) {
    int start = y + i * lh, from = start - far, to = start;
    if (from < y) from = y;
    if (to > last) to = last;
    lw[i] = bw;
    if (from > to) continue;
    int16_t m = 999;
    for (int k = (from - y) / step; k < nr && y + k * step <= to + step - 1; k++) if (rw[k] < m) m = rw[k];
    if (m < 999 && m > bw) lw[i] = m;
  }
  L = layout(s, f, lw, MAX_LINES);
  int over = L->n * lh - (bottom - y) + 2;
  int off = scroll_off(over, SCROLL_V);
  // Keep what's just above and below the window, draw, put it back.
  Saved above, below;
  int pad = lh + dy + 8;
  bool clip = fb_save(ctx, GRect(minx - 2, y - pad, maxx - minx + 4, pad), &above);
  clip = fb_save(ctx, GRect(minx - 2, bottom, maxx - minx + 4, pad), &below) && clip;
  for (int i = 0; i < L->n; i++) {
    int yi = y + i * lh - off;
    bool whole = yi >= y && yi + h <= bottom;
    if (clip ? (yi <= y - lh || yi >= bottom) : !whole) continue;
    int at = yi < y ? y : yi > last ? last : yi;
    int x = tbox(rc, at, h).origin.x;
    draw_span(ctx, s, L, i, font, GRect(x, yi - dy, lw[i < MAX_LINES ? i : MAX_LINES - 1] + 2, lh + 4), col, false);
  }
  fb_restore(ctx, &below);
  fb_restore(ctx, &above);
}

// One line that may be too long: it glides sideways.
static int line_scroll(GContext *ctx, GRect rc, int y, const char *s, const char *font, GTextAlignment al,
                       GColor col, int x_from) {
  int h = font_h(font), dy = font_dy(font);
  GRect c = tbox(rc, y, h);
  if (x_from > c.origin.x) { c.size.w -= x_from - c.origin.x; c.origin.x = x_from; }
  GFont f = fonts_get_system_font(font);
  int tw = graphics_text_layout_get_content_size(s, f, GRect(0, 0, 3000, 40), GTextOverflowModeFill, GTextAlignmentLeft).w;
  if (tw <= c.size.w || c.size.w < 10) return line(ctx, rc, y, s, font, al, col, x_from);
  TRACE("LAB %d line %d %d %d", s_tr_id, y, tw, c.size.w);
  int over = tw - c.size.w + 6;
  int off = scroll_off(over, SCROLL_VX);
  GRect box = GRect(c.origin.x - off, y - dy, tw + 8, h + dy + 6);
  Saved left, right;
  bool clip = fb_save(ctx, GRect(box.origin.x - 2, box.origin.y, c.origin.x - box.origin.x + 2, box.size.h), &left);
  clip = fb_save(ctx, GRect(c.origin.x + c.size.w, box.origin.y, box.origin.x + box.size.w - c.origin.x - c.size.w + 2, box.size.h), &right) && clip;
  if (clip) {
    graphics_context_set_text_color(ctx, col);
    graphics_draw_text(ctx, s, f, box, GTextOverflowModeFill, GTextAlignmentLeft, NULL);
  }
  fb_restore(ctx, &right);
  fb_restore(ctx, &left);
  if (!clip) return line(ctx, rc, y, s, font, al, col, x_from);
  return y + h;
}

// The title across the top of a card (its icon is already on the rail). Returns the row below it.
#define HEADER_H 20
static int header(GContext *ctx, GRect rc, const Card *c, GColor accent, GColor tc, int y) {
  if (c->title[0]) line_scroll(ctx, rc, y + 3, c->title, FONT_KEY_GOTHIC_18_BOLD, GTextAlignmentLeft, tc, 0);
  return y + HEADER_H;
}

static void metric(GContext *ctx, GRect box, const char *label, const char *value, const char *vfont,
                   GColor fg, GColor tc, GTextAlignment al) {
  int vh = font_h(vfont);
  text(ctx, value, vfont, GRect(box.origin.x, box.origin.y - font_dy(vfont), box.size.w, vh + font_dy(vfont) + 6), al, fg);
  text(ctx, label, FONT_KEY_GOTHIC_14, GRect(box.origin.x, box.origin.y + vh + 4 - font_dy(FONT_KEY_GOTHIC_14), box.size.w, 18), al, tc);
}

// ---- Pictures (src/pkjs/viz.js) ---------------------------------------------------------------
// The margin's middle at row y: just inside the card's edge there, so on a round face it follows
// the curve like the words beside it.
static int vz_x(GRect rc, int y) { return geom_content(rc, y, 1, PAD).origin.x + 4; }

// A line down the margin from y0 to y1, following the card's edge; dotted, or solid in `col`.
static void vz_track(GContext *ctx, GRect rc, int y0, int y1, GColor col, bool dotted) {
  graphics_context_set_fill_color(ctx, col);
  for (int y = y0; y <= y1; y += dotted ? 3 : 1)
    graphics_fill_rect(ctx, GRect(vz_x(rc, y) - (dotted ? 0 : 1), y, dotted ? 1 : 2, 1), 0, GCornerNone);
}

static void vz_dot(GContext *ctx, GPoint p, bool filled, GColor accent, GColor fg) {
  graphics_context_set_fill_color(ctx, fg);
  graphics_fill_circle(ctx, p, 4);
  graphics_context_set_fill_color(ctx, filled ? accent : ui_bg());
  graphics_fill_circle(ctx, p, 2);
}

// Now, on a track: a small arrow pointing at the words.
static void vz_now(GContext *ctx, GPoint p, GColor accent) {
  GPathInfo info = { 3, (GPoint[]){ { p.x - 3, p.y - 4 }, { p.x + 3, p.y }, { p.x - 3, p.y + 4 } } };
  GPath *path = gpath_create(&info);
  if (!path) return;
  graphics_context_set_fill_color(ctx, accent);
  gpath_draw_filled(ctx, path);
  gpath_destroy(path);
}

// A calendar's rows on a timeline: a dot at each row (filled while it's on), the track between
// them, solid up to now and dotted after, and an arrow at now.
static void vz_agenda(GContext *ctx, GRect rc, const Card *c, const int *cy, int n, int row_h, GColor accent, GColor fg) {
  if (n <= 0) return;
  int pos = (int8_t)c->viz[1], live = c->viz[2];
  int now_y = cy[0] + pos * row_h / 32;
  int top = cy[0] - row_h / 2;
  if (now_y < top) now_y = top;
  if (now_y > cy[n - 1]) now_y = cy[n - 1];
  if (n > 1) vz_track(ctx, rc, cy[0], cy[n - 1], fg, true);
  if (now_y < cy[0]) vz_track(ctx, rc, now_y, cy[0], fg, true);
  if (now_y > cy[0]) vz_track(ctx, rc, cy[0], now_y, accent, false);
  for (int k = 0; k < n; k++) vz_dot(ctx, GPoint(vz_x(rc, cy[k]), cy[k]), (live >> k) & 1, accent, fg);
  vz_now(ctx, GPoint(vz_x(rc, now_y), now_y), accent);
}

// One thing coming (an event, bedtime): a track down to its dot, filled as it nears.
static void vz_approach(GContext *ctx, GRect rc, const Card *c, int y0, int y1, GColor accent, GColor fg) {
  int dot = y1 - 4, fill = c->viz[1];
  int at = y0 + (dot - y0) * fill / 255;
  vz_track(ctx, rc, y0, dot, fg, true);
  if (at > y0) vz_track(ctx, rc, y0, at, accent, false);
  vz_dot(ctx, GPoint(vz_x(rc, dot), dot), c->viz[2] != 0, accent, fg);
  if (!c->viz[2]) vz_now(ctx, GPoint(vz_x(rc, at), at), accent);
}

// The sun over its horizon, as high as it is now.
static void vz_sun(GContext *ctx, GRect rc, const Card *c, int y0, int y1, GColor fg) {
  int hz = y1 - 2, x = vz_x(rc, hz);
  graphics_context_set_fill_color(ctx, fg);
  graphics_fill_rect(ctx, GRect(x - 5, hz, 11, 1), 0, GCornerNone);
  int sy = hz - 4 - (hz - 4 - y0) * c->viz[1] / 255;
  vz_track(ctx, rc, y0, hz - 1, fg, true);
  graphics_context_set_fill_color(ctx, GColorChromeYellow);
  graphics_fill_circle(ctx, GPoint(vz_x(rc, sy), sy), 4);
}

static void vz_moon(GContext *ctx, GRect rc, const Card *c, int y0, GColor fg) {
  int y = y0;
  moon_draw(ctx, GPoint(vz_x(rc, y), y), 5, c->viz[1] * 2, fg);
}

// The margin picture for a card of words, from y0 (the middle of its first line) down to y1.
static bool vz_margin(const Card *c) {
  return c->viz[0] == VZ_APPROACH || c->viz[0] == VZ_SUN || c->viz[0] == VZ_MOON;
}
static void vz_draw_margin(GContext *ctx, GRect rc, const Card *c, int y0, int y1, GColor accent, GColor fg) {
  switch (c->viz[0]) {
    case VZ_APPROACH: vz_approach(ctx, rc, c, y0, y1, accent, fg); break;
    case VZ_SUN: vz_sun(ctx, rc, c, y0, y1, fg); break;
    case VZ_MOON: vz_moon(ctx, rc, c, y0, fg); break;
    default: break;
  }
}

// A ring round a disc, `fill` of 255 of the way round from the top, clockwise.
static void vz_ring(GContext *ctx, GPoint p, int r, int fill, GColor accent, GColor fg) {
  GRect box = GRect(p.x - r, p.y - r, 2 * r + 1, 2 * r + 1);
  graphics_context_set_fill_color(ctx, fg);
  graphics_fill_radial(ctx, box, GOvalScaleModeFitCircle, 1, 0, TRIG_MAX_ANGLE);
  if (fill > 0) {
    graphics_context_set_fill_color(ctx, accent);
    graphics_fill_radial(ctx, box, GOvalScaleModeFitCircle, 3, 0, TRIG_MAX_ANGLE * fill / 255);
  }
}

// A bar under a value: how far to its goal.
static void vz_bar(GContext *ctx, int x, int y, int w, int fill, GColor accent, GColor fg) {
  if (fill == 255 || w < 8) return;
  graphics_context_set_fill_color(ctx, fg);
  for (int k = x; k < x + w; k += 3) graphics_fill_rect(ctx, GRect(k, y + 1, 1, 1), 0, GCornerNone);
  graphics_context_set_fill_color(ctx, accent);
  graphics_fill_rect(ctx, GRect(x, y, w * fill / 255, 2), 0, GCornerNone);
}

// ---- Hourly weather -----------------------------------------------------------------------
// Hour by hour, as the Weather app shows the day: each hour its time, its condition on a disc
// (the moon in its phase on clear nights) and its temperature. As many hours as fit, in columns
// that follow the card's curve like its text. Items: "label\ttemp condition moon".
static const char *num(const char *p, int *v) {
  while (*p == ' ') p++;
  bool neg = *p == '-';
  if (neg) p++;
  int n = 0;
  while (*p >= '0' && *p <= '9') n = n * 10 + (*p++ - '0');
  *v = neg ? -n : n;
  return p;
}

#define WX_R 15   // the condition discs' radius
#define HOUR_ROW 28   // an hour's row, standing tall (src/pkjs/measure.js)

// In one row: the next four or five hours across it, each its time over its temperature at the
// left and its sky at the right, the disc's round side tucked in between the two lines. Columns
// as wide as the narrowest line of the band allows (src/pkjs/measure.js).
#define HOUR_COL 33
#define HOUR_R_MIN 9   // the sky this big or bigger, else no degrees, else fewer hours
#define HOUR_R_MAX 11
// The biggest disc that clears words tw wide (their pen advance) in the corners of a column cw
// wide and h tall: the time's descender ('p') too, when desc. In doubled pixels, for a disc
// centred on a half pixel.
static int hour_r(int cw, int h, int tw, bool desc) {
  int lh = font_h(FONT_KEY_GOTHIC_14_BOLD);
  for (int r = HOUR_R_MAX; r > 4; r--) {
    if (2 * r + 1 > h) continue;
    int dx = 2 * (cw - 2 - r - tw), dy = h - 1 - 2 * (lh - 1);
    if (dx < 0 || dx * dx + dy * dy <= 4 * r * r) continue;
    if (desc) { int dd = h - 1 - 2 * (lh + 2); if (dd < 0) dd = -dd; if (dx * dx + dd * dd <= 4 * r * r) continue; }
    return r;
  }
  return 4;
}
// The hour before one written "7p" (or "19"), written the same way: "6p" ("18").
static void hour_before(const char *next, char *out, int ol) {
  int n = 0;
  const char *p = next;
  while (*p >= '0' && *p <= '9') n = n * 10 + (*p++ - '0');
  if (*p == 'a' || *p == 'p') {
    int h = (n % 12 + (*p == 'p' ? 12 : 0) + 23) % 24;
    snprintf(out, ol, "%d%c", h % 12 ? h % 12 : 12, h < 12 ? 'a' : 'p');
  } else snprintf(out, ol, "%d", (n + 23) % 24);
}
// Words for an hour as the strip shows them: now as its hour (the one before the next), the
// temperature with or without its °.
static void hour_words(const Card *c, int k, const char *label, int temp, bool deg, char *lb, int ll, char *t, int tl) {
  char next[12], spec[24];
  if (k == 0 && !strcmp(label, "Now") && item_at(c->items, 1, next, sizeof next, spec, sizeof spec) && next[0] >= '0' && next[0] <= '9') hour_before(next, lb, ll);
  else snprintf(lb, ll, "%s", label);
  snprintf(t, tl, deg ? "%d\u00b0" : "%d", temp);
}
static void draw_hours_row(GContext *ctx, GRect rc, const Card *c, int n, int top, int bottom, GColor fg, GColor tc) {
  char label[12], spec[24], lb[12], t[8];
  int16_t l = 0, r = 999;
  for (int yy = top; ; yy += 4) {
    if (yy > bottom - 1) yy = bottom - 1;
    GRect g_ = geom_content(rc, yy, 1, PAD);
    if (g_.origin.x > l) l = g_.origin.x;
    if (g_.origin.x + g_.size.w < r) r = g_.origin.x + g_.size.w;
    if (yy >= bottom - 1) break;
  }
  int w = r - l, h = bottom - top, most = w / HOUR_COL;
  if (most > 5) most = 5;
  if (most > n) most = n;
  if (most < 1) return;
  // Five hours if they leave the sky big, with degrees if they do too; else four, the sky as big
  // as they leave it.
  static const bool DEG[2] = { true, false };
  int cols = most, cw = w / cols, opt = 1, R = 0, tw = 0;
  bool found = false;
  for (cols = most; cols >= 1 && !found; cols--) {
    cw = w / cols;
    int bestR = 0, bestO = 1, bestW = 0;
    for (int o = 0; o < 2 && !found; o++) {
      int mw = 0;
      bool desc = false;
      for (int k = 0; k < cols; k++) {
        item_at(c->items, k, label, sizeof label, spec, sizeof spec);
        int temp = 0;
        num(spec, &temp);
        hour_words(c, k, label, temp, DEG[o], lb, sizeof lb, t, sizeof t);
        int a = strcmp(lb, "Now") ? text_w(lb) : 0, b = text_w(t);
        if (a > mw) mw = a;
        if (b > mw) mw = b;
        if (a && lb[strlen(lb) - 1] == 'p') desc = true;
      }
      int rr = hour_r(cw, h, mw, desc);
      if (rr > bestR) { bestR = rr; bestO = o; bestW = mw; }
      if (rr >= HOUR_R_MIN) { found = true; R = rr; opt = o; tw = mw; }
    }
    if (!found && cols <= 4) { found = true; R = bestR; opt = bestO; tw = bestW; }
  }
  cols++;
  cw = w / cols;
  int dy = font_dy(FONT_KEY_GOTHIC_14_BOLD), lh = font_h(FONT_KEY_GOTHIC_14_BOLD);
  for (int k = 0; k < cols; k++) {
    item_at(c->items, k, label, sizeof label, spec, sizeof spec);
    int temp = 0, cond = WX_GENERIC, moon = -1;
    const char *p = num(spec, &temp);
    p = num(p, &cond);
    num(p, &moon);
    hour_words(c, k, label, temp, DEG[opt], lb, sizeof lb, t, sizeof t);
    int x = l + k * cw;
    wx_draw_small(ctx, cond, moon, GPoint(x + cw - 2 - R, top + (h - 1) / 2), R);
    // The words flush against the sky ("Now", with no hour after it to name it by, where it fits).
    if (strcmp(lb, "Now") || text_w(lb) <= tw) text(ctx, lb, FONT_KEY_GOTHIC_14_BOLD, GRect(x - 4, top - dy, tw + 4, 18), GTextAlignmentRight, tc);
    text(ctx, t, FONT_KEY_GOTHIC_14_BOLD, GRect(x - 4, bottom - lh - dy, tw + 4, 18), GTextAlignmentRight, fg);
  }
}

static void draw_hourly(GContext *ctx, GRect rc, const Card *c, int top, int bottom, GColor fg, GColor tc) {
  char label[12], spec[24];
  int n = 0;
  while (n < 8 && item_at(c->items, n, label, sizeof label, spec, sizeof spec)) n++;
  if (!n) return;
  if (c->size == SZ_S) { draw_hours_row(ctx, rc, c, n, top, bottom, fg, tc); return; }
  // Standing tall: an hour a row, its time, its sky and its temperature.
  if (c->size == SZ_V3 || c->size == SZ_V4) {
    int rows = (bottom - top) / HOUR_ROW;
    if (rows > n) rows = n;
    if (rows > 4) rows = 4;   // the next few hours, with room between them
    int rh = (bottom - top) / (rows ? rows : 1);
    if (rh > HOUR_ROW + 10) rh = HOUR_ROW + 10;
    int y0 = top + (bottom - top - rows * rh) / 2;
    char t[8];
    for (int k = 0; k < rows; k++) {
      item_at(c->items, k, label, sizeof label, spec, sizeof spec);
      int temp = 0, cond = WX_GENERIC, moon = -1;
      const char *p = num(spec, &temp);
      p = num(p, &cond);
      num(p, &moon);
      snprintf(t, sizeof t, "%d\u00b0", temp);
      int ry = y0 + k * rh, cy = ry + rh / 2;
      GRect span = geom_content(rc, cy - 12, 24, PAD);
      // The sky, and beside it the hour over its temperature: narrow enough for a round face's
      // edge column, the block in the middle of the row.
      int x = span.origin.x, w = span.size.w;
      if (w < 52) continue;   // the round edge's last rows: no room for a whole hour
      int bw = 26 + 2 + 28, bx = x + (w > bw ? (w - bw) / 2 : 0);
      wx_draw(ctx, cond, moon, GPoint(bx + 13, cy), 12);
      int tx = bx + 28, tw = x + w - tx + 4;
      text(ctx, label, FONT_KEY_GOTHIC_14_BOLD, GRect(tx, cy - 12 - font_dy(FONT_KEY_GOTHIC_14_BOLD), tw, 18), GTextAlignmentLeft, tc);
      graphics_context_set_text_color(ctx, fg);
      graphics_draw_text(ctx, t, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                         GRect(tx, cy + 1 - font_dy(FONT_KEY_GOTHIC_18_BOLD), tw, 24), GTextOverflowModeFill, GTextAlignmentLeft, NULL);
    }
    return;
  }
  bool one_row = c->size == SZ_S || c->size == SZ_T;
  int y = top;
  if (!one_row && c->title[0]) { line_scroll(ctx, rc, y + 1, c->title, FONT_KEY_GOTHIC_18_BOLD, GTextAlignmentLeft, tc, 0); y += HEADER_H; }
  // An hour: its time (14), the disc, its temperature (18 bold); in one row, the disc beside the
  // temperature.
  int lab_h = font_h(FONT_KEY_GOTHIC_14_BOLD), tmp_h = font_h(FONT_KEY_GOTHIC_18_BOLD);
  int R = WX_R;   // the discs' radius; smaller in a short row (Emery's)
  int block = one_row ? R * 2 : lab_h + 2 + R * 2 + 2 + tmp_h;
  bool note = c->size == SZ_L && c->body[0];
  int room = bottom - y - (note ? 22 : 0);
  if (room < block) {
    if (!one_row) block = room;
    else if (room >= 16) { R = room / 2; block = R * 2; }
    else return;
  }
  int by = y + (room - block) / 2;
  // Columns stand straight, in the room every row of the block has.
  int16_t l = 0, r = 999;
  for (int yy = by; ; yy += 4) {
    if (yy > by + block - 1) yy = by + block - 1;
    GRect g_ = geom_content(rc, yy, 1, PAD);
    if (g_.origin.x > l) l = g_.origin.x;
    if (g_.origin.x + g_.size.w < r) r = g_.origin.x + g_.size.w;
    if (yy >= by + block - 1) break;
  }
  int w = r - l;
  int col_w = one_row ? R * 2 + 30 : R * 2 + 6;
  int cols = w / col_w;
  if (cols > n) cols = n;
  if (cols < 1) return;
  int cw = w / cols;
  char t[8];
  for (int k = 0; k < cols; k++) {
    item_at(c->items, k, label, sizeof label, spec, sizeof spec);
    int temp = 0, cond = WX_GENERIC, moon = -1;
    const char *p = num(spec, &temp);
    p = num(p, &cond);
    num(p, &moon);
    snprintf(t, sizeof t, "%d\u00b0", temp);
    int x = l + k * cw;
    if (one_row) {
      int cy = by + R;
      wx_draw(ctx, cond, moon, GPoint(x + R, cy), R);
      text(ctx, t, FONT_KEY_GOTHIC_18_BOLD, GRect(x + R * 2 + 2, cy - 7 - font_dy(FONT_KEY_GOTHIC_18_BOLD), cw - R * 2 - 2, 24),
           GTextAlignmentLeft, fg);
      continue;
    }
    int ly = by, cy = by + lab_h + 2 + WX_R, ty = cy + WX_R + 2;
    text(ctx, label, FONT_KEY_GOTHIC_14_BOLD, GRect(x - 4, ly - font_dy(FONT_KEY_GOTHIC_14_BOLD), cw + 8, 18), GTextAlignmentCenter, tc);
    wx_draw(ctx, cond, moon, GPoint(x + cw / 2, cy), WX_R);
    text(ctx, t, FONT_KEY_GOTHIC_18_BOLD, GRect(x - 4, ty - font_dy(FONT_KEY_GOTHIC_18_BOLD), cw + 8, 24), GTextAlignmentCenter, fg);
  }
  if (note) line_scroll(ctx, rc, bottom - 16, c->body, FONT_KEY_GOTHIC_18, GTextAlignmentLeft, fg, 0);
}

// ---- Rich cards: the ones the agent builds -------------------------------------------------
// From parts, not a template: a photo across the top when the card has one (a place's, from Google
// Maps) and room for it, the title, then rows (the first is stars when `value` holds a rating x10),
// then the body. The agent decides which parts a card gets (src/pkjs/feed.js, compose.js).
int ui_banner_h(int sz) { return sz == SZ_M ? 40 : sz == SZ_FULL ? 84 : 62; }

static void draw_cropped(GContext *ctx, GBitmap *bmp, GRect box) {
  GSize is = gbitmap_get_bounds(bmp).size;
  int w = is.w < box.size.w ? is.w : box.size.w, h = is.h < box.size.h ? is.h : box.size.h;
  if (w <= 0 || h <= 0) return;
  GBitmap *part = gbitmap_create_as_sub_bitmap(bmp, GRect((is.w - w) / 2, (is.h - h) / 2, w, h));
  if (!part) return;
  graphics_context_set_compositing_mode(ctx, GCompOpAssign);
  graphics_draw_bitmap_in_rect(ctx, part, GRect(box.origin.x + (box.size.w - w) / 2, box.origin.y + (box.size.h - h) / 2, w, h));
  gbitmap_destroy(part);
}

// After a picture was drawn edge to edge over rows y0..y1 of a card: the background outside its
// shape again, and its outline on top.
static void outline_rows(GContext *ctx, GRect rc, int y0, int y1) {
  GColor bg = ui_bg(), fg = ui_fg();
  int x0 = rc.origin.x, x1 = rc.origin.x + rc.size.w;
  for (int y = y0; y < y1; y++) {
    int16_t l0, r0, l2, r2;
    graphics_context_set_fill_color(ctx, bg);
    if (!shape_span(rc, y, 0, &l0, &r0)) { graphics_fill_rect(ctx, GRect(x0, y, x1 - x0, 1), 0, GCornerNone); continue; }
    if (l0 > x0) graphics_fill_rect(ctx, GRect(x0, y, l0 - x0, 1), 0, GCornerNone);
    if (r0 + 1 < x1) graphics_fill_rect(ctx, GRect(r0 + 1, y, x1 - r0 - 1, 1), 0, GCornerNone);
    graphics_context_set_fill_color(ctx, fg);
    if (y < rc.origin.y + STROKE || !shape_span(rc, y, STROKE, &l2, &r2)) {
      graphics_fill_rect(ctx, GRect(l0, y, r0 - l0 + 1, 1), 0, GCornerNone);
      continue;
    }
    graphics_fill_rect(ctx, GRect(l0, y, l2 - l0, 1), 0, GCornerNone);
    graphics_fill_rect(ctx, GRect(r2 + 1, y, r0 - r2, 1), 0, GCornerNone);
  }
}

static const GPoint STAR_PTS[10] = { {0, -6}, {1, -2}, {6, -2}, {2, 1}, {4, 5}, {0, 3}, {-4, 5}, {-2, 1}, {-6, -2}, {-1, -2} };
#define STAR_W 13

// Five stars at x (centre row y): `tenths` of 50 filled, to the nearest half star.
static int stars(GContext *ctx, int x, int y, int tenths, GColor fg) {
  GPoint pts[10];
  GPathInfo info = { 10, pts };
  int halves = (tenths + 2) / 5;
  GColor gold = GColorOrange;
  graphics_context_set_antialiased(ctx, false);   // small stars stay their colour
  for (int k = 0; k < 5; k++) {
    int cx = x + k * STAR_W + 6;
    for (int i = 0; i < 10; i++) pts[i] = GPoint(cx + STAR_PTS[i].x, y + STAR_PTS[i].y);
    GPath *path = gpath_create(&info);
    if (!path) continue;
    int have = halves - k * 2;
    if (have > 0) {
      graphics_context_set_fill_color(ctx, gold);
      gpath_draw_filled(ctx, path);
      if (have == 1) {   // half a star: the right half back to the card
        graphics_context_set_fill_color(ctx, ui_bg());
        graphics_fill_rect(ctx, GRect(cx + 1, y - 7, 7, 14), 0, GCornerNone);
      }
    }
    graphics_context_set_stroke_color(ctx, have > 0 ? gold : fg);
    graphics_context_set_stroke_width(ctx, 1);
    gpath_draw_outline(ctx, path);
    gpath_destroy(path);
  }
  graphics_context_set_antialiased(ctx, true);
  return x + 5 * STAR_W;
}

static void draw_rich(GContext *ctx, GRect rc, const Card *c, int top, int bottom, GColor accent, GColor fg, GColor tc) {
  char left[40], right[40];
  int sz = c->size, y = top, hy = top, k0 = 0;
  bool narrow = sz == SZ_Q || sz == SZ_V3 || sz == SZ_V4;
  if (c->photo && g.photo && g.photo_id == c->id) {
    int bh = ui_banner_h(sz);
    if (bh > (bottom - top) / 2 + 12) bh = (bottom - top) / 2 + 12;
    int x0 = rc.origin.x < 0 ? 0 : rc.origin.x, x1 = rc.origin.x + rc.size.w;
    if (x1 > geo.screen.size.w) x1 = geo.screen.size.w;
    draw_cropped(ctx, g.photo, GRect(x0, rc.origin.y, x1 - x0, STROKE + bh));
    outline_rows(ctx, rc, rc.origin.y, rc.origin.y + STROKE + bh);
    hy = rc.origin.y + STROKE + bh;
    y = header(ctx, rc, c, accent, tc, hy);
  } else {
    y = header(ctx, rc, c, accent, tc, top) + 4;
    dotted_rule(ctx, rc, y);
    y += 7;
  }
  // A row that is only a value ("1.84 mi") goes on the title's line when both fit there, which
  // leaves its row to the words.
  if (!narrow && c->value < 0 && c->title[0] && item_at(c->items, 0, left, sizeof left, right, sizeof right) && !left[0] && right[0]) {
    GRect tb = tbox(rc, hy + 3, font_h(FONT_KEY_GOTHIC_18_BOLD));
    GRect big = GRect(0, 0, 3000, 40);
    int tw = graphics_text_layout_get_content_size(c->title, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD), big, GTextOverflowModeFill, GTextAlignmentLeft).w;
    int rw = graphics_text_layout_get_content_size(right, fonts_get_system_font(FONT_KEY_GOTHIC_18), big, GTextOverflowModeFill, GTextAlignmentLeft).w;
    if (tw + 8 + rw <= tb.size.w) {
      line(ctx, rc, hy + 3, right, FONT_KEY_GOTHIC_18, GTextAlignmentRight, tc, 0);
      k0 = 1;
    }
  }
  for (int k = k0; k < 6; k++) {
    if (!item_at(c->items, k, left, sizeof left, right, sizeof right)) break;
    if (k == 0 && c->value >= 0) {   // rating, stars, then what's left (reviews, distance)
      if (y + 15 > bottom + 2) break;
      GRect span = geom_content(rc, y, 15, PAD);
      int x = span.origin.x, end = span.origin.x + span.size.w;
      if (left[0]) {
        GSize ls = graphics_text_layout_get_content_size(left, fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD), GRect(0, 0, 40, 18),
                                                         GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft);
        text(ctx, left, FONT_KEY_GOTHIC_14_BOLD, GRect(x, y - 3, ls.w + 2, 18), GTextAlignmentLeft, fg);
        x += ls.w + 4;
      }
      if (x + 5 * STAR_W <= end) x = stars(ctx, x, y + 7, c->value, fg) + 4;
      // what's left (reviews, distance), or as much of it as fits from the end: the distance
      const char *rest = right;
      GFont f14 = fonts_get_system_font(FONT_KEY_GOTHIC_14);
      while (*rest && graphics_text_layout_get_content_size(rest, f14, GRect(0, 0, 300, 18), GTextOverflowModeWordWrap,
                                                            GTextAlignmentLeft).w > end - x) {
        const char *sp = strchr(rest, ' ');
        rest = sp ? sp + 1 : "";
      }
      if (*rest) text(ctx, rest, FONT_KEY_GOTHIC_14, GRect(x, y - 3, end - x, 18), GTextAlignmentLeft, tc);
      y += 18;
      continue;
    }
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
  if (c->body[0]) para(ctx, rc, y + 2, bottom, c->body, (sz == SZ_FULL || sz == SZ_L) && y < (top + bottom) / 2 ? FONT_KEY_GOTHIC_18 : FONT_KEY_GOTHIC_14, fg);
}

static void draw_card0(GContext *ctx, Card *c);
#define TALL_NEED (DISC_R * 2 + 6 + 17 + 6 + 2 * 16)   // disc, value, two lines of label (measure.js)
static void draw_card(GContext *ctx, Card *c) {
  s_inset = s_rinset = 0;
  draw_card0(ctx, c);
  s_inset = s_rinset = 0;
}
static void draw_card0(GContext *ctx, Card *c) {
#ifdef LAB_TRACE
  s_tr_id = c->id;
#endif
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
  if (c->kind == KIND_NAV) {
    if (g.animating && c->phase != PH_STATIC) ui_card_shape(ctx, rc, accent, ui_fg());   // still opening
    else nav_draw(ctx, rc, c);
    return;
  }

  GColor fg = ui_fg(), tc = card_title(accent);
  ui_card_shape(ctx, rc, ui_bg(), fg);
  if (rc.size.h < 24 || rc.size.w < 24) return;   // still stretching out of the rail
  int top = rc.origin.y + STROKE + 4, bottom = rc.origin.y + rc.size.h - STROKE - 4;
  if (full && geo.round) { top = 34; bottom = geo.screen.size.h - 30; }
  char left[40], right[40];
  int sz = c->size;
  bool narrow = sz == SZ_T || sz == SZ_Q || sz == SZ_V3 || sz == SZ_V4;
  int mid = (top + bottom) / 2;

  if (c->kind == KIND_HOURLY) { draw_hourly(ctx, rc, c, top, bottom, fg, tc); return; }
  if (c->kind == KIND_RICH && sz != SZ_T && sz != SZ_S) { draw_rich(ctx, rc, c, top, bottom, accent, fg, tc); return; }

  // One-row cards: disc, then the line or two beside it.
  if (sz == SZ_T || sz == SZ_S) {
    // Each line starts as far left as the card's shape allows at its own rows (no icon disc: the
    // card's icon is on the rail).
    int x = 0;
    if (c->kind == KIND_METRICS && sz == SZ_S) {
      GRect span = geom_content(rc, mid - 14, 30, PAD);
      x = span.origin.x;
      int w = (span.origin.x + span.size.w - x) / 2;
      for (int k = 0; k < 2; k++)
        if (item_at(c->items, k, left, sizeof left, right, sizeof right)) {
          metric(ctx, GRect(x + k * w, mid - 14, w - 2, 30), left, right, FONT_KEY_GOTHIC_18_BOLD, fg, tc, GTextAlignmentLeft);
          if (c->viz[0] == VZ_PROGRESS) vz_bar(ctx, x + k * w, mid, w - 10, c->viz[1 + k], accent, fg);
        }
      return;
    }
    const char *a = c->title, *b = c->body;
    bool marg = sz == SZ_S && c->kind == KIND_TEXT && vz_margin(c);
    // The picture starts level with the middle of the first line, so its arrow points at the words.
    if (marg) { s_inset = VZ_MARGIN; vz_draw_margin(ctx, rc, c, mid - 13 + (font_h(FONT_KEY_GOTHIC_14_BOLD) + 1) / 2, mid + 15, accent, fg); }
    // The sky at the right end of the row, beside the temperature.
    if (sz == SZ_S && c->kind == KIND_TEXT && c->viz[0] == VZ_SKY) {
      GRect span = geom_content(rc, mid - 13, 30, PAD);
      s_rinset = VZ_SKY_W;
      wx_draw(ctx, c->viz[1] - 1, c->viz[2] == 255 ? -1 : c->viz[2] * 2, GPoint(span.origin.x + span.size.w - 15, mid + 1), 12);
    }
    if (c->kind != KIND_TEXT && c->kind != KIND_RICH && item_at(c->items, 0, left, sizeof left, right, sizeof right)) {
      if (c->kind == KIND_METRICS) { a = left; b = right; }
      else { b = left; }
    }
    if (sz == SZ_T || !a[0]) {
      line_scroll(ctx, rc, mid - 7, b[0] ? b : a, FONT_KEY_GOTHIC_18_BOLD, GTextAlignmentLeft, fg, x);
    } else {
      line(ctx, rc, mid - 13, a, FONT_KEY_GOTHIC_14_BOLD, GTextAlignmentLeft, tc, x);
      if (c->kind == KIND_LIST && right[0]) {
        // The item's value on the right, its name in what is left of the row.
        GRect span = tbox(rc, mid + 2, 13);
        GSize rs = graphics_text_layout_get_content_size(right, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                                                         GRect(0, 0, span.size.w / 2, 22), GTextOverflowModeTrailingEllipsis, GTextAlignmentRight);
        int rx = span.origin.x + span.size.w - rs.w - 1;
        text(ctx, right, FONT_KEY_GOTHIC_18_BOLD, GRect(rx, mid + 2 - 6, rs.w + 2, 24), GTextAlignmentRight, tc);
        if (rx - 4 > span.origin.x) text(ctx, b, FONT_KEY_GOTHIC_18_BOLD, GRect(span.origin.x, mid + 2 - 6, rx - 4 - span.origin.x, 24), GTextAlignmentLeft, fg);
      } else {
        line_scroll(ctx, rc, mid + 2, b, FONT_KEY_GOTHIC_18_BOLD, GTextAlignmentLeft, fg, x);
      }
    }
    return;
  }

  // Quadrant, or a value standing tall: disc on top (the sky itself for the weather, a ring round
  // it for a countdown), a big value, its label.
  bool tall = (sz == SZ_V3 || sz == SZ_V4) && c->kind == KIND_TEXT && c->viz[0] == VZ_GLANCE;
  if ((sz == SZ_Q && c->kind != KIND_LIST) || tall) {
    const char *val = c->body, *lab = c->title;
    if (tall && bottom - top > TALL_NEED) top += (bottom - top - TALL_NEED) / 2;   // the block in the middle
    if (c->kind == KIND_METRICS && item_at(c->items, 0, left, sizeof left, right, sizeof right)) { val = right; lab = left; }
    GRect row = geom_content(rc, top, DISC_R * 2, PAD);
    GPoint dc = GPoint(row.origin.x + row.size.w / 2, top + DISC_R);
    bool glance = c->viz[0] == VZ_GLANCE;
    if (glance && c->viz[1] != 255) vz_ring(ctx, dc, DISC_R + 3, c->viz[1], accent, fg);
    if (glance && c->viz[2]) wx_draw(ctx, c->viz[2] - 1, c->viz[3] == 255 ? -1 : c->viz[3] * 2, dc, DISC_R);
    else if (c->icon) icon_disc(ctx, c->icon, dc, DISC_R, accent);
    int y = line(ctx, rc, top + DISC_R * 2 + 6, val, FONT_KEY_GOTHIC_24_BOLD, GTextAlignmentCenter, fg, 0);
    // The label as big as it can be on one line ("Cloudy"); small when it needs more.
    const char *lf = FONT_KEY_GOTHIC_14;
    int lh = font_h(FONT_KEY_GOTHIC_18);
    if (y + 6 + lh <= bottom && str_w(lab, FONT_KEY_GOTHIC_18) <= tbox(rc, y + 6, lh).size.w) lf = FONT_KEY_GOTHIC_18;
    para(ctx, rc, y + 6, bottom, lab, lf, tc);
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
      int by = ry + font_h(vf) + 1;
      if (c->viz[0] == VZ_PROGRESS && k < VIZ_LEN - 1)
        vz_bar(ctx, span.origin.x + (k % cols) * w, by, w - 10, c->viz[1 + k], accent, fg);
    }
    return;
  }

  // Text and lists: header, the Weather app's dotted rule, then the body.
  int y = header(ctx, rc, c, accent, tc, top) + 4;
  dotted_rule(ctx, rc, y);
  y += 7;
  if (c->kind == KIND_TEXT) {
    const char *font = (full || sz == SZ_L) ? FONT_KEY_GOTHIC_18_BOLD : FONT_KEY_GOTHIC_18;
    if (vz_margin(c)) { s_inset = VZ_MARGIN; vz_draw_margin(ctx, rc, c, y + (font_h(font) + 1) / 2, bottom, accent, fg); }
    para(ctx, rc, y, bottom, c->body, font, fg);
    return;
  }
  // A calendar: its rows on a timeline down the margin.
  bool agenda = c->kind == KIND_LIST && c->viz[0] == VZ_AGENDA;
  int cy[8], nrow = 0, row_h = narrow ? 34 : 21;
  if (agenda) s_inset = VZ_MARGIN;
  for (int k = 0; k < 8; k++) {
    if (!item_at(c->items, k, left, sizeof left, right, sizeof right)) break;
    if (narrow) {
      if (y + 30 > bottom) break;
      cy[nrow++] = y + 12;
      line(ctx, rc, y, left, FONT_KEY_GOTHIC_14, GTextAlignmentLeft, tc, 0);
      line(ctx, rc, y + 13, right, FONT_KEY_GOTHIC_18_BOLD, GTextAlignmentLeft, fg, 0);
      y += 34;
    } else {
      if (y + 13 > bottom) break;
      cy[nrow++] = y + 6;
      GRect span = tbox(rc, y, 13);
      GSize rs = graphics_text_layout_get_content_size(right, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                                                       GRect(0, 0, span.size.w / 2, 22), GTextOverflowModeTrailingEllipsis, GTextAlignmentRight);
      text(ctx, right, FONT_KEY_GOTHIC_18_BOLD, GRect(span.origin.x + span.size.w - rs.w - 1, y - 6, rs.w + 2, 24), GTextAlignmentRight, tc);
      text(ctx, left, FONT_KEY_GOTHIC_18, GRect(span.origin.x, y - 6, span.size.w - rs.w - 6, 24), GTextAlignmentLeft, fg);
      y += 21;
    }
  }
  if (agenda) vz_agenda(ctx, rc, c, cy, nrow, row_h, accent, fg);
}

// ---- Rail ------------------------------------------------------------------------------
static void draw_rail(GContext *ctx) {
  graphics_context_set_fill_color(ctx, ui_rail());
  if (geo.round) graphics_fill_circle(ctx, geo.rail_c, geo.rail_r);
  else graphics_fill_rect(ctx, GRect(geo.rail_x, 0, geo.screen.size.w - geo.rail_x, geo.screen.size.h), 0, GCornerNone);
  bool any = false, drive = nav_present();
  int32_t e = g.animating ? spring(g.t) : 1000;
  for (int i = 0; i < MAX_SLOTS; i++) {
    Card *c = &g.cards[i];
    if (!c->used || !c->icon) continue;
    if (c->phase == PH_EXIT) {
      if (g.animating && g.t < 300) icon_draw(ctx, c->icon, c->rail_from);
      continue;
    }
    if (g.time_mode == 3 || drive) continue;   // calm, driving: the rail keeps its widgets
    any = true;
    icon_draw(ctx, c->icon, anim_point(c->rail_from, c->rail_to, e));
  }
  if (drive) widgets_nav(ctx);   // around the time, in the middle of the rail
  else if (!any && (g.time_mode == 0 || g.time_mode == 3)) widgets_draw(ctx);
}

// ---- Thinking dots ---------------------------------------------------------------------------
// Three dots bouncing at the bottom while the agent works on cards. Gives up after two minutes in
// case the "done" message never comes.
// Each frame redraws the whole face, so the dots move in a few big steps rather than many small
// ones, and slower still once the agent has been at it a while.
#define BUSY_FRAME 120
#define BUSY_SLOW_AFTER 20000
#define BUSY_SLOW_FRAME 300
#define BUSY_MAX_MS 120000
static AppTimer *s_busy_timer;
static uint32_t s_busy_at;

static void busy_tick(void *ctx) {
  s_busy_timer = NULL;
  if (g.busy && ms_now() - s_busy_at > BUSY_MAX_MS) g.busy = false;
  ui_dirty();
  if (g.busy) s_busy_timer = app_timer_register(ms_now() - s_busy_at > BUSY_SLOW_AFTER ? BUSY_SLOW_FRAME : BUSY_FRAME, busy_tick, NULL);
}

void ui_busy(bool on) {
  if (on && !g.busy) s_busy_at = ms_now();
  g.busy = on;
  if (on && !s_busy_timer) s_busy_timer = app_timer_register(BUSY_FRAME, busy_tick, NULL);
  ui_dirty();
}

static void busy_draw(GContext *ctx) {
  if (!g.busy) return;
  int cx = geo.round ? geo.center.x : geo.rail_x / 2, by = geo.screen.size.h - (geo.round ? 13 : 9);
  uint32_t t = ms_now() - s_busy_at;
  graphics_context_set_fill_color(ctx, ui_bg());
  graphics_fill_rect(ctx, GRect(cx - 19, by - 11, 38, 17), 8, GCornersAll);
  graphics_context_set_fill_color(ctx, ui_fg());
  for (int i = 0; i < 3; i++) {
    int32_t a = (int32_t)(((t + (uint32_t)(2 - i) * 200) % 1200) * TRIG_MAX_ANGLE / 1200);
    int32_t s = sin_lookup(a);
    int lift = s > 0 ? 6 * s / TRIG_MAX_RATIO : 0;   // up half the cycle, resting the other half
    graphics_fill_circle(ctx, GPoint(cx - 10 + i * 10, by - lift), 3);
  }
}

// ---- Canvas -------------------------------------------------------------------------------
static void canvas_update(Layer *layer, GContext *ctx) {
  g.frames++;
  s_frame_need = 0;
  s_frame_wait = 60000;
  graphics_context_set_fill_color(ctx, ui_bg());
  graphics_fill_rect(ctx, layer_get_bounds(layer), 0, GCornerNone);
  graphics_context_set_antialiased(ctx, true);
#ifdef LAB_TRACE
  s_tr = s_tr_armed && !g.animating;
  if (s_tr) { s_tr_armed = false; APP_LOG(APP_LOG_LEVEL_INFO, "LAB frame"); }
#endif
  // exiting cards first so live ones sit on top
  for (int pass = 0; pass < 2; pass++)
    for (int i = 0; i < MAX_SLOTS; i++) {
      Card *c = &g.cards[i];
      if (!c->used || ((c->phase == PH_EXIT) != (pass == 0))) continue;
      draw_card(ctx, c);
    }
  // The rail is always on top: the driving view is a card under it like any other.
  draw_rail(ctx);
  status_draw(ctx);
  clock_draw(ctx);
  busy_draw(ctx);
  menu_hint_draw(ctx);
  s_pass_len = s_frame_need;
  s_wait = s_frame_wait;
  menu_draw(ctx);   // a pop-up over the face, which still shows around it
#ifdef LAB_TRACE
  if (s_tr) APP_LOG(APP_LOG_LEVEL_INFO, "LAB end");
  s_tr = false;
#endif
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
  return a->kind == b->kind && a->value == b->value && a->icon == b->icon && a->color == b->color && a->photo == b->photo &&
         !strcmp(a->title, b->title) && !strcmp(a->body, b->body) && !strcmp(a->items, b->items);
}

// Same text but for its numbers: "in 9 min" and "in 10 min", "leave 1:05" and "leave 1:10".
// A card that only counts down is redrawn in place, without the refresh pop.
static bool same_but_digits(const char *a, const char *b) {
  for (;;) {
    bool da = *a >= '0' && *a <= '9', db = *b >= '0' && *b <= '9';
    if (da != db) return false;
    if (da) {
      while (*a >= '0' && *a <= '9') a++;
      while (*b >= '0' && *b <= '9') b++;
      continue;
    }
    if (*a != *b) return false;
    if (!*a) return true;
    a++; b++;
  }
}

static bool only_numbers_changed(const Card *a, const Card *b) {
  return a->kind == b->kind && a->value == b->value && a->icon == b->icon && a->color == b->color && a->photo == b->photo &&
         a->size == b->size && a->kind != KIND_NAV && same_but_digits(a->title, b->title) &&
         same_but_digits(a->body, b->body) && same_but_digits(a->items, b->items);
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
  // After "Clear the screen?" the phone keeps the face clear until there's a new reason; a layout
  // with cards that was already on its way when you dismissed them is ignored.
  if (g.dismissed && g.pending_count > 0 && ms_now() - g.dismissed_at < 3000) return;
  g.dismissed = false;
  bool was_animating = g.animating;
  anim_snapshot();
  bool keep[MAX_SLOTS] = { false };
  bool full = false;
  int icons = 0;
  for (int k = 0; k < g.pending_count; k++) {
    if (g.pending[k].size == SZ_FULL) full = true;
    if (g.pending[k].icon) icons++;
  }
  // Icons point at their cards: on the line from the rail's centre to the middle of the card's
  // right edge (the full-screen view keeps its fixed slots).
  GPoint at[MAX_SLOTS];
  int order[MAX_SLOTS], ink[MAX_SLOTS], n = 0;
  GPoint beside[MAX_SLOTS];
  for (int k = 0; k < g.pending_count && n < MAX_SLOTS; k++) {
    if (!g.pending[k].icon) continue;
    GRect r = geom_card_rect(g.pending[k].size, g.pending[k].col, g.pending[k].row);
    int y = r.origin.y + r.size.h / 2;
    int16_t l, rr;
    if (!geom_span(r, y, 0, &l, &rr)) rr = r.origin.x + r.size.w - 1;
    GPoint p = GPoint(rr, y);
    int j = n++;
    while (j > 0 && at[j - 1].y > y) { at[j] = at[j - 1]; order[j] = order[j - 1]; ink[j] = ink[j - 1]; j--; }   // top to bottom
    at[j] = p; order[j] = k; ink[j] = icon_ink_r(g.pending[k].icon);
  }
  geom_rail_beside(at, ink, n, beside);
  int icon_i = 0;
  for (int k = 0; k < g.pending_count; k++) {
    Card *p = &g.pending[k];
    GRect rect = geom_card_rect(p->size, p->col, p->row);
    GPoint rail = geom_rail_point(icon_i, icons, full);
    if (p->icon) icon_i++;
    if (!full) for (int j = 0; j < n; j++) if (order[j] == k) rail = beside[j];
    Card *c = find_live(p->id);
    if (c) {
      bool moved = !grect_equal(&c->to, &rect) || !gpoint_equal(&c->rail_to, &rail);
      bool changed = (!same_content(c, p) || c->size != p->size) && !only_numbers_changed(c, p);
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
      if (p->kind == KIND_NAV) g.nav.have = false;   // a new drive: no stale turn from the last one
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
  bool calm_was = g.calm;
  g.ctx = g.pending_ctx;
  g.rail_color = g.pending_rail_color;
  g.calm = g.pending_calm && !full && g.pending_count > 0;
  g.calm_top = geo.screen.size.h;
  for (int k = 0; k < g.pending_count; k++) {
    GRect r = geom_card_rect(g.pending[k].size, g.pending[k].col, g.pending[k].row);
    if (r.origin.y < g.calm_top) g.calm_top = r.origin.y;
  }
  g.time_mode_from = g.time_mode;
  g.time_mode = full ? 2 : g.pending_count == 0 ? 0 : g.calm ? 3 : 1;
  // Nothing came, went, moved or changed beyond its numbers (a countdown ticking over): redraw
  // once, with no animation and no new scroll pass. Most layouts the phone sends are like this.
  bool quiet = !was_animating && g.time_mode == g.time_mode_from && g.calm == calm_was;
  for (int i = 0; quiet && i < MAX_SLOTS; i++)
    if (g.cards[i].used && g.cards[i].phase != PH_STATIC) quiet = false;
#ifdef LAB_TRACE
  s_tr_armed = true;
#endif
  if (quiet) { ui_dirty(); return; }
  anim_start();
  scroll_pass(4000, true);   // after the cards have settled
}

void ui_dismiss_all(void) {
  anim_snapshot();
  bool keep[MAX_SLOTS] = { false };
  exit_all_but(keep);
  g.dismissed = true;
  g.dismissed_at = ms_now();
  g.time_mode_from = g.time_mode;
  g.time_mode = 0;
  anim_start();
}

// One card goes ("Dismiss <card>?"); the rest stay until the phone lays them out again without it.
void ui_dismiss_card(uint8_t id) {
  anim_snapshot();
  bool keep[MAX_SLOTS];
  for (int i = 0; i < MAX_SLOTS; i++) keep[i] = !(g.cards[i].used && g.cards[i].id == id);
  exit_all_but(keep);
  anim_start();
}

bool ui_card_live(uint8_t id) {
  for (int i = 0; i < MAX_SLOTS; i++) if (g.cards[i].used && g.cards[i].phase != PH_EXIT && g.cards[i].id == id) return true;
  return false;
}

void ui_restore(void) {
  g.dismissed = false;
  ui_apply_layout();
}

bool ui_has_cards(void) {
  for (int i = 0; i < MAX_SLOTS; i++) if (g.cards[i].used && g.cards[i].phase != PH_EXIT) return true;
  return false;
}

// ---- The screen you left ----------------------------------------------------------------------
// Leaving the face (another app, a menu) ends it; coming back starts it afresh. The cards on screen
// are kept on the watch, so they are back the moment it starts, without waiting for the phone or
// animating in: the phone sends the same screen a moment later (a quiet no-op) and changes it only
// at its next refresh. Each card's numbers, title, body and list go under their own keys (a key
// holds 256 bytes at most), only as long as they are; pictures aren't kept (the phone resends them).
#define SCREEN_KEY 99
#define CARD_KEY(k) (100 + (k))
#define BODY_KEY(k) (120 + (k))
#define ITEMS_KEY(k) (140 + (k))
#define SCREEN_FOR (12 * 3600)

typedef struct { uint8_t version, count, ctx, rail_color, calm; int32_t at; } SavedScreen;
typedef struct { uint8_t id, kind, size, col, row, icon, color, photo; int16_t value; uint8_t viz[VIZ_LEN]; char title[TITLE_LEN]; } SavedCard;

void ui_save_screen(void) {
  SavedScreen h = { .version = 1, .count = 0, .ctx = g.ctx, .rail_color = g.rail_color, .calm = g.calm, .at = (int32_t)time(NULL) };
  const Card *list[MAX_CARDS];
  int n = 0;
  for (int i = 0; i < MAX_SLOTS && n < MAX_CARDS; i++) {
    const Card *c = &g.cards[i];
    if (!c->used || c->phase == PH_EXIT) continue;
    if (c->kind == KIND_NAV) { n = 0; break; }   // the driving view starts over with the drive
    list[n++] = c;
  }
  // Reading order: top to bottom, left to right (the rail's icons follow it).
  for (int i = 1; i < n; i++)
    for (int j = i; j > 0 && (list[j]->row < list[j - 1]->row || (list[j]->row == list[j - 1]->row && list[j]->col < list[j - 1]->col)); j--) {
      const Card *t = list[j]; list[j] = list[j - 1]; list[j - 1] = t;
    }
  if (g.dismissed) n = 0;
  for (int k = 0; k < n; k++) {
    const Card *c = list[k];
    SavedCard s = { .id = c->id, .kind = c->kind, .size = c->size, .col = c->col, .row = c->row, .icon = c->icon,
                    .color = c->color, .photo = c->photo, .value = c->value };
    memcpy(s.viz, c->viz, VIZ_LEN);
    memcpy(s.title, c->title, TITLE_LEN);
    int bl = strlen(c->body) + 1, il = strlen(c->items) + 1;
    if (bl > 256) bl = 256;
    if (persist_write_data(CARD_KEY(k), &s, sizeof s) < 0 || persist_write_data(BODY_KEY(k), c->body, bl) < 0) break;
    if (il > 1 && persist_write_data(ITEMS_KEY(k), c->items, il) < 0) break;
    if (il <= 1) persist_delete(ITEMS_KEY(k));
    h.count = k + 1;
  }
  persist_write_data(SCREEN_KEY, &h, sizeof h);
}

bool ui_load_screen(void) {
  SavedScreen h;
  if (!persist_exists(SCREEN_KEY) || persist_get_size(SCREEN_KEY) != (int)sizeof h) return false;
  persist_read_data(SCREEN_KEY, &h, sizeof h);
  int32_t age = (int32_t)time(NULL) - h.at;
  if (h.version != 1 || !h.count || h.count > MAX_CARDS || age < 0 || age > SCREEN_FOR) return false;
  g.pending_count = 0;
  for (int k = 0; k < h.count; k++) {
    SavedCard s;
    if (persist_get_size(CARD_KEY(k)) != (int)sizeof s) break;
    persist_read_data(CARD_KEY(k), &s, sizeof s);
    Card *c = &g.pending[g.pending_count++];
    memset(c, 0, sizeof *c);
    c->id = s.id; c->kind = s.kind; c->size = s.size; c->col = s.col; c->row = s.row; c->icon = s.icon;
    c->color = s.color; c->photo = s.photo; c->value = s.value;
    memcpy(c->viz, s.viz, VIZ_LEN);
    memcpy(c->title, s.title, TITLE_LEN);
    c->title[TITLE_LEN - 1] = 0;
    if (persist_exists(BODY_KEY(k))) persist_read_data(BODY_KEY(k), c->body, BODY_LEN);
    c->body[BODY_LEN - 1] = 0;
    if (persist_exists(ITEMS_KEY(k))) persist_read_data(ITEMS_KEY(k), c->items, ITEMS_LEN);
    c->items[ITEMS_LEN - 1] = 0;
  }
  if (!g.pending_count) return false;
  g.pending_ctx = h.ctx;
  g.pending_rail_color = h.rail_color;
  g.pending_calm = h.calm;
  bool anim = g.cfg.anim;
  g.cfg.anim = false;   // already there, not arriving
  ui_apply_layout();
  g.cfg.anim = anim;
  return true;
}

// ---- Lifecycle ----------------------------------------------------------------------------
static void tick(struct tm *t, TimeUnits changed) {
  clock_update(t);
  if (g.cfg.hourly && !quiet_time_is_active() &&
      (t->tm_min == 0 || (g.cfg.hourly == 2 && t->tm_min == 30)))
    vibes_short_pulse();
  ui_dirty();
  if (g.cfg.scroll_every && t->tm_min % g.cfg.scroll_every == 0) scroll_pass(1500, false);
  comm_tick();
}

void ui_init(Window *w) {
  s_window = w;
  Layer *root = window_get_root_layer(w);
  GRect b = layer_get_bounds(root);
  geom_init(b);
  s_canvas = layer_create(b);
  layer_set_update_proc(s_canvas, canvas_update);
  layer_add_child(root, s_canvas);
  time_t now = time(NULL);
  clock_update(localtime(&now));
  tick_timer_service_subscribe(MINUTE_UNIT, tick);
}

void ui_deinit(void) {
  ui_save_screen();
  tick_timer_service_unsubscribe();
  if (s_scroll_timer) { app_timer_cancel(s_scroll_timer); s_scroll_timer = NULL; }
  if (s_busy_timer) { app_timer_cancel(s_busy_timer); s_busy_timer = NULL; }
  icons_deinit();
  wx_deinit();
  widgets_deinit();
  clock_deinit();
  layer_destroy(s_canvas);
  s_canvas = NULL;
}
