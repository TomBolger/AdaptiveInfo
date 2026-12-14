#include "common.h"

// What the rail shows when there are no cards: up to three small widgets, as TimeStyle's sidebar
// does, riding the rail's orbit, with TimeStyle's own sidebar icons (MIT, resources/timestyle).
// With cards up, the first two ride beside the clock in the top bar, compact. And a status icon
// over the time when the phone is away or quiet time is on.

// ---- TimeStyle's icons ---------------------------------------------------------------------
enum { TS_NONE, TS_CLEAR_DAY, TS_CLEAR_NIGHT, TS_CLOUDY, TS_PARTLY, TS_PARTLY_NIGHT, TS_LIGHT_RAIN,
       TS_HEAVY_RAIN, TS_LIGHT_SNOW, TS_HEAVY_SNOW, TS_RAIN_SNOW, TS_THUNDER, TS_WEATHER, TS_SUNRISE,
       TS_SUNSET, TS_DATE, TS_BATTERY, TS_CHARGE, TS_STEPS, TS_SLEEP, TS_DISTANCE, TS_COUNT };

static const uint32_t s_ts_res[TS_COUNT] = {
  0, RESOURCE_ID_TS_CLEAR_DAY, RESOURCE_ID_TS_CLEAR_NIGHT, RESOURCE_ID_TS_CLOUDY_DAY, RESOURCE_ID_TS_PARTLY_CLOUDY,
  RESOURCE_ID_TS_PARTLY_CLOUDY_NIGHT, RESOURCE_ID_TS_LIGHT_RAIN, RESOURCE_ID_TS_HEAVY_RAIN, RESOURCE_ID_TS_LIGHT_SNOW,
  RESOURCE_ID_TS_HEAVY_SNOW, RESOURCE_ID_TS_RAINING_AND_SNOWING, RESOURCE_ID_TS_THUNDERSTORM, RESOURCE_ID_TS_WEATHER_GENERIC,
  RESOURCE_ID_TS_SUNRISE, RESOURCE_ID_TS_SUNSET, RESOURCE_ID_TS_DATE_BG, RESOURCE_ID_TS_BATTERY_BG,
  RESOURCE_ID_TS_BATTERY_CHARGE, RESOURCE_ID_TS_HEALTH_STEPS, RESOURCE_ID_TS_HEALTH_SLEEP, RESOURCE_ID_TS_DISTANCE,
};

// Icons come in three sizes: ICON_SIZE (25) on the rail, and 20 or 15 beside the clock when 25
// doesn't fit there.
#define MID 20
#define SMALL 15
static const int SIZES[3] = { ICON_SIZE, MID, SMALL };
static int size_slot(int n) { return n >= ICON_SIZE ? 0 : n >= MID ? 1 : 2; }
static GDrawCommandImage *s_ts[3][TS_COUNT];

static void scale_cmd(GDrawCommand *c, int k) {   // k: 1/1000ths
  for (int i = 0; i < gdraw_command_get_num_points(c); i++) {
    GPoint p = gdraw_command_get_point(c, i);
    gdraw_command_set_point(c, i, GPoint(p.x * k / 1000, p.y * k / 1000));
  }
  if (gdraw_command_get_type(c) == GDrawCommandTypeCircle) gdraw_command_set_radius(c, gdraw_command_get_radius(c) * k / 1000);
  int sw = gdraw_command_get_stroke_width(c);
  if (sw) gdraw_command_set_stroke_width(c, sw * k / 1000 > 0 ? sw * k / 1000 : 1);
}

static bool scale_it(GDrawCommand *c, uint32_t i, void *ctx) { scale_cmd(c, (int)(intptr_t)ctx); return true; }

static GDrawCommandImage *ts_image(int id, int size) {
  if (id <= 0 || id >= TS_COUNT) return NULL;
  int z = size_slot(size);
  GDrawCommandImage **slot = &s_ts[z][id];
  if (!*slot) {
    *slot = gdraw_command_image_create_with_resource(s_ts_res[id]);
    if (*slot && z) {
      int n = SIZES[z], k = n * 1000 / ICON_SIZE;
      gdraw_command_list_iterate(gdraw_command_image_get_command_list(*slot), scale_it, (void *)(intptr_t)k);
      gdraw_command_image_set_bounds_size(*slot, GSize(n, n));
    }
  }
  return *slot;
}

// TimeStyle's colouring: white icons with dark outlines, on any rail and any face, so they read as
// little white stickers whatever colour is under them (outlines in the rail's text colour let a
// dark rail show through them, which looked hollow).
typedef struct { GColor fill, stroke; } Ink;
static bool recolor_it(GDrawCommand *c, uint32_t i, void *ctx) {
  Ink *ink = ctx;
  if (gdraw_command_get_fill_color(c).a) gdraw_command_set_fill_color(c, ink->fill);
  if (gdraw_command_get_stroke_color(c).a) gdraw_command_set_stroke_color(c, ink->stroke);
  return true;
}

static Ink ink_for(GColor text, GColor under) {
  (void)text; (void)under;
  return (Ink){ GColorWhite, GColorBlack };
}

// Draws TimeStyle icon `id` with its top-left at p.
static void ts_draw(GContext *ctx, int id, GPoint p, int size, Ink ink) {
  GDrawCommandImage *img = ts_image(id, size);
  if (!img) return;
  gdraw_command_list_iterate(gdraw_command_image_get_command_list(img), recolor_it, &ink);
  gdraw_command_image_draw(ctx, img, p);
}

// The battery: TimeStyle's outline with the level filled in (red at 20% or less), or its bolt
// while charging.
static void ts_battery(GContext *ctx, GPoint p, int size, Ink ink) {
  BatteryChargeState b = battery_state_service_peek();
  ts_draw(ctx, TS_BATTERY, p, size, ink);
  if (b.is_charging) { ts_draw(ctx, TS_CHARGE, p, size, (Ink){ ink.stroke, ink.fill }); return; }
  int n = SIZES[size_slot(size)];
  int w = (18 * n / ICON_SIZE) * b.charge_percent / 100;
  graphics_context_set_fill_color(ctx, b.charge_percent <= 20 ? GColorRed : ink.stroke);
  graphics_fill_rect(ctx, GRect(p.x + 3 * n / ICON_SIZE, p.y + 8 * n / ICON_SIZE, w, n * 8 / ICON_SIZE > 2 ? n * 8 / ICON_SIZE : 2), 0, GCornerNone);
}

static int ts_weather(int icon) {
  switch (icon) {
    case ICON_SUN: return TS_CLEAR_DAY;
    case ICON_MOON: return TS_CLEAR_NIGHT;
    case ICON_CLOUD: return TS_CLOUDY;
    case ICON_PARTLY: return TS_PARTLY;
    case ICON_RAIN: return TS_LIGHT_RAIN;
    case ICON_SNOW: return TS_LIGHT_SNOW;
    case ICON_BOLT: return TS_THUNDER;
    default: return TS_WEATHER;
  }
}

void widgets_deinit(void) {
  for (int z = 0; z < 3; z++)
    for (int i = 1; i < TS_COUNT; i++) {
      if (s_ts[z][i]) gdraw_command_image_destroy(s_ts[z][i]);
      s_ts[z][i] = NULL;
    }
}

// Room in the rail for rows y0..y1: from the rail's edge to the display's.
static void lens(int y0, int y1, int *l, int *r) {
  if (!geo.round) { *l = geo.rail_x + 2; *r = geo.screen.size.w - 2; return; }
  int a = geom_rail_left(y0, 0), b = geom_rail_left(y1, 0);
  *l = (a > b ? a : b) + 3;
  int d0 = y0 - geo.center.y, d1 = y1 - geo.center.y;
  int far = d0 * d0 > d1 * d1 ? d0 : d1;
  *r = geo.center.x + isqrt(geo.radius * geo.radius - far * far) - 2;
}

// Ink rows of a system font drawn in a box at y: its caps start `dy` down and are `h` tall.
typedef struct { const char *key; int8_t dy, h; } Face;
static const Face F14 = { FONT_KEY_GOTHIC_14_BOLD, 4, 10 };
static const Face F18 = { FONT_KEY_GOTHIC_18_BOLD, 5, 13 };
static const Face F24 = { FONT_KEY_GOTHIC_24_BOLD, 7, 17 };
static const Face L26 = { FONT_KEY_LECO_26_BOLD_NUMBERS_AM_PM, 4, 19 };

static Ink rail_ink(GColor col) { return ink_for(col, ui_rail()); }

static void fmt_clock(char *buf, int n, int minutes_of_day) {
  int h = minutes_of_day / 60 % 24, m = minutes_of_day % 60;
  if (!clock_is_24h_style()) { h %= 12; if (!h) h = 12; }
  snprintf(buf, n, "%d:%02d", h, m);
}

static int health_today(HealthMetric metric) {
  time_t start = time_start_of_today(), end = time(NULL);
  HealthServiceAccessibilityMask mask = health_service_metric_accessible(metric, start, end);
  if (!(mask & HealthServiceAccessibilityMaskAvailable)) return -1;
  return (int)health_service_sum_today(metric);
}

// What a widget shows: a TimeStyle icon (TS_DATE and TS_BATTERY are drawn specially), its value,
// and for some a word (WEEK, a city). False when there's nothing to show yet.
typedef struct { int ts; char text[16]; char word[12]; } Parts;

static bool parts(int type, Parts *o) {
  time_t now = time(NULL);
  struct tm *t = localtime(&now);
  o->ts = 0; o->text[0] = o->word[0] = 0;
  switch (type) {
    case W_WEATHER:
      if (!g.wx_icon) return false;
      o->ts = ts_weather(g.wx_icon);
      snprintf(o->text, sizeof o->text, "%s", g.wx_text);
      return true;
    case W_FORECAST:
      if (!g.wx_icon || !g.wx_hilo[0]) return false;
      o->ts = ts_weather(g.wx_icon);
      snprintf(o->text, sizeof o->text, "%s", g.wx_hilo);
      return true;
    case W_BATTERY:
      o->ts = TS_BATTERY;
      snprintf(o->text, sizeof o->text, "%d%%", battery_state_service_peek().charge_percent);
      return true;
    case W_DATE:
      o->ts = TS_DATE;
      strftime(o->word, sizeof o->word, "%a", t);
      for (char *p = o->word; *p; p++) if (*p >= 'a' && *p <= 'z') *p -= 32;
      snprintf(o->text, sizeof o->text, "%d", t->tm_mday);
      return true;
    case W_WEEK:
      snprintf(o->word, sizeof o->word, "WEEK");
      strftime(o->text, sizeof o->text, "%V", t);
      return true;
    case W_STEPS: {
      int v = health_today(HealthMetricStepCount);
      if (v < 0) return false;
      if (v >= 10000) snprintf(o->text, sizeof o->text, "%dk", v / 1000);
      else if (v >= 1000) snprintf(o->text, sizeof o->text, "%d.%dk", v / 1000, v % 1000 / 100);
      else snprintf(o->text, sizeof o->text, "%d", v);
      o->ts = TS_STEPS;
      return true;
    }
    case W_SLEEP: {
      int v = health_today(g.cfg.restful ? HealthMetricSleepRestfulSeconds : HealthMetricSleepSeconds);
      if (v < 0) return false;
      snprintf(o->text, sizeof o->text, "%dh%02d", v / 3600, v % 3600 / 60);
      o->ts = TS_SLEEP;
      return true;
    }
    case W_DISTANCE: {
      int v = health_today(HealthMetricWalkedDistanceMeters);
      if (v < 0) return false;
      int tenths = g.cfg.metric ? v / 100 : v * 10 / 1609;
      snprintf(o->text, sizeof o->text, "%d.%d%s", tenths / 10, tenths % 10, g.cfg.metric ? "km" : "mi");
      o->ts = TS_DISTANCE;
      return true;
    }
    case W_WORLD: {
      if (!g.alt_name[0]) return false;
      time_t there = now + g.alt_offset * 60;
      struct tm *u = gmtime(&there);
      fmt_clock(o->text, sizeof o->text, u->tm_hour * 60 + u->tm_min);
      snprintf(o->word, sizeof o->word, "%s", g.alt_name);
      return true;
    }
    case W_SUN: {
      if (g.sunrise < 0 || g.sunset < 0) return false;
      int m = t->tm_hour * 60 + t->tm_min;
      bool rise = m < g.sunrise || m >= g.sunset;
      fmt_clock(o->text, sizeof o->text, rise ? g.sunrise : g.sunset);
      o->ts = rise ? TS_SUNRISE : TS_SUNSET;
      return true;
    }
    case W_PRECIP:
      if (g.wx_precip < 0) return false;
      snprintf(o->text, sizeof o->text, "%d%%", g.wx_precip);
      o->ts = TS_LIGHT_RAIN;
      return true;
    case W_UV:
      if (g.wx_uv < 0) return false;
      snprintf(o->text, sizeof o->text, "UV %d", g.wx_uv);
      o->ts = TS_CLEAR_DAY;
      return true;
    default:
      return false;
  }
}

// The calendar page with the day's number on it, top-left at p.
static void date_page(GContext *ctx, GPoint p, const char *num, int size, Ink ink) {
  int n = SIZES[size_slot(size)];
  ts_draw(ctx, TS_DATE, p, n, ink);
  graphics_context_set_text_color(ctx, ink.stroke);
  graphics_draw_text(ctx, num, fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD), GRect(p.x, p.y + (n >= ICON_SIZE ? 5 : n >= MID ? 2 : 0), n, 18),
                     GTextOverflowModeFill, GTextAlignmentCenter, NULL);
}

// Rows a TimeStyle icon actually inks, as offsets from its top-left: its points' extent, with
// half the stroke. The 25px boxes have air in them (the battery is a short bar), which would
// otherwise push its label away from it.
static void icon_ink(int id, int *y0, int *y1) {
  *y0 = 0;
  *y1 = ICON_SIZE;
  GDrawCommandImage *img = ts_image(id, ICON_SIZE);
  if (!img) return;
  GDrawCommandList *list = gdraw_command_image_get_command_list(img);
  int lo = 1000, hi = -1000;
  for (uint32_t i = 0; i < gdraw_command_list_get_num_commands(list); i++) {
    GDrawCommand *c = gdraw_command_list_get_command(list, i);
    int sw = (gdraw_command_get_stroke_width(c) + 1) / 2;
    GDrawCommandType type = gdraw_command_get_type(c);
    int rad = type == GDrawCommandTypeCircle ? gdraw_command_get_radius(c) : 0;
    int q = type == GDrawCommandTypePrecisePath ? 8 : 1;   // precise paths count in 1/8 px
    for (uint16_t k = 0; k < gdraw_command_get_num_points(c); k++) {
      GPoint pt = gdraw_command_get_point(c, k);
      pt.y /= q;
      if (pt.y - sw - rad < lo) lo = pt.y - sw - rad;
      if (pt.y + sw + rad > hi) hi = pt.y + sw + rad;
    }
  }
  if (hi < lo) return;
  *y0 = lo < 0 ? 0 : lo;
  *y1 = hi + 1 > ICON_SIZE ? ICON_SIZE : hi + 1;
}

// A widget on the rail is one piece of type: up to two parts (an icon or the calendar page, and
// text), glued together, centred as a unit on the rail's room at the rows the whole widget takes.
#define GLUE 3   // between a widget's parts
typedef struct { int kind; const char *s; Face f, small; int ts, y0, y1; } Part;   // kind: 0 text, 1 icon, 2 page

static int part_h(const Part *p) { return p->kind ? p->y1 - p->y0 : p->f.h; }

static int text_px(const char *s, Face f) {
  return graphics_text_layout_get_content_size(s, fonts_get_system_font(f.key), GRect(0, 0, 120, 40), GTextOverflowModeFill,
                                               GTextAlignmentLeft).w;
}

// Lays out (and, with draw, draws) widget `type` with its top ink on row `top`. Returns its height,
// 0 when it has nothing to show.
static int widget_at(GContext *ctx, int type, int top, GColor col, bool draw) {
  Parts w;
  if (!parts(type, &w)) return 0;
  Part ps[2];
  int n = 0;
  if (type == W_DATE) {   // TimeStyle's: the weekday over a calendar page with the day's number
    ps[n++] = (Part){ 0, w.word, F14, F14, 0, 0, 0 };
    ps[n++] = (Part){ 2, w.text, F14, F14, TS_DATE, 0, 0 };
  } else if (type == W_WORLD) {
    ps[n++] = (Part){ 0, w.word, F14, F14, 0, 0, 0 };
    ps[n++] = (Part){ 0, w.text, F18, F14, 0, 0, 0 };
  } else if (!w.ts) {   // a word over a big number
    ps[n++] = (Part){ 0, w.word, F14, F14, 0, 0, 0 };
    ps[n++] = (Part){ 0, w.text, L26, F24, 0, 0, 0 };
  } else {              // a TimeStyle icon over its value
    ps[n++] = (Part){ 1, NULL, F14, F14, w.ts, 0, 0 };
    ps[n++] = (Part){ 0, w.text, F18, F14, 0, 0, 0 };
  }
  int h = 0;
  for (int i = 0; i < n; i++) {
    if (ps[i].kind) icon_ink(ps[i].ts, &ps[i].y0, &ps[i].y1);
    h += part_h(&ps[i]) + (i ? GLUE : 0);
  }
  if (!draw) return h;
  int l, r;
  lens(top, top + h, &l, &r);
  int cx = (l + r) / 2, room = r - l;
  Ink ink = rail_ink(col);
  int y = top;
  for (int i = 0; i < n; i++) {
    Part *p = &ps[i];
    int ph = part_h(p), pl, pr;
    lens(y, y + ph, &pl, &pr);
    if (p->kind == 0) {
      Face f = p->f;
      int tw = text_px(p->s, f);
      if (tw > room && p->small.key != f.key) { f = p->small; tw = text_px(p->s, f); }
      int x = cx - tw / 2;
      if (x < pl) x = pl;   // never past the rail's edge into the face; off the glass instead
      graphics_context_set_text_color(ctx, col);
      graphics_draw_text(ctx, p->s, fonts_get_system_font(f.key), GRect(x, y - f.dy, tw + 4, f.h + f.dy + 8),
                         GTextOverflowModeFill, GTextAlignmentLeft, NULL);
    } else {
      int x = cx - ICON_SIZE / 2;
      if (x < pl - 2) x = pl - 2;
      GPoint at = GPoint(x, y - p->y0);
      if (p->kind == 2) date_page(ctx, at, p->s, ICON_SIZE, ink);
      else if (p->ts == TS_BATTERY) ts_battery(ctx, at, ICON_SIZE, ink);
      else ts_draw(ctx, p->ts, at, ICON_SIZE, ink);
    }
    y += ph + GLUE;
  }
  return h;
}

// Centred on c.y.
static bool draw_widget(GContext *ctx, int type, GPoint c, GColor col) {
  int h = widget_at(ctx, type, 0, col, false);
  if (!h) return false;
  widget_at(ctx, type, c.y - h / 2, col, true);
  return true;
}

// ---- Beside the clock -----------------------------------------------------------------------
// With cards up, the first two widgets ride either side of the one-line clock. On round the room
// there is a triangle: narrow at the top of the glass, widest along its bottom, by the cards. Each
// widget tries its layouts, best first, with its pieces sitting on that bottom edge, and takes the
// first that fits: an icon as big as fits beside its value (the value on the outside, the icon by
// the clock), the battery lying along the bottom with its percentage over it, a word over a
// number. One that can't fit at all is left out.

// Room inside the glass over rows y0..y1 (above the middle, the top row is the narrowest).
static void room(int y0, int y1, int *l, int *r) {
  if (!geo.round) { *l = 4; *r = geo.rail_x - 4; return; }
  int far = y0 - geo.center.y;
  if (y1 - geo.center.y > -far) far = y1 - geo.center.y;
  int half = isqrt(geo.radius * geo.radius - far * far);
  *l = geo.center.x - half + 3;
  *r = geo.center.x + half - 3;
}

// Does a piece reaching `w` px out from `edge` (towards the glass) fit at rows top..bottom?
static bool fits(bool left, int edge, int w, int top, int bottom) {
  if (top < 1) return false;
  int l, r;
  room(top, bottom, &l, &r);
  return left ? edge - w >= l : edge + w <= r;
}

// Columns a TimeStyle icon actually inks, as icon_ink does for rows.
static void icon_ink_x(int id, int *x0, int *x1) {
  *x0 = 0;
  *x1 = ICON_SIZE;
  GDrawCommandImage *img = ts_image(id, ICON_SIZE);
  if (!img) return;
  GDrawCommandList *list = gdraw_command_image_get_command_list(img);
  int lo = 1000, hi = -1000;
  for (uint32_t i = 0; i < gdraw_command_list_get_num_commands(list); i++) {
    GDrawCommand *c = gdraw_command_list_get_command(list, i);
    int sw = (gdraw_command_get_stroke_width(c) + 1) / 2;
    GDrawCommandType type = gdraw_command_get_type(c);
    int rad = type == GDrawCommandTypeCircle ? gdraw_command_get_radius(c) : 0;
    int q = type == GDrawCommandTypePrecisePath ? 8 : 1;
    for (uint16_t k = 0; k < gdraw_command_get_num_points(c); k++) {
      GPoint pt = gdraw_command_get_point(c, k);
      pt.x /= q;
      if (pt.x - sw - rad < lo) lo = pt.x - sw - rad;
      if (pt.x + sw + rad > hi) hi = pt.x + sw + rad;
    }
  }
  if (hi < lo) return;
  *x0 = lo < 0 ? 0 : lo;
  *x1 = hi + 1 > ICON_SIZE ? ICON_SIZE : hi + 1;
}

// An icon of size n: the box it inks, scaled from its 25px drawing.
typedef struct { int x0, y0, x1, y1; } Box;
static Box ink_box(int ts, int n) {
  Box b;
  icon_ink(ts, &b.y0, &b.y1);
  icon_ink_x(ts, &b.x0, &b.x1);
  b.x0 = b.x0 * n / ICON_SIZE; b.y0 = b.y0 * n / ICON_SIZE;
  b.x1 = (b.x1 * n + ICON_SIZE - 1) / ICON_SIZE; b.y1 = (b.y1 * n + ICON_SIZE - 1) / ICON_SIZE;
  return b;
}

typedef struct {
  bool left;          // the slot left of the clock (pieces run leftwards from edge), else right
  int edge, bottom;   // the clock-side edge, and the row everything sits on
  GColor col;
  Ink ink;
} Slot;

static void draw_icon(GContext *ctx, const Slot *s, int ts, const char *num, int x, int y, int n) {
  GPoint p = GPoint(x, y);
  if (ts == TS_DATE) date_page(ctx, p, num, n, s->ink);
  else if (ts == TS_BATTERY) ts_battery(ctx, p, n, s->ink);
  else ts_draw(ctx, ts, p, n, s->ink);
}

static void draw_text_at(GContext *ctx, const Slot *s, const char *t, Face f, int x, int ink_top) {
  graphics_context_set_text_color(ctx, s->col);
  graphics_draw_text(ctx, t, fonts_get_system_font(f.key), GRect(x, ink_top - f.dy, text_px(t, f) + 4, f.h + f.dy + 8),
                     GTextOverflowModeFill, GTextAlignmentLeft, NULL);
}

// [value][icon] left of the clock, [icon][value] right of it, both on the bottom row, where the
// room is widest. Sizes and gaps go by the icon's ink, not its 25px box.
static bool lay_row(GContext *ctx, const Slot *s, int ts, const char *num, const char *v, int n, Face f, bool draw) {
  Box k = ink_box(ts, n);
  int iw = k.x1 - k.x0, ih = k.y1 - k.y0, itop = s->bottom - ih, vw = v[0] ? text_px(v, f) : 0;
  int vtop = s->bottom - f.h;
  if (vtop < itop) vtop = itop + (ih - f.h) / 2 > s->bottom - f.h ? s->bottom - f.h : itop + (ih - f.h) / 2;
  int total = iw + (vw ? 2 + vw : 0);
  if (!fits(s->left, s->edge, iw, itop, s->bottom) || (vw && !fits(s->left, s->edge, total, vtop, vtop + f.h))) return false;
  if (!draw) return true;
  int ix = s->left ? s->edge - k.x1 : s->edge - k.x0;   // the icon's drawing origin, ink against the edge
  draw_icon(ctx, s, ts, num, ix, itop - k.y0, n);
  if (vw) draw_text_at(ctx, s, v, f, s->left ? s->edge - iw - 2 - vw : s->edge + iw + 2, vtop);
  return true;
}

// The icon on the bottom row, by the clock; the value over it (centred on it if there's room).
static bool lay_stack(GContext *ctx, const Slot *s, int ts, const char *num, const char *v, int n, Face f, bool draw) {
  Box k = ink_box(ts, n);
  int iw = k.x1 - k.x0, ih = k.y1 - k.y0, itop = s->bottom - ih, vw = text_px(v, f), vtop = itop - GLUE - f.h;
  if (!fits(s->left, s->edge, iw, itop, s->bottom)) return false;
  int il = s->left ? s->edge - iw : s->edge, vx = il + iw / 2 - vw / 2;   // il: the icon's ink, left
  // the value's reach from the edge, centred; else slid in against the clock
  int reach = s->left ? s->edge - vx : vx + vw - s->edge;
  if (!fits(s->left, s->edge, reach, vtop, vtop + f.h)) {
    vx = s->left ? s->edge - vw : s->edge;
    if (!fits(s->left, s->edge, vw, vtop, vtop + f.h)) return false;
  }
  if (!draw) return true;
  draw_icon(ctx, s, ts, num, il - k.x0, itop - k.y0, n);
  draw_text_at(ctx, s, v, f, vx, vtop);
  return true;
}

// A word over a value (WEEK over 49, a city over its time), against the clock.
static bool lay_words(GContext *ctx, const Slot *s, const char *word, const char *v, Face fv, bool draw) {
  int ww = text_px(word, F14), vw = text_px(v, fv), vtop = s->bottom - fv.h, wtop = vtop - GLUE - F14.h;
  int w = ww > vw ? ww : vw;
  if (!fits(s->left, s->edge, w, wtop, s->bottom)) return false;
  if (!draw) return true;
  int cx = s->left ? s->edge - w / 2 : s->edge + w / 2;
  draw_text_at(ctx, s, word, F14, cx - ww / 2, wtop);
  draw_text_at(ctx, s, v, fv, cx - vw / 2, vtop);
  return true;
}

static bool lay_value(GContext *ctx, const Slot *s, const char *v, Face f, bool draw) {
  int vw = text_px(v, f), top = s->bottom - f.h;
  if (!fits(s->left, s->edge, vw, top, s->bottom)) return false;
  if (draw) draw_text_at(ctx, s, v, f, s->left ? s->edge - vw : s->edge, top);
  return true;
}

// The battery beside the clock: a long bar along the bottom row, from the clock out to the
// glass, its cap at the glass end, filled to the charge (red at 20% or less); a bolt in it while
// charging. The percentage sits over the bar, against the glass: "87%", or where that's too wide
// (Time 2's narrow gap by the clock) "87", or none, the bar alone.
#define BAR_H 9
static bool lay_battery(GContext *ctx, const Slot *s, Face f, int pct, bool draw) {
  BatteryChargeState b = battery_state_service_peek();
  char v[8] = "";
  if (pct) snprintf(v, sizeof v, pct == 2 ? "%d%%" : "%d", b.charge_percent);
  int top = s->bottom - BAR_H, l, r;
  room(top, s->bottom, &l, &r);
  int len = (s->left ? s->edge - l : r - s->edge) + 1;   // to the glass at the bar's top row
  int vw = v[0] ? text_px(v, f) : 0, vtop = top - 2 - f.h, vl, vr;   // just over the bar
  room(vtop, vtop + f.h, &vl, &vr);
  if (len < (pct ? 24 : 16) || (s->left ? s->edge + 3 - vl : vr - s->edge + 3) < vw) return false;   // may reach a little towards the clock
  if (!draw) return true;
  int x0 = s->left ? s->edge - len + 1 : s->edge;   // the bar's leftmost column
  GColor fg = s->col;
  // the cap: 2 px, the middle 5 rows, at the glass end
  int body = len - 3, bx = s->left ? x0 + 3 : x0;
  graphics_context_set_fill_color(ctx, fg);
  graphics_fill_rect(ctx, GRect(s->left ? x0 : x0 + len - 2, top + 2, 2, BAR_H - 4), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(bx, top, body, BAR_H), 0, GCornerNone);
  graphics_context_set_fill_color(ctx, ui_bg());
  graphics_fill_rect(ctx, GRect(bx + 1, top + 1, body - 2, BAR_H - 2), 0, GCornerNone);
  // the charge: full rows, the clock end first
  int inner = body - 4, w = inner * b.charge_percent / 100;
  if (b.charge_percent > 0 && w < 1) w = 1;
  graphics_context_set_fill_color(ctx, b.charge_percent <= 20 ? GColorRed : fg);
  if (s->left) graphics_fill_rect(ctx, GRect(bx + 2 + inner - w, top + 2, w, BAR_H - 4), 0, GCornerNone);
  else graphics_fill_rect(ctx, GRect(bx + 2, top + 2, w, BAR_H - 4), 0, GCornerNone);
  if (b.is_charging) {   // a bolt in the middle, in the background colour over the fill
    int cx = bx + body / 2, cy = top + BAR_H / 2;
    GPoint pts[6] = { {cx + 1, top + 1}, {cx - 3, cy + 1}, {cx, cy + 1}, {cx - 1, top + BAR_H - 2}, {cx + 3, cy - 1}, {cx, cy - 1} };
    GPath bolt = { .num_points = 6, .points = pts, .rotation = 0, .offset = GPointZero };
    graphics_context_set_fill_color(ctx, b.charge_percent <= 20 ? fg : ui_bg());
    gpath_draw_filled(ctx, &bolt);
  }
  // the percentage, against the glass
  if (vw) draw_text_at(ctx, s, v, f, s->left ? vl : vr - vw, vtop);
  return true;
}

static void compact(GContext *ctx, int type, const Slot *s) {
  Parts w;
  if (!parts(type, &w)) return;
  const char *v = w.text[0] ? w.text : w.word;
  if (type == W_BATTERY) {
    for (int pct = 2; pct >= 0; pct--)
      if (lay_battery(ctx, s, F14, pct, false)) { lay_battery(ctx, s, F14, pct, true); return; }
    if (lay_value(ctx, s, v, F14, false)) lay_value(ctx, s, v, F14, true);
    return;
  }
  if (type == W_DATE) {   // the calendar page with the weekday beside it: a smaller page before no weekday
    if (w.word[0] && w.word[1]) {   // two letters fit by the clock every day ("Th", "We")
      if (w.word[1] >= 'A' && w.word[1] <= 'Z') w.word[1] += 32;
      w.word[2] = 0;
    }
    for (int z = 0; z < 3; z++)
      if (lay_row(ctx, s, TS_DATE, w.text, w.word, SIZES[z], F14, false)) { lay_row(ctx, s, TS_DATE, w.text, w.word, SIZES[z], F14, true); return; }
    for (int z = 0; z < 3; z++)
      if (lay_stack(ctx, s, TS_DATE, w.text, w.word, SIZES[z], F14, false)) { lay_stack(ctx, s, TS_DATE, w.text, w.word, SIZES[z], F14, true); return; }
    for (int z = 0; z < 3; z++)
      if (lay_row(ctx, s, TS_DATE, w.text, "", SIZES[z], F14, false)) { lay_row(ctx, s, TS_DATE, w.text, "", SIZES[z], F14, true); return; }
    return;
  }
  if (!w.ts) {            // a word and a value
    if (lay_words(ctx, s, w.word, w.text, F18, false)) { lay_words(ctx, s, w.word, w.text, F18, true); return; }
    if (lay_words(ctx, s, w.word, w.text, F14, false)) { lay_words(ctx, s, w.word, w.text, F14, true); return; }
    if (lay_value(ctx, s, v, F14, false)) lay_value(ctx, s, v, F14, true);
    return;
  }
  // An icon and its value: the battery prefers lying along the bottom under its percentage;
  // the rest put the value beside the icon so the icon can be big.
  static const Face *FACES[2] = { &F18, &F14 };
  bool stack_first = w.ts == TS_BATTERY;
  for (int pass = 0; pass < 2; pass++) {
    bool stack = stack_first ? pass == 0 : pass == 1;
    for (int z = 0; z < 3; z++)
      for (int k = 0; k < 2; k++) {
        bool ok = stack ? lay_stack(ctx, s, w.ts, NULL, v, SIZES[z], *FACES[k], false)
                        : lay_row(ctx, s, w.ts, NULL, v, SIZES[z], *FACES[k], false);
        if (!ok) continue;
        if (stack) lay_stack(ctx, s, w.ts, NULL, v, SIZES[z], *FACES[k], true);
        else lay_row(ctx, s, w.ts, NULL, v, SIZES[z], *FACES[k], true);
        return;
      }
  }
  if (lay_value(ctx, s, v, F18, false)) { lay_value(ctx, s, v, F18, true); return; }
  if (lay_value(ctx, s, v, F14, false)) lay_value(ctx, s, v, F14, true);
}

// cl, cr: the one-line clock's left and right ink; bottom: the row the widgets sit on.
void widgets_header(GContext *ctx, int cl, int cr, int bottom) {
  GColor col = ui_fg();
  Ink ink = ink_for(col, ui_bg());
  int n = 0;
  for (int i = 0; i < 3 && n < 2; i++) {
    if (!g.cfg.widgets[i]) continue;
    Slot s = { n == 0, n == 0 ? cl - 5 : cr + 5, bottom, col, ink };
    compact(ctx, g.cfg.widgets[i], &s);
    n++;
  }
}

// Middle of the index-th of `count` widgets: stacked down the middle of the rail, where the
// mandorla is widest.
static GPoint spot(int index, int count) {
  int step = geo.round ? 43 : 54;
  return GPoint(geo.rail_c.x, geo.center.y + 2 + (index * 2 - (count - 1)) * step / 2);
}

void widgets_draw(GContext *ctx) {
  int n = 0;
  for (int i = 0; i < 3; i++) if (g.cfg.widgets[i]) n++;
  GColor col = ui_rail_text();
  int k = 0;
  for (int i = 0; i < 3; i++) {
    if (!g.cfg.widgets[i]) continue;
    draw_widget(ctx, g.cfg.widgets[i], spot(k++, n), col);
  }
}

// Driving keeps the face's rail: the time in its middle, where it's widest (clock.c), and the
// first two widgets you chose above and below it, drawn as they are on the idle rail.
void widgets_nav(GContext *ctx) {
  GColor col = ui_rail_text();
  int cy = geo.center.y + 2, half = 22, sep = geo.round ? 9 : 12, k = 0;   // the time: cy +- half (clock.c)
  for (int i = 0; i < 3 && k < 2; i++) {
    if (!g.cfg.widgets[i]) continue;
    int h = widget_at(ctx, g.cfg.widgets[i], 0, col, false);
    if (!h) continue;
    widget_at(ctx, g.cfg.widgets[i], k == 0 ? cy - half - sep - h : cy + half + sep, col, true);
    k++;
  }
}

// The phone is away, or quiet time is on: an icon over the time, as TimeStyle's status icons.
void status_draw(GContext *ctx) {
  if (!g.cfg.status || g.time_mode != 0) return;
  int icon = !connection_service_peek_pebble_app_connection() ? ICON_DISCONNECTED
             : quiet_time_is_active() ? ICON_MOON : 0;
  if (!icon) return;
  GPoint c = geo.round ? GPoint(112, 20) : GPoint(geo.rail_x / 2, 12);
  icon_draw(ctx, icon, c);
}
