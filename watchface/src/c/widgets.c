#include "common.h"

// What the rail shows when there are no cards: up to three small widgets, as TimeStyle's sidebar
// does, riding the rail's orbit. And a status icon over the time when the phone is away or quiet
// time is on.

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

static void fit_icon(GContext *ctx, int icon, int cy) {
  int l, r;
  lens(cy - ICON_SIZE / 2, cy + ICON_SIZE / 2, &l, &r);
  int cx = r - l >= ICON_SIZE ? (l + r) / 2 : l + ICON_SIZE / 2;
  icon_draw(ctx, icon, GPoint(cx, cy));
}

// An icon over a value; c.y is the middle of the pair.
static void icon_value(GContext *ctx, GPoint c, int icon, const char *value, GColor col) {
  fit_icon(ctx, icon, c.y - 8);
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

static bool draw_widget(GContext *ctx, int type, GPoint c, GColor col) {
  char buf[16];
  time_t now = time(NULL);
  struct tm *t = localtime(&now);
  switch (type) {
    case W_WEATHER:
      if (!g.wx_icon) return false;
      icon_value(ctx, c, g.wx_icon, g.wx_text, col);
      return true;
    case W_FORECAST:
      if (!g.wx_icon || !g.wx_hilo[0]) return false;
      icon_value(ctx, c, g.wx_icon, g.wx_hilo, col);
      return true;
    case W_BATTERY: {
      BatteryChargeState b = battery_state_service_peek();
      snprintf(buf, sizeof buf, "%d%%", b.charge_percent);
      icon_value(ctx, c, ICON_BATTERY, buf, col);
      return true;
    }
    case W_DATE: {
      char day[8];
      strftime(day, sizeof day, "%a", t);
      for (char *p = day; *p; p++) if (*p >= 'a' && *p <= 'z') *p -= 32;
      snprintf(buf, sizeof buf, "%d", t->tm_mday);
      word_number(ctx, c, day, buf, col);
      return true;
    }
    case W_WEEK:
      strftime(buf, sizeof buf, "%V", t);
      word_number(ctx, c, "WEEK", buf, col);
      return true;
    case W_STEPS: {
      int v = health_today(HealthMetricStepCount);
      if (v < 0) return false;
      if (v >= 10000) snprintf(buf, sizeof buf, "%dk", v / 1000);
      else if (v >= 1000) snprintf(buf, sizeof buf, "%d.%dk", v / 1000, v % 1000 / 100);
      else snprintf(buf, sizeof buf, "%d", v);
      icon_value(ctx, c, ICON_STEPS, buf, col);
      return true;
    }
    case W_SLEEP: {
      int v = health_today(g.cfg.restful ? HealthMetricSleepRestfulSeconds : HealthMetricSleepSeconds);
      if (v < 0) return false;
      snprintf(buf, sizeof buf, "%dh%02d", v / 3600, v % 3600 / 60);
      icon_value(ctx, c, ICON_SLEEP, buf, col);
      return true;
    }
    case W_DISTANCE: {
      int v = health_today(HealthMetricWalkedDistanceMeters);
      if (v < 0) return false;
      int tenths = g.cfg.metric ? v / 100 : v * 10 / 1609;
      snprintf(buf, sizeof buf, "%d.%d%s", tenths / 10, tenths % 10, g.cfg.metric ? "km" : "mi");
      icon_value(ctx, c, ICON_DISTANCE, buf, col);
      return true;
    }
    case W_WORLD: {
      if (!g.alt_name[0]) return false;
      time_t there = now + g.alt_offset * 60;
      struct tm *u = gmtime(&there);
      fmt_clock(buf, sizeof buf, u->tm_hour * 60 + u->tm_min);
      fit(ctx, g.alt_name, c.y - 16, F14, F14, col);
      fit(ctx, buf, c.y - 1, F18, F14, col);
      return true;
    }
    case W_SUN: {
      if (g.sunrise < 0 || g.sunset < 0) return false;
      int m = t->tm_hour * 60 + t->tm_min;
      bool rise = m < g.sunrise || m >= g.sunset;
      fmt_clock(buf, sizeof buf, rise ? g.sunrise : g.sunset);
      icon_value(ctx, c, rise ? ICON_SUNRISE : ICON_SUNSET, buf, col);
      return true;
    }
    case W_PRECIP:
      if (g.wx_precip < 0) return false;
      snprintf(buf, sizeof buf, "%d%%", g.wx_precip);
      icon_value(ctx, c, ICON_RAIN, buf, col);
      return true;
    case W_UV:
      if (g.wx_uv < 0) return false;
      snprintf(buf, sizeof buf, "UV %d", g.wx_uv);
      icon_value(ctx, c, ICON_SUN, buf, col);
      return true;
    default:
      return false;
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

// The phone is away, or quiet time is on: an icon over the time, as TimeStyle's status icons.
void status_draw(GContext *ctx) {
  if (!g.cfg.status || g.time_mode != 0) return;
  int icon = !connection_service_peek_pebble_app_connection() ? ICON_DISCONNECTED
             : quiet_time_is_active() ? ICON_MOON : 0;
  if (!icon) return;
  GPoint c = geo.round ? GPoint(112, 20) : GPoint(geo.rail_x / 2, 12);
  icon_draw(ctx, icon, c);
}
