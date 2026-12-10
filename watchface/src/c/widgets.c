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

#define SMALL 15        // the compact icons beside the clock
#define SMALL_PAGE 20   // ... and the compact calendar page, which has a number to hold
static int small_size(int id) { return id == TS_DATE ? SMALL_PAGE : SMALL; }
static GDrawCommandImage *s_ts[TS_COUNT], *s_ts_small[TS_COUNT];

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

static GDrawCommandImage *ts_image(int id, bool small) {
  if (id <= 0 || id >= TS_COUNT) return NULL;
  GDrawCommandImage **slot = small ? &s_ts_small[id] : &s_ts[id];
  if (!*slot) {
    *slot = gdraw_command_image_create_with_resource(s_ts_res[id]);
    if (*slot && small) {
      int n = small_size(id), k = n * 1000 / ICON_SIZE;
      gdraw_command_list_iterate(gdraw_command_image_get_command_list(*slot), scale_it, (void *)(intptr_t)k);
      gdraw_command_image_set_bounds_size(*slot, GSize(n, n));
    }
  }
  return *slot;
}

// TimeStyle's colouring: on a light rail the icons are white with dark outlines; on a dark one,
// outlines in the text colour over the rail's own colour.
typedef struct { GColor fill, stroke; } Ink;
static bool recolor_it(GDrawCommand *c, uint32_t i, void *ctx) {
  Ink *ink = ctx;
  if (gdraw_command_get_fill_color(c).a) gdraw_command_set_fill_color(c, ink->fill);
  if (gdraw_command_get_stroke_color(c).a) gdraw_command_set_stroke_color(c, ink->stroke);
  return true;
}

static Ink ink_for(GColor text, GColor under) {
  bool dark_text = gcolor_equal(text, GColorBlack);
  return (Ink){ dark_text ? GColorWhite : under, text };
}

// Draws TimeStyle icon `id` with its top-left at p.
static void ts_draw(GContext *ctx, int id, GPoint p, bool small, Ink ink) {
  GDrawCommandImage *img = ts_image(id, small);
  if (!img) return;
  gdraw_command_list_iterate(gdraw_command_image_get_command_list(img), recolor_it, &ink);
  gdraw_command_image_draw(ctx, img, p);
}

// The battery: TimeStyle's outline with the level filled in (red at 20% or less), or its bolt
// while charging.
static void ts_battery(GContext *ctx, GPoint p, bool small, Ink ink) {
  BatteryChargeState b = battery_state_service_peek();
  ts_draw(ctx, TS_BATTERY, p, small, ink);
  if (b.is_charging) { ts_draw(ctx, TS_CHARGE, p, small, (Ink){ ink.stroke, ink.fill }); return; }
  int n = small ? SMALL : ICON_SIZE;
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
  for (int i = 1; i < TS_COUNT; i++) {
    if (s_ts[i]) gdraw_command_image_destroy(s_ts[i]);
    if (s_ts_small[i]) gdraw_command_image_destroy(s_ts_small[i]);
    s_ts[i] = s_ts_small[i] = NULL;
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

// A line of text whose caps start on row `top`, centred in the rail's room at those rows. Too wide,
// it tries `small`; still too wide, it starts at the rail's edge and runs off the display's side
// rather than into the face.
static void fit(GContext *ctx, const char *s, int top, Face face, Face small, GColor col) {
  for (int pass = 0; pass < 2; pass++) {
    Face f = pass ? small : face;
    int l, r;
    lens(top, top + f.h, &l, &r);
    GFont font = fonts_get_system_font(f.key);
    int w = graphics_text_layout_get_content_size(s, font, GRect(0, 0, 120, 40), GTextOverflowModeFill,
                                                  GTextAlignmentLeft).w;
    if (w > r - l && pass == 0 && small.key != face.key) continue;
    int x = w <= r - l ? l + (r - l - w) / 2 : l;
    graphics_context_set_text_color(ctx, col);
    graphics_draw_text(ctx, s, font, GRect(x, top - f.dy, w + 4, f.h + f.dy + 8), GTextOverflowModeFill,
                       GTextAlignmentLeft, NULL);
    return;
  }
}

// Top-left for a full-size icon centred in the rail's room at rows cy +- 12.
static GPoint icon_spot(int cy) {
  int l, r;
  lens(cy - ICON_SIZE / 2, cy + ICON_SIZE / 2, &l, &r);
  int cx = r - l >= ICON_SIZE ? (l + r) / 2 : l + ICON_SIZE / 2;
  return GPoint(cx - ICON_SIZE / 2, cy - ICON_SIZE / 2);
}

static Ink rail_ink(GColor col) { return ink_for(col, ui_rail()); }

// A TimeStyle icon over a value; c.y is the middle of the pair.
static void icon_value(GContext *ctx, GPoint c, int ts, const char *value, GColor col) {
  ts_draw(ctx, ts, icon_spot(c.y - 9), false, rail_ink(col));
  fit(ctx, value, c.y + 7, F18, F14, col);
}

// A word over a big number.
static void word_number(GContext *ctx, GPoint c, const char *word, const char *num, GColor col) {
  fit(ctx, word, c.y - 18, F14, F14, col);
  fit(ctx, num, c.y - 3, L26, F24, col);
}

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
static void date_page(GContext *ctx, GPoint p, const char *num, bool small, Ink ink) {
  int n = small ? SMALL_PAGE : ICON_SIZE;
  ts_draw(ctx, TS_DATE, p, small, ink);
  graphics_context_set_text_color(ctx, ink.stroke);
  graphics_draw_text(ctx, num, fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD), GRect(p.x, p.y + (small ? 2 : 5), n, 18),
                     GTextOverflowModeFill, GTextAlignmentCenter, NULL);
}

static bool draw_widget(GContext *ctx, int type, GPoint c, GColor col) {
  Parts w;
  if (!parts(type, &w)) return false;
  Ink ink = rail_ink(col);
  if (type == W_DATE) {   // TimeStyle's: the weekday over a calendar page with the day's number
    fit(ctx, w.word, c.y - 20, F14, F14, col);
    date_page(ctx, icon_spot(c.y + 8), w.text, false, ink);
  } else if (type == W_WORLD) {
    fit(ctx, w.word, c.y - 16, F14, F14, col);
    fit(ctx, w.text, c.y - 1, F18, F14, col);
  } else if (!w.ts) {
    word_number(ctx, c, w.word, w.text, col);
  } else {
    if (w.ts == TS_BATTERY) ts_battery(ctx, icon_spot(c.y - 9), false, ink);
    else ts_draw(ctx, w.ts, icon_spot(c.y - 9), false, ink);
    fit(ctx, w.text, c.y + 7, F18, F14, col);
  }
  return true;
}

// ---- Beside the clock -----------------------------------------------------------------------
// With cards up, the first two widgets ride either side of the one-line clock, compact: a small
// icon and the value on one row (the date keeps its page). Each is sized to the room left at its
// rows (round: inside the glass); one that can't fit at all is left out.

static void room(int y0, int y1, int *l, int *r) {
  if (!geo.round) { *l = 4; *r = geo.rail_x - 4; return; }
  int far = y0 - geo.center.y;
  if (y1 - geo.center.y > -far) far = y1 - geo.center.y;
  int half = isqrt(geo.radius * geo.radius - far * far);
  *l = geo.center.x - half + 2;
  *r = geo.center.x + half - 2;
}

static int text_w(const char *s, const char *font) {
  return graphics_text_layout_get_content_size(s, fonts_get_system_font(font), GRect(0, 0, 120, 30),
                                               GTextOverflowModeFill, GTextAlignmentLeft).w;
}

// left: the slot left of the clock (ends at `edge`); else right of it (starts at `edge`).
static void compact(GContext *ctx, int type, bool left, int edge, int cy, GColor col, Ink ink) {
  Parts w;
  if (!parts(type, &w)) return;
  if (type == W_DATE) {   // the page, and the weekday if there's room
    int top = cy - SMALL_PAGE / 2, l, r;
    room(top, top + SMALL_PAGE, &l, &r);
    int ww = text_w(w.word, FONT_KEY_GOTHIC_14_BOLD), need = SMALL_PAGE + 3 + ww;
    bool word = (left ? edge - l : r - edge) >= need;
    int width = word ? need : SMALL_PAGE;
    if ((left ? edge - l : r - edge) < SMALL_PAGE) return;
    int x = left ? edge - width : edge;
    if (word) {
      graphics_context_set_text_color(ctx, col);
      graphics_draw_text(ctx, w.word, fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD), GRect(x, cy - 10, ww + 4, 18),
                         GTextOverflowModeFill, GTextAlignmentLeft, NULL);
      x += ww + 3;
    }
    date_page(ctx, GPoint(x, top), w.text, true, ink);
    return;
  }
  // Icon and value on one row; else the icon over the value, as in TimeStyle's sidebar; else
  // the value alone.
  const char *txt = w.text[0] ? w.text : w.word;
  const char *F = FONT_KEY_GOTHIC_14_BOLD;
  int tw = text_w(txt, F), l, r;
  graphics_context_set_text_color(ctx, col);
  room(cy - 8, cy + 8, &l, &r);
  int avail = left ? edge - l : r - edge, need = SMALL + 2 + tw;
  if (w.ts && need <= avail) {
    int x = left ? edge - need : edge;
    GPoint p = GPoint(x, cy - SMALL / 2);
    if (w.ts == TS_BATTERY) ts_battery(ctx, p, true, ink); else ts_draw(ctx, w.ts, p, true, ink);
    graphics_draw_text(ctx, txt, fonts_get_system_font(F), GRect(x + SMALL + 2, cy - 9, tw + 4, 20), GTextOverflowModeFill,
                       GTextAlignmentLeft, NULL);
    return;
  }
  room(cy - SMALL - 1, cy + 12, &l, &r);
  avail = left ? edge - l : r - edge;
  int col_w = tw > SMALL ? tw : SMALL;
  if (w.ts && col_w <= avail) {
    int mid = left ? edge - col_w / 2 : edge + col_w / 2;
    GPoint p = GPoint(mid - SMALL / 2, cy - SMALL - 1);
    if (w.ts == TS_BATTERY) ts_battery(ctx, p, true, ink); else ts_draw(ctx, w.ts, p, true, ink);
    graphics_draw_text(ctx, txt, fonts_get_system_font(F), GRect(mid - tw / 2 - 2, cy - 2, tw + 4, 20), GTextOverflowModeFill,
                       GTextAlignmentCenter, NULL);
    return;
  }
  room(cy - 6, cy + 6, &l, &r);
  if (tw <= (left ? edge - l : r - edge))
    graphics_draw_text(ctx, txt, fonts_get_system_font(F), GRect(left ? edge - tw : edge, cy - 9, tw + 4, 20),
                       GTextOverflowModeFill, GTextAlignmentLeft, NULL);
}

// cl, cr: the one-line clock's left and right ink; cy: the row the widgets centre on.
void widgets_header(GContext *ctx, int cl, int cr, int cy) {
  GColor col = ui_fg();
  Ink ink = ink_for(col, ui_bg());
  int n = 0;
  for (int i = 0; i < 3 && n < 2; i++) {
    if (!g.cfg.widgets[i]) continue;
    compact(ctx, g.cfg.widgets[i], n == 0, n == 0 ? cl - 5 : cr + 5, cy, col, ink);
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

// The driving view keeps the face's rail: the time in the middle of it, where it's widest, and the
// first two widgets you chose above and below, so it's still your watch. top..bottom: the rows of
// the rail left uncovered by the turn banner and the trip bar.
void widgets_drive(GContext *ctx, int top, int bottom) {
  graphics_context_set_fill_color(ctx, ui_rail());
  if (geo.round) graphics_fill_circle(ctx, geo.rail_c, geo.rail_r);
  else graphics_fill_rect(ctx, GRect(geo.rail_x, 0, geo.screen.size.w - geo.rail_x, geo.screen.size.h), 0, GCornerNone);
  GColor col = ui_rail_text();
  time_t now = time(NULL);
  struct tm *t = localtime(&now);
  bool h24 = g.cfg.hours24 == 2 || (g.cfg.hours24 == 0 && clock_is_24h_style());
  int h = t->tm_hour;
  if (!h24) { h %= 12; if (!h) h = 12; }
  // Three rows (widget, time, widget) when there's room for them; else the time and one widget.
  int step = (bottom - top - 56) / 2, max = geo.round ? 46 : 62;
  if (step > max) step = max;
  bool three = step >= 40;
  int cy = (top + bottom) / 2 - 3;
  int ty = three ? cy : cy - 22;            // the time's middle
  if (geo.round) {
    char buf[8];
    snprintf(buf, sizeof buf, "%d:%02d", h, t->tm_min);
    fit(ctx, buf, ty - F24.h / 2, F24, F18, col);
  } else {   // the bar is narrow: hours over minutes
    char hh[4], mm[4];
    snprintf(hh, sizeof hh, h24 ? "%02d" : "%d", h);
    snprintf(mm, sizeof mm, "%02d", t->tm_min);
    fit(ctx, hh, ty - F24.h - 3, F24, F18, col);
    fit(ctx, mm, ty + 3, F24, F18, col);
  }
  int k = 0;
  for (int i = 0; i < 3 && k < (three ? 2 : 1); i++) {
    if (!g.cfg.widgets[i]) continue;
    int y = !three ? cy + 30 : k == 0 ? cy - step : cy + step;
    if (draw_widget(ctx, g.cfg.widgets[i], GPoint(geo.rail_c.x, y), col)) k++;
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
