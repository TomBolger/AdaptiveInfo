#include "common.h"

// What the rail shows when there are no cards: up to three small widgets, as TimeStyle's sidebar
// does, riding the rail's orbit. And a status icon over the time when the phone is away or quiet
// time is on.

static void label(GContext *ctx, const char *s, const char *font, GPoint c, int dy, int h, GColor col) {
  graphics_context_set_text_color(ctx, col);
  graphics_draw_text(ctx, s, fonts_get_system_font(font), GRect(c.x - 30, c.y + dy, 60, h),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
}

// An icon over a value, centred on c.
static void icon_value(GContext *ctx, GPoint c, int icon, const char *value, GColor col) {
  icon_draw(ctx, icon, GPoint(c.x, c.y - 9));
  label(ctx, value, FONT_KEY_GOTHIC_18_BOLD, c, 1, 22, col);
}

// A word over a big number, centred on c.
static void word_number(GContext *ctx, GPoint c, const char *word, const char *num, GColor col) {
  label(ctx, word, FONT_KEY_GOTHIC_14_BOLD, c, -24, 16, col);
  label(ctx, num, FONT_KEY_LECO_26_BOLD_NUMBERS_AM_PM, c, -8, 30, col);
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
      label(ctx, g.alt_name, FONT_KEY_GOTHIC_14_BOLD, c, -22, 16, col);
      label(ctx, buf, FONT_KEY_GOTHIC_18_BOLD, c, -8, 22, col);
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

static GPoint spot(int index, int count) {
  if (geo.round) return geom_rail_point(index, count, false);
  return GPoint(geo.rail_c.x, geo.screen.size.h / 2 + (index * 2 - (count - 1)) * 27);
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
  GPoint c = geo.round ? GPoint(108, 25) : GPoint(geo.rail_x / 2, 16);
  icon_draw(ctx, icon, c);
}
