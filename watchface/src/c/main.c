#include "common.h"

State g;
static Window *s_window;

static void battery(BatteryChargeState s) { ui_dirty(); }

static void load_settings(void) {
  g.cfg = (Settings){ .theme = 0, .anim = true, .show_date = true, .dbl = 0, .vibe = true };
  if (persist_exists(1)) persist_read_data(1, &g.cfg, sizeof g.cfg);
  g.rail_color = GColorVividCeruleanARGB8;
  g.pending_rail_color = g.rail_color;
  g.t = 1000;
}

static void init(void) {
  load_settings();
  s_window = window_create();
  window_stack_push(s_window, false);
  ui_init(s_window);
  menu_init();
  comm_init();
  battery_state_service_subscribe(battery);
}

static void deinit(void) {
  battery_state_service_unsubscribe();
  menu_deinit();
  ui_deinit();
  window_destroy(s_window);
}

int main(void) {
  init();
  app_event_loop();
  deinit();
}
