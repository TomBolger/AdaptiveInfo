#include "common.h"

// The only input a watchface has is a shake. A shake opens a one-at-a-time list of questions:
// shake again (after a short arming delay) for "yes", wait for "no". Doing nothing is always safe.

#define BURST_MS 400      // taps closer than this are one shake (brushing snow off a sleeve)
#define DOUBLE_MS 1500    // two shakes within this open the menu in high-motion contexts
#define ARM_MS 700        // a prompt ignores shakes until it has been up this long
#define PROMPT_MS 3000    // then waits this long for a yes
#define FRAME_MS 100

typedef enum { M_IDLE, M_PROMPT, M_PICKER } MenuState;
typedef enum { A_REFRESH, A_DISMISS, A_RESTORE, A_DIFFERENT } Action;

typedef struct { Action action; uint8_t icon; const char *text; } Prompt;

static MenuState s_state;
static Prompt s_prompts[3];
static int s_count, s_index;
static uint32_t s_shown_at, s_last_tap, s_first_tap;
static AppTimer *s_timer;

static uint32_t now_ms(void) {
  time_t s; uint16_t ms;
  time_ms(&s, &ms);
  return (uint32_t)s * 1000 + ms;
}

bool menu_active(void) { return s_state != M_IDLE; }

static void close_menu(void) {
  s_state = M_IDLE;
  if (s_timer) { app_timer_cancel(s_timer); s_timer = NULL; }
  ui_dirty();
}

static void frame(void *ctx);

static void show(int index) {
  s_index = index;
  s_shown_at = now_ms();
  if (!s_timer) s_timer = app_timer_register(FRAME_MS, frame, NULL);
  ui_dirty();
}

static int picker_count(void) { return g.alt_count + 1; }

static void advance(void) {
  int total = s_state == M_PICKER ? picker_count() : s_count;
  if (s_index + 1 >= total) { close_menu(); return; }
  show(s_index + 1);
}

static void frame(void *ctx) {
  s_timer = NULL;
  if (s_state == M_IDLE) return;
  if (now_ms() - s_shown_at >= ARM_MS + PROMPT_MS) { advance(); }
  if (s_state != M_IDLE) s_timer = app_timer_register(FRAME_MS, frame, NULL);
  ui_dirty();
}

static void open_menu(void) {
  s_count = 0;
  s_prompts[s_count++] = (Prompt){ A_REFRESH, ICON_REFRESH, "Refresh info?" };
  if (g.dismissed) s_prompts[s_count++] = (Prompt){ A_RESTORE, ICON_REFRESH, "Bring cards back?" };
  else if (ui_has_cards()) s_prompts[s_count++] = (Prompt){ A_DISMISS, ICON_DISMISS, "Dismiss all cards?" };
  s_prompts[s_count++] = (Prompt){ A_DIFFERENT, ICON_SHUFFLE, "Different cards?" };
  s_state = M_PROMPT;
  show(0);
}

static void confirm(void) {
  if (g.cfg.vibe) vibes_short_pulse();
  if (s_state == M_PICKER) {
    if (s_index < g.alt_count) comm_send_event(EVT_PICK, s_index);
    else comm_send_event(EVT_NONE, 0);
    close_menu();
    return;
  }
  switch (s_prompts[s_index].action) {
    case A_REFRESH: comm_send_event(EVT_REFRESH, 0); close_menu(); break;
    case A_DISMISS: close_menu(); ui_dismiss_all(); comm_send_event(EVT_DISMISS, 0); break;
    case A_RESTORE: close_menu(); ui_restore(); comm_send_event(EVT_RESTORE, 0); break;
    case A_DIFFERENT: s_state = M_PICKER; show(0); break;
  }
}

static bool needs_double(void) {
  if (g.cfg.dbl == 1) return true;
  if (g.cfg.dbl == 2) return false;
  return g.ctx == CTX_RUN || g.ctx == CTX_SKI;
}

static void tap(AccelAxisType axis, int32_t direction) {
  uint32_t now = now_ms();
  if (now - s_last_tap < BURST_MS) { s_last_tap = now; return; }
  s_last_tap = now;
  if (s_state == M_IDLE) {
    if (needs_double() && !(s_first_tap && now - s_first_tap <= DOUBLE_MS)) { s_first_tap = now; return; }
    s_first_tap = 0;
    open_menu();
    return;
  }
  if (now - s_shown_at >= ARM_MS) confirm();
}

void menu_draw(GContext *ctx) {
  if (s_state == M_IDLE) return;
  uint32_t el = now_ms() - s_shown_at;
  const char *label;
  char buf[TITLE_LEN + 8];
  uint8_t icon;
  if (s_state == M_PICKER) {
    if (s_index < g.alt_count) { snprintf(buf, sizeof buf, "%s?", g.alts[s_index]); icon = ICON_PIN; }
    else { snprintf(buf, sizeof buf, "None of these"); icon = ICON_DISMISS; }
    label = buf;
  } else {
    label = s_prompts[s_index].text;
    icon = s_prompts[s_index].icon;
  }
  // Pane pops in from the rail with the same spring as the cards.
  int32_t pop = spring(el >= 300 ? 1000 : (int32_t)el * 1000 / 300);
  // A card across the middle, stretching out of the rail like the others.
  int h = 52;
  GRect full = geo.round ? GRect(0, geo.center.y - h / 2, geo.screen.size.w, h)
                         : GRect(geo.grid.origin.x, geo.center.y - h / 2, geo.grid.size.w, h);
  int off = (1000 - pop) * (geo.rail_x - full.origin.x) / 1000;
  GRect r = GRect(full.origin.x + off, full.origin.y, full.size.w - off, h);
  GColor accent = color8(g.rail_color);
  ui_card_shape(ctx, r, ui_bg(), ui_fg());
  GRect row = geom_content(r, r.origin.y + 4, h - 8, 6);
  if (row.size.w > 40) {
    icon_disc(ctx, icon, GPoint(row.origin.x + 15, geo.center.y), 15, accent);
    graphics_context_set_text_color(ctx, ui_fg());
    graphics_draw_text(ctx, label, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                       GRect(row.origin.x + 35, r.origin.y + 3, row.size.w - 35, h - 6),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  }
  if (s_state == M_PICKER && g.alt_count > 0) {
    char n[24];
    snprintf(n, sizeof n, "%d/%d", s_index + 1, picker_count());
    graphics_context_set_text_color(ctx, ui_fg());
    graphics_draw_text(ctx, n, fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD),
                       GRect(geo.grid.origin.x, r.origin.y + h, geo.grid.size.w, 18), GTextOverflowModeFill, GTextAlignmentCenter, NULL);
  }
  // Countdown: how long you have left to shake "yes".
  if (el >= ARM_MS) {
    int32_t left = 1000 - (int32_t)(el - ARM_MS) * 1000 / PROMPT_MS;
    if (left < 0) left = 0;
    graphics_context_set_fill_color(ctx, GColorWhite);
    if (geo.round) {
      int sweep = 100 * left / 1000;
      graphics_fill_radial(ctx, grect_inset(geo.screen, GEdgeInsets(2)), GOvalScaleModeFitCircle, 6,
                           DEG_TO_TRIGANGLE(40), DEG_TO_TRIGANGLE(40 + sweep));
    } else {
      int hh = geo.screen.size.h * left / 1000;
      graphics_fill_rect(ctx, GRect(geo.rail_x + 2, geo.screen.size.h - hh, 5, hh), 2, GCornersAll);
    }
  } else {
    // arming: a small dot shows the menu is listening soon
    graphics_context_set_fill_color(ctx, accent);
    graphics_fill_circle(ctx, GPoint(geo.grid.origin.x + geo.grid.size.w / 2, r.origin.y + h + 8), 3);
  }
}

void menu_init(void) { accel_tap_service_subscribe(tap); }
void menu_deinit(void) { accel_tap_service_unsubscribe(); close_menu(); }
