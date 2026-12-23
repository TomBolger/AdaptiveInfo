#include "common.h"

State g;
static Window *s_window;

static bool s_plugged;
static void battery(BatteryChargeState s) {
  if (s_plugged && !s.is_plugged) comm_note_unplug();
  s_plugged = s.is_plugged;
  ui_dirty();
}

#define SETTINGS_KEY 2   // key 1 held the first release's smaller settings

void settings_save(void) { persist_write_data(SETTINGS_KEY, &g.cfg, sizeof g.cfg); }

static void connection(bool connected) {
  if (!connected && g.cfg.bt_vibe && !quiet_time_is_active()) vibes_double_pulse();
  if (connected) comm_send_heartbeat();   // back in touch: the phone hears at once how you've been
  ui_dirty();
}

static void load_settings(void) {
  g.cfg = (Settings){
    .anim = true, .dbl = 0, .vibe = true,
    .font = 0, .hours_bold = true, .minutes_bold = true, .leading_zero = false, .hours24 = 0, .ampm = true, .align = 0,
    .hour_color = 0, .minute_color = 0, .bg_color = GColorWhiteARGB8, .rail_fixed = 0,
    .widgets = { W_WEATHER, W_DATE, W_BATTERY }, .status = true,
    .bt_vibe = true, .hourly = 0, .restful = false, .metric = false, .menu = true, .scroll_every = 5,
  };
  if (persist_exists(SETTINGS_KEY) && persist_get_size(SETTINGS_KEY) == (int)sizeof g.cfg)
    persist_read_data(SETTINGS_KEY, &g.cfg, sizeof g.cfg);
  g.wx_precip = g.wx_uv = -1;
  g.sunrise = g.sunset = -1;
  g.rail_color = GColorVividCeruleanARGB8;
  g.pending_rail_color = g.rail_color;
  g.t = 1000;
}

static void init(void) {
  load_settings();
  s_window = window_create();
  window_stack_push(s_window, false);
  ui_init(s_window);
  ui_load_screen();   // the screen you left, at once
  menu_init();
  comm_init();
  s_plugged = battery_state_service_peek().is_plugged;
  battery_state_service_subscribe(battery);
  connection_service_subscribe((ConnectionHandlers){ .pebble_app_connection_handler = connection });
}

static void deinit(void) {
  battery_state_service_unsubscribe();
  connection_service_unsubscribe();
  menu_deinit();
  img_deinit();
  ui_deinit();
  window_destroy(s_window);
}

int main(void) {
  init();
  app_event_loop();
  deinit();
}
