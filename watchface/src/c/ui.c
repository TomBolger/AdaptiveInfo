#include "common.h"

static Window *s_window;
static Layer *s_canvas;
static char s_time[8], s_hh[4], s_mm[4], s_date[24];

// ---- Colours --------------------------------------------------------------------
GColor ui_bg(void) { return g.cfg.theme ? GColorBlack : GColorWhite; }
GColor ui_fg(void) { return g.cfg.theme ? GColorWhite : GColorBlack; }

static uint8_t ch(uint8_t argb, int shift) { return (argb >> shift) & 3; }
static GColor rgb(int r, int g_, int b) { return (GColor){ .argb = 0xC0 | (r << 4) | (g_ << 2) | b }; }

static GColor card_fill(GColor a) {
  int r = ch(a.argb, 4), gg = ch(a.argb, 2), b = ch(a.argb, 0);
  if (!g.cfg.theme) {  // pastel
    return rgb(r / 2 + 2 > 3 ? 3 : r / 2 + 2, gg / 2 + 2 > 3 ? 3 : gg / 2 + 2, b / 2 + 2 > 3 ? 3 : b / 2 + 2);
  }
  GColor d = rgb(r >= 2 ? 1 : 0, gg >= 2 ? 1 : 0, b >= 2 ? 1 : 0);
  return gcolor_equal(d, GColorBlack) ? GColorDarkGray : d;
}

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
    int x = geo.rail_x + (geo.screen.size.w - geo.rail_x) / 2;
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

static void map_style(GContext *ctx, int st, bool snow) {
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
  (void)snow;
  graphics_context_set_stroke_color(ctx, c);
  graphics_context_set_stroke_width(ctx, w);
}

static void draw_map(GContext *ctx, GRect r, const Card *c, bool full) {
  bool snow = false;
  for (int i = 0; i + 1 < g.map_len;) {
    int st = g.map[i], n = g.map[i + 1];
    if (st >= MS_PISTE_EASY && st <= MS_LIFT) { snow = true; break; }
    i += 2 + n * 2;
  }
  GColor bg = g.cfg.theme ? (snow ? GColorOxfordBlue : GColorBlack) : (snow ? GColorWhite : GColorLightGray);
  graphics_context_set_fill_color(ctx, bg);
  graphics_fill_rect(ctx, r, full ? 0 : 8, GCornersAll);
  int S = r.size.w > r.size.h ? r.size.w : r.size.h;
  if (full && geo.round) S = geo.screen.size.w;   // full map is centred on the watch, not the stage
  int cx = full && geo.round ? geo.center.x : r.origin.x + r.size.w / 2;
  int cy = r.origin.y + r.size.h / 2;
  graphics_context_set_antialiased(ctx, true);
  // Two passes: casing-free, but draw majors/routes after minors.
  for (int pass = 0; pass < 2; pass++) {
    for (int i = 0; i + 1 < g.map_len;) {
      int st = g.map[i], n = g.map[i + 1];
      const uint8_t *p = &g.map[i + 2];
      i += 2 + n * 2;
      if (i > g.map_len) break;
      bool top = st == MS_ROAD_MAJOR || st == MS_HIGHWAY || st == MS_ROUTE || st == MS_TRAIL || st == MS_LIFT;
      if (top != (pass == 1)) continue;
      map_style(ctx, st, snow);
      for (int k = 0; k + 1 < n; k++) {
        int x0 = cx + ((int)p[k * 2] - 128) * S / 256, y0 = cy + ((int)p[k * 2 + 1] - 128) * S / 256;
        int x1 = cx + ((int)p[k * 2 + 2] - 128) * S / 256, y1 = cy + ((int)p[k * 2 + 3] - 128) * S / 256;
        if (clip_line(r, &x0, &y0, &x1, &y1)) graphics_draw_line(ctx, GPoint(x0, y0), GPoint(x1, y1));
      }
    }
  }
  // You are here.
  GColor accent = color8(c->color);
  GPoint me = GPoint(cx, cy);
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_circle(ctx, me, 8);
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
    graphics_fill_circle(ctx, me, 5);
  }
  // Title pill
  if (c->title[0]) {
    GRect safe = full ? geom_safe(GRect(r.origin.x, geo.round ? 40 : 4, r.size.w, 22)) : GRect(r.origin.x + 4, r.origin.y + 4, r.size.w - 8, 20);
    GFont f = fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD);
    GSize sz = graphics_text_layout_get_content_size(c->title, f, GRect(0, 0, safe.size.w - 10, 20), GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft);
    GRect pill = GRect(safe.origin.x, safe.origin.y, sz.w + 12, 20);
    graphics_context_set_fill_color(ctx, accent);
    graphics_fill_rect(ctx, pill, 9, GCornersAll);
    text(ctx, c->title, FONT_KEY_GOTHIC_14_BOLD, GRect(pill.origin.x + 6, pill.origin.y + 1, sz.w + 2, 18), GTextAlignmentLeft, GColorWhite);
  }
  if (c->body[0] && full) {
    GRect b = geom_safe(GRect(0, geo.screen.size.h - (geo.round ? 62 : 28), geo.rail_x, 22));
    graphics_context_set_fill_color(ctx, ui_bg());
    graphics_fill_rect(ctx, b, 6, GCornersAll);
    text(ctx, c->body, FONT_KEY_GOTHIC_18_BOLD, GRect(b.origin.x + 4, b.origin.y - 2, b.size.w - 8, 22), GTextAlignmentCenter, ui_fg());
  }
}

// ---- Cards ---------------------------------------------------------------------------
static void draw_header(GContext *ctx, const Card *c, GRect in, GColor tc, GColor fill) {
  int x = in.origin.x;
  if (c->icon) { icon_draw(ctx, c->icon, GPoint(x + 8, in.origin.y + 9), 16, tc, fill); x += 20; }
  text(ctx, c->title, FONT_KEY_GOTHIC_14_BOLD, GRect(x, in.origin.y - 1, in.origin.x + in.size.w - x, 18), GTextAlignmentLeft, tc);
}

static void draw_metric(GContext *ctx, GRect r, const char *label, const char *value, const char *vfont, GColor fg, GColor tc) {
  text(ctx, value, vfont, GRect(r.origin.x, r.origin.y - 4, r.size.w, r.size.h), GTextAlignmentLeft, fg);
  int vh = strcmp(vfont, FONT_KEY_GOTHIC_28_BOLD) == 0 ? 28 : (strcmp(vfont, FONT_KEY_GOTHIC_24_BOLD) == 0 ? 24 : 18);
  text(ctx, label, FONT_KEY_GOTHIC_14, GRect(r.origin.x, r.origin.y + vh - 2, r.size.w, 16), GTextAlignmentLeft, tc);
}

static void draw_card(GContext *ctx, Card *c) {
  GRect raw = anim_rect(c, g.t);
  bool full = c->size == SZ_FULL;
  GRect r = full ? raw : geom_safe(raw);
  GColor accent = color8(c->color);
  if (c->phase == PH_EXIT && g.animating) {   // motion-blur speed lines
    graphics_context_set_stroke_color(ctx, accent);
    graphics_context_set_stroke_width(ctx, 2);
    int len = 12 + 60 * g.t / 1000;
    for (int k = 1; k <= 3; k++) {
      int y = r.origin.y + r.size.h * k / 4;
      int x = r.origin.x + r.size.w + 4 + (k == 2 ? 6 : 0);
      graphics_draw_line(ctx, GPoint(x, y), GPoint(x + len - (k == 2 ? 10 : 0), y));
    }
  }
  if (c->kind == KIND_MAP) { draw_map(ctx, r, c, full); return; }

  GColor fill = card_fill(accent), fg = ui_fg(), tc = card_title(accent);
  graphics_context_set_fill_color(ctx, fill);
  graphics_fill_rect(ctx, r, full ? 0 : 8, GCornersAll);
  GRect in = grect_inset(r, GEdgeInsets(5, 7));
  if (full && geo.round) in = geom_safe(GRect(r.origin.x, 36, r.size.w, geo.screen.size.h - 72));
  char left[40], right[40];
  int sz = c->size;
  bool small = sz == SZ_T || sz == SZ_Q;
  bool strip = sz == SZ_V3 || sz == SZ_V4;

  if (c->kind == KIND_TEXT) {
    if (sz == SZ_T) {
      if (c->icon) icon_draw(ctx, c->icon, GPoint(in.origin.x + 9, in.origin.y + in.size.h / 2), 18, tc, fill);
      text(ctx, c->body[0] ? c->body : c->title, FONT_KEY_GOTHIC_18_BOLD,
           GRect(in.origin.x + 21, in.origin.y + in.size.h / 2 - 12, in.size.w - 21, 22), GTextAlignmentLeft, fg);
    } else if (sz == SZ_Q) {
      if (c->icon) icon_draw(ctx, c->icon, GPoint(in.origin.x + in.size.w / 2, in.origin.y + 12), 22, tc, fill);
      text(ctx, c->body, FONT_KEY_GOTHIC_24_BOLD, GRect(in.origin.x, in.origin.y + 22, in.size.w, 28), GTextAlignmentCenter, fg);
      text(ctx, c->title, FONT_KEY_GOTHIC_14, GRect(in.origin.x, in.origin.y + 50, in.size.w, 30), GTextAlignmentCenter, tc);
    } else if (sz == SZ_S) {
      int x = in.origin.x;
      if (c->icon) { icon_draw(ctx, c->icon, GPoint(x + 10, in.origin.y + in.size.h / 2), 20, tc, fill); x += 24; }
      text(ctx, c->title, FONT_KEY_GOTHIC_14_BOLD, GRect(x, in.origin.y - 3, in.origin.x + in.size.w - x, 16), GTextAlignmentLeft, tc);
      text(ctx, c->body, FONT_KEY_GOTHIC_18_BOLD, GRect(x, in.origin.y + 10, in.origin.x + in.size.w - x, 22), GTextAlignmentLeft, fg);
    } else {
      draw_header(ctx, c, in, tc, fill);
      const char *font = (full || sz == SZ_L) ? FONT_KEY_GOTHIC_18_BOLD : FONT_KEY_GOTHIC_18;
      text(ctx, c->body, font, GRect(in.origin.x, in.origin.y + 16, in.size.w, in.size.h - 16), GTextAlignmentLeft, fg);
    }
    return;
  }

  if (c->kind == KIND_METRICS) {
    if (small) {
      if (!item_at(c->items, 0, left, sizeof left, right, sizeof right)) return;
      if (sz == SZ_T) {
        if (c->icon) icon_draw(ctx, c->icon, GPoint(in.origin.x + 9, in.origin.y + in.size.h / 2), 18, tc, fill);
        text(ctx, right, FONT_KEY_GOTHIC_18_BOLD, GRect(in.origin.x + 21, in.origin.y + in.size.h / 2 - 12, in.size.w - 21, 22), GTextAlignmentLeft, fg);
      } else {
        if (c->icon) icon_draw(ctx, c->icon, GPoint(in.origin.x + in.size.w / 2, in.origin.y + 12), 22, tc, fill);
        text(ctx, right, FONT_KEY_GOTHIC_24_BOLD, GRect(in.origin.x, in.origin.y + 22, in.size.w, 28), GTextAlignmentCenter, fg);
        text(ctx, left, FONT_KEY_GOTHIC_14, GRect(in.origin.x, in.origin.y + 50, in.size.w, 18), GTextAlignmentCenter, tc);
      }
      return;
    }
    if (sz == SZ_S) {
      int x = in.origin.x;
      if (c->icon) { icon_draw(ctx, c->icon, GPoint(x + 10, in.origin.y + in.size.h / 2), 20, tc, fill); x += 24; }
      int w = (in.origin.x + in.size.w - x) / 2;
      for (int k = 0; k < 2; k++)
        if (item_at(c->items, k, left, sizeof left, right, sizeof right))
          draw_metric(ctx, GRect(x + k * w, in.origin.y - 2, w - 2, in.size.h), left, right, FONT_KEY_GOTHIC_18_BOLD, fg, tc);
      return;
    }
    int top = in.origin.y;
    if (c->title[0] && !strip) { draw_header(ctx, c, in, tc, fill); top += 18; }
    if (strip) {
      int y = in.origin.y;
      for (int k = 0; k < 4 && y + 30 < in.origin.y + in.size.h; k++, y += 36)
        if (item_at(c->items, k, left, sizeof left, right, sizeof right))
          draw_metric(ctx, GRect(in.origin.x, y, in.size.w, 34), left, right, FONT_KEY_GOTHIC_18_BOLD, fg, tc);
      return;
    }
    const char *vf = (sz == SZ_L || full) ? FONT_KEY_GOTHIC_28_BOLD : FONT_KEY_GOTHIC_18_BOLD;
    int w = in.size.w / 2, h = (in.origin.y + in.size.h - top) / 2;
    for (int k = 0; k < 4; k++)
      if (item_at(c->items, k, left, sizeof left, right, sizeof right))
        draw_metric(ctx, GRect(in.origin.x + (k % 2) * w, top + (k / 2) * h, w - 2, h), left, right, vf, fg, tc);
    return;
  }

  if (c->kind == KIND_LIST) {
    int y = in.origin.y;
    if (sz == SZ_S) {
      int x = in.origin.x;
      if (c->icon) { icon_draw(ctx, c->icon, GPoint(x + 10, in.origin.y + in.size.h / 2), 20, tc, fill); x += 24; }
      text(ctx, c->title, FONT_KEY_GOTHIC_14_BOLD, GRect(x, y - 3, in.origin.x + in.size.w - x, 16), GTextAlignmentLeft, tc);
      if (item_at(c->items, 0, left, sizeof left, right, sizeof right)) {
        text(ctx, left, FONT_KEY_GOTHIC_18_BOLD, GRect(x, y + 10, in.origin.x + in.size.w - x - 40, 22), GTextAlignmentLeft, fg);
        text(ctx, right, FONT_KEY_GOTHIC_18_BOLD, GRect(in.origin.x + in.size.w - 44, y + 10, 44, 22), GTextAlignmentRight, tc);
      }
      return;
    }
    if (c->title[0]) { draw_header(ctx, c, in, tc, fill); y += 18; }
    int bottom = in.origin.y + in.size.h;
    for (int k = 0; k < 8; k++) {
      if (!item_at(c->items, k, left, sizeof left, right, sizeof right)) break;
      if (strip || small) {
        if (y + 32 > bottom) break;
        text(ctx, left, FONT_KEY_GOTHIC_14, GRect(in.origin.x, y - 2, in.size.w, 16), GTextAlignmentLeft, tc);
        text(ctx, right, FONT_KEY_GOTHIC_18_BOLD, GRect(in.origin.x, y + 10, in.size.w, 22), GTextAlignmentLeft, fg);
        y += 32;
      } else {
        if (y + 20 > bottom) break;
        GSize rs = graphics_text_layout_get_content_size(right, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD), GRect(0, 0, in.size.w / 2, 22), GTextOverflowModeTrailingEllipsis, GTextAlignmentRight);
        text(ctx, right, FONT_KEY_GOTHIC_18_BOLD, GRect(in.origin.x + in.size.w - rs.w - 2, y - 2, rs.w + 2, 22), GTextAlignmentRight, tc);
        text(ctx, left, FONT_KEY_GOTHIC_18, GRect(in.origin.x, y - 2, in.size.w - rs.w - 6, 22), GTextAlignmentLeft, fg);
        y += 21;
      }
    }
  }
}

// ---- Rail ------------------------------------------------------------------------------
static void disc(GContext *ctx, GPoint p, int icon) {
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_circle(ctx, p, 12);
  icon_draw(ctx, icon, p, 16, rail_color(), GColorWhite);
}

static void draw_rail(GContext *ctx) {
  GRect rail = GRect(geo.rail_x, 0, geo.screen.size.w - geo.rail_x, geo.screen.size.h);
  graphics_context_set_fill_color(ctx, rail_color());
  graphics_fill_rect(ctx, rail, 0, GCornerNone);
  if (geo.round) {
    int orbit = geo.radius * 100 / 130;
    GRect box = GRect(geo.center.x - orbit, geo.center.y - orbit, orbit * 2, orbit * 2);
    graphics_context_set_stroke_color(ctx, GColorWhite);
    graphics_context_set_stroke_width(ctx, 1);
    graphics_draw_arc(ctx, box, GOvalScaleModeFitCircle, DEG_TO_TRIGANGLE(42), DEG_TO_TRIGANGLE(138));
  }
  bool any = false;
  int32_t e = g.animating ? spring(g.t) : 1000;
  for (int i = 0; i < MAX_SLOTS; i++) {
    Card *c = &g.cards[i];
    if (!c->used || !c->icon) continue;
    if (c->phase == PH_EXIT) {
      if (g.animating && g.t < 300) disc(ctx, c->rail_from, c->icon);
      continue;
    }
    any = true;
    disc(ctx, anim_point(c->rail_from, c->rail_to, e), c->icon);
  }
  if (!any && g.time_mode == 0) {
    // Idle complications: weather and watch battery.
    int n = g.wx_icon ? 2 : 1, k = 0;
    if (g.wx_icon) {
      GPoint p = geom_rail_point(k++, n, false);
      disc(ctx, GPoint(p.x, p.y - 8), g.wx_icon);
      text(ctx, g.wx_text, FONT_KEY_GOTHIC_14_BOLD, GRect(p.x - 24, p.y + 3, 48, 18), GTextAlignmentCenter, GColorWhite);
    }
    GPoint p = geom_rail_point(k, n, false);
    disc(ctx, GPoint(p.x, p.y - 8), ICON_BATTERY);
    char pct[8];
    snprintf(pct, sizeof pct, "%d%%", battery_state_service_peek().charge_percent);
    text(ctx, pct, FONT_KEY_GOTHIC_14_BOLD, GRect(p.x - 24, p.y + 3, 48, 18), GTextAlignmentCenter, GColorWhite);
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
  layer_destroy(s_canvas);
  s_canvas = NULL;
}
