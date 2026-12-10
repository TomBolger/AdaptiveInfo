#include "common.h"

// The only input a watchface has is a shake. A shake opens a one-at-a-time list of questions:
// shake again (after a short arming delay) for "yes", wait for "no". Doing nothing is always safe.

#define BURST_MS 400      // taps closer than this are one shake (brushing snow off a sleeve)
#define DOUBLE_MS 1500    // two shakes within this open the menu in high-motion contexts
#define ARM_MS 700        // a prompt ignores shakes until it has been up this long
#define PROMPT_MS 3000    // then waits this long for a yes
#define FRAME_MS 33       // ~30 fps so the timer ring moves a few pixels per frame
#define POP_MS 220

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

// True once the pop-up fully covers the face, so the canvas can skip drawing what is under it.
bool menu_covers(void) {
  return s_state != M_IDLE && now_ms() - s_shown_at >= POP_MS && s_index >= 0;
}

// Timer colour: a warm yellow unless the face itself is yellow-ish, then a blue.
static GColor wheel_color(void) {
  GColor bg = ui_bg(), r = ui_rail();
  if (gcolor_equal(bg, GColorChromeYellow) || gcolor_equal(bg, GColorYellow) || gcolor_equal(bg, GColorRajah) ||
      gcolor_equal(r, GColorChromeYellow) || gcolor_equal(r, GColorYellow))
    return GColorVividCerulean;
  return GColorChromeYellow;
}

#define RING_W 10

// Round: the whole bezel is the timer. Remaining time is the coloured arc, ending at 12 o'clock.
static void ring_round(GContext *ctx, int32_t gone /*0..TRIG_MAX_ANGLE*/, bool armed) {
  GRect o = grect_inset(geo.screen, GEdgeInsets(1));
  graphics_context_set_fill_color(ctx, GColorDarkGray);
  graphics_fill_radial(ctx, o, GOvalScaleModeFitCircle, RING_W, 0, TRIG_MAX_ANGLE);
  if (armed && gone < TRIG_MAX_ANGLE) {
    graphics_context_set_fill_color(ctx, wheel_color());
    graphics_fill_radial(ctx, o, GOvalScaleModeFitCircle, RING_W, gone, TRIG_MAX_ANGLE);
  }
  // outline both edges, and the moving end, in black
  graphics_context_set_stroke_color(ctx, GColorBlack);
  graphics_context_set_stroke_width(ctx, 2);
  graphics_draw_circle(ctx, geo.center, geo.screen.size.w / 2 - 1);
  graphics_draw_circle(ctx, geo.center, geo.screen.size.w / 2 - 1 - RING_W);
  if (armed && gone > 0 && gone < TRIG_MAX_ANGLE) {
    GPoint a = gpoint_from_polar(o, GOvalScaleModeFitCircle, gone);
    GPoint b = gpoint_from_polar(grect_inset(o, GEdgeInsets(RING_W)), GOvalScaleModeFitCircle, gone);
    graphics_draw_line(ctx, a, b);
  }
}

// Rect: the same idea around the screen edge, clockwise from the top centre.
static void edge_seg(GContext *ctx, int from, int to, int w, int h) {
  // position p along the perimeter -> fill the strip between from and to
  int W = w, H = h, t = RING_W;
  int segs[5][2] = { { W / 2, W }, { W, W + H }, { W + H, 2 * W + H }, { 2 * W + H, 2 * W + 2 * H }, { 2 * W + 2 * H, 2 * W + 2 * H + W / 2 } };
  for (int i = 0; i < 5; i++) {
    int a = segs[i][0] > from ? segs[i][0] : from, b = segs[i][1] < to ? segs[i][1] : to;
    if (a >= b) continue;
    switch (i) {
      case 0: graphics_fill_rect(ctx, GRect(a, 0, b - a, t), 0, GCornerNone); break;
      case 1: graphics_fill_rect(ctx, GRect(W - t, a - W, t, b - a), 0, GCornerNone); break;
      case 2: graphics_fill_rect(ctx, GRect(W - (b - W - H), H - t, b - a, t), 0, GCornerNone); break;
      case 3: graphics_fill_rect(ctx, GRect(0, H - (b - 2 * W - H), t, b - a), 0, GCornerNone); break;
      case 4: graphics_fill_rect(ctx, GRect(a - 2 * W - 2 * H, 0, b - a, t), 0, GCornerNone); break;
    }
  }
}

static void ring_rect(GContext *ctx, int32_t gone_k /*0..1000*/, bool armed) {
  int w = geo.screen.size.w, h = geo.screen.size.h, per = 2 * (w + h);
  int s = w / 2, e = s + per;
  graphics_context_set_fill_color(ctx, GColorDarkGray);
  edge_seg(ctx, s, e, w, h);
  if (armed) {
    graphics_context_set_fill_color(ctx, wheel_color());
    edge_seg(ctx, s + per * gone_k / 1000, e, w, h);
  }
  graphics_context_set_stroke_color(ctx, GColorBlack);
  graphics_context_set_stroke_width(ctx, 2);
  graphics_draw_rect(ctx, grect_inset(geo.screen, GEdgeInsets(RING_W)));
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
  // The pop-up ignores the card layout: it pops out of the middle and covers the whole display,
  // drawn in the face's opposite colour so it can never blend in.
  GColor face = ui_bg(), pop_bg = ui_fg(), pop_fg = contrast(pop_bg), accent = ui_rail();
  if (gcolor_equal(accent, pop_bg) || gcolor_equal(accent, face)) accent = wheel_color();
  int32_t k = spring(el >= POP_MS ? 1000 : (int32_t)el * 1000 / POP_MS);
  int W = geo.screen.size.w, H = geo.screen.size.h;
  graphics_context_set_antialiased(ctx, true);
  if (geo.round) {
    int R = (W / 2 - RING_W - 1) * k / 1000;
    graphics_context_set_fill_color(ctx, accent);
    graphics_fill_circle(ctx, geo.center, R);
    graphics_context_set_fill_color(ctx, pop_bg);
    graphics_fill_circle(ctx, geo.center, R > 5 ? R - 5 : 0);
  } else {
    int iw = (W - 2 * RING_W) * k / 1000, ih = (H - 2 * RING_W) * k / 1000;
    GRect r = GRect((W - iw) / 2, (H - ih) / 2, iw, ih);
    graphics_context_set_fill_color(ctx, accent);
    graphics_fill_rect(ctx, r, 10, GCornersAll);
    graphics_context_set_fill_color(ctx, pop_bg);
    graphics_fill_rect(ctx, grect_inset(r, GEdgeInsets(5)), 6, GCornersAll);
  }
  bool armed = el >= ARM_MS;
  int32_t gone = 0;
  if (armed) {
    gone = (int32_t)(el - ARM_MS) * 1000 / PROMPT_MS;
    if (gone > 1000) gone = 1000;
  }
  if (geo.round) {
    int64_t ang = armed ? (int64_t)(el - ARM_MS) * TRIG_MAX_ANGLE / PROMPT_MS : 0;
    ring_round(ctx, ang > TRIG_MAX_ANGLE ? TRIG_MAX_ANGLE : (int32_t)ang, armed);
  }
  else ring_rect(ctx, gone, armed);
  if (el < POP_MS) return;   // content appears once the pop-up has landed

  // Big icon, big words, and what a shake does.
  int cx = geo.center.x, top = geo.round ? 38 : 30;
  icon_disc(ctx, icon, GPoint(cx, top + 22), 22, accent);
  int tw = geo.round ? 196 : W - 2 * RING_W - 20;
  GFont big = fonts_get_system_font(FONT_KEY_GOTHIC_28_BOLD);
  GRect tr = GRect(cx - tw / 2, top + 48, tw, 70);
  GSize sz = graphics_text_layout_get_content_size(label, big, tr, GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter);
  if (sz.h > 62) big = fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD);
  graphics_context_set_text_color(ctx, pop_fg);
  graphics_draw_text(ctx, label, big, tr, GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  char hint[24];
  if (s_state == M_PICKER && g.alt_count > 0)
    snprintf(hint, sizeof hint, armed ? "Shake: yes  %d/%d" : "%d/%d", s_index + 1, picker_count());
  else
    snprintf(hint, sizeof hint, armed ? "Shake: yes" : "...");
  graphics_draw_text(ctx, hint, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                     GRect(cx - tw / 2, geo.round ? 176 : H - 58, tw, 24), GTextOverflowModeFill, GTextAlignmentCenter, NULL);
}

void menu_init(void) { accel_tap_service_subscribe(tap); }
void menu_deinit(void) { accel_tap_service_unsubscribe(); close_menu(); }
