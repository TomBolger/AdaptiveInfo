#include "common.h"

// The only input a watchface has is a shake. A shake opens a one-at-a-time list of questions:
// shake again (after a short arming delay) for "yes", wait for "no". Doing nothing is always safe.
// The questions: Refresh? Different cards? (then each choice in turn) Dismiss cards?
// The pop-up sits in the middle with its timer ring round it; the face shows around the edge.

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

static int picker_count(void) { return g.alt_count; }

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
  s_prompts[s_count++] = (Prompt){ A_REFRESH, ICON_REFRESH, "Refresh?" };
  if (g.alt_count > 0 && !g.dismissed) s_prompts[s_count++] = (Prompt){ A_DIFFERENT, ICON_SHUFFLE, "Different cards?" };
  if (g.dismissed) s_prompts[s_count++] = (Prompt){ A_RESTORE, ICON_REFRESH, "Bring cards back?" };
  else if (ui_has_cards()) s_prompts[s_count++] = (Prompt){ A_DISMISS, ICON_DISMISS, "Dismiss cards?" };
  s_state = M_PROMPT;
  show(0);
}

static void confirm(void) {
  if (g.cfg.vibe) vibes_short_pulse();
  if (s_state == M_PICKER) {
    if (s_index < g.alt_count) comm_send_event(EVT_PICK, s_index);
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

// Timer colour: a warm yellow unless the face itself is yellow-ish, then a blue.
static GColor wheel_color(void) {
  GColor bg = ui_bg(), r = ui_rail();
  if (gcolor_equal(bg, GColorChromeYellow) || gcolor_equal(bg, GColorYellow) || gcolor_equal(bg, GColorRajah) ||
      gcolor_equal(r, GColorChromeYellow) || gcolor_equal(r, GColorYellow))
    return GColorVividCerulean;
  return GColorChromeYellow;
}

#define RING_W 8
#define MARGIN_ROUND 26     // face left showing round the pop-up
#define MARGIN_RECT 12

// The pop-up's full size (it springs out to this).
static int pop_radius(void) { return geo.screen.size.w / 2 - MARGIN_ROUND - RING_W - 2; }
static GRect pop_rect(void) {
  int m = MARGIN_RECT + RING_W + 2;
  return GRect(m, m, geo.screen.size.w - 2 * m, geo.screen.size.h - 2 * m);
}

// Round: a ring round the pop-up is the timer. Remaining time is the coloured arc, ending at 12.
static void ring_round(GContext *ctx, int R, int32_t gone /*0..TRIG_MAX_ANGLE*/, bool armed) {
  int Ro = R + 2 + RING_W;
  GRect o = GRect(geo.center.x - Ro, geo.center.y - Ro, 2 * Ro, 2 * Ro);
  graphics_context_set_fill_color(ctx, GColorDarkGray);
  graphics_fill_radial(ctx, o, GOvalScaleModeFitCircle, RING_W, 0, TRIG_MAX_ANGLE);
  if (armed && gone < TRIG_MAX_ANGLE) {
    graphics_context_set_fill_color(ctx, wheel_color());
    graphics_fill_radial(ctx, o, GOvalScaleModeFitCircle, RING_W, gone, TRIG_MAX_ANGLE);
  }
  graphics_context_set_stroke_color(ctx, GColorBlack);
  graphics_context_set_stroke_width(ctx, 2);
  graphics_draw_circle(ctx, geo.center, Ro);
  graphics_draw_circle(ctx, geo.center, Ro - RING_W);
  if (armed && gone > 0 && gone < TRIG_MAX_ANGLE) {
    GPoint a = gpoint_from_polar(o, GOvalScaleModeFitCircle, gone);
    GPoint b = gpoint_from_polar(grect_inset(o, GEdgeInsets(RING_W)), GOvalScaleModeFitCircle, gone);
    graphics_draw_line(ctx, a, b);
  }
}

// Rect: the same round the pop-up's edge, clockwise from the top centre. p runs along the
// perimeter of `o`; fills the band between from and to.
static void edge_seg(GContext *ctx, GRect o, int from, int to) {
  int W = o.size.w, H = o.size.h, t = RING_W, X = o.origin.x, Y = o.origin.y;
  int segs[5][2] = { { W / 2, W }, { W, W + H }, { W + H, 2 * W + H }, { 2 * W + H, 2 * W + 2 * H }, { 2 * W + 2 * H, 2 * W + 2 * H + W / 2 } };
  for (int i = 0; i < 5; i++) {
    int a = segs[i][0] > from ? segs[i][0] : from, b = segs[i][1] < to ? segs[i][1] : to;
    if (a >= b) continue;
    switch (i) {
      case 0: graphics_fill_rect(ctx, GRect(X + a, Y, b - a, t), 0, GCornerNone); break;
      case 1: graphics_fill_rect(ctx, GRect(X + W - t, Y + a - W, t, b - a), 0, GCornerNone); break;
      case 2: graphics_fill_rect(ctx, GRect(X + W - (b - W - H), Y + H - t, b - a, t), 0, GCornerNone); break;
      case 3: graphics_fill_rect(ctx, GRect(X, Y + H - (b - 2 * W - H), t, b - a), 0, GCornerNone); break;
      case 4: graphics_fill_rect(ctx, GRect(X + a - 2 * W - 2 * H, Y, b - a, t), 0, GCornerNone); break;
    }
  }
}

static void ring_rect(GContext *ctx, GRect pop, int32_t gone_k /*0..1000*/, bool armed) {
  GRect o = grect_inset(pop, GEdgeInsets(-(RING_W + 2)));
  int w = o.size.w, h = o.size.h, per = 2 * (w + h);
  int s = w / 2, e = s + per;
  graphics_context_set_fill_color(ctx, GColorDarkGray);
  edge_seg(ctx, o, s, e);
  if (armed) {
    graphics_context_set_fill_color(ctx, wheel_color());
    edge_seg(ctx, o, s + per * gone_k / 1000, e);
  }
  graphics_context_set_stroke_color(ctx, GColorBlack);
  graphics_context_set_stroke_width(ctx, 2);
  graphics_draw_rect(ctx, o);
  graphics_draw_rect(ctx, grect_inset(o, GEdgeInsets(RING_W)));
}

void menu_draw(GContext *ctx) {
  if (s_state == M_IDLE) return;
  uint32_t el = now_ms() - s_shown_at;
  const char *label, *kicker = NULL;
  char buf[TITLE_LEN + 8];
  uint8_t icon;
  if (s_state == M_PICKER) {
    snprintf(buf, sizeof buf, "%s?", s_index < g.alt_count ? g.alts[s_index] : "");
    icon = ICON_SHUFFLE;
    kicker = "Switch to";
    label = buf;
  } else {
    label = s_prompts[s_index].text;
    icon = s_prompts[s_index].icon;
  }
  // Drawn in the face's opposite colour so it can never blend in.
  GColor face = ui_bg(), pop_bg = ui_fg(), pop_fg = contrast(pop_bg), accent = ui_rail();
  if (gcolor_equal(accent, pop_bg) || gcolor_equal(accent, face)) accent = wheel_color();
  int32_t k = spring(el >= POP_MS ? 1000 : (int32_t)el * 1000 / POP_MS);
  graphics_context_set_antialiased(ctx, true);
  GRect pop = pop_rect();
  int R = pop_radius();
  if (geo.round) {
    int r = R * k / 1000;
    graphics_context_set_fill_color(ctx, accent);
    graphics_fill_circle(ctx, geo.center, r);
    graphics_context_set_fill_color(ctx, pop_bg);
    graphics_fill_circle(ctx, geo.center, r > 4 ? r - 4 : 0);
  } else {
    int iw = pop.size.w * k / 1000, ih = pop.size.h * k / 1000;
    GRect r = GRect(geo.center.x - iw / 2, geo.center.y - ih / 2, iw, ih);
    graphics_context_set_fill_color(ctx, accent);
    graphics_fill_rect(ctx, r, 10, GCornersAll);
    graphics_context_set_fill_color(ctx, pop_bg);
    graphics_fill_rect(ctx, grect_inset(r, GEdgeInsets(4)), 7, GCornersAll);
  }
  if (el < POP_MS) return;   // ring and words once the pop-up has landed
  bool armed = el >= ARM_MS;
  if (geo.round) {
    int64_t ang = armed ? (int64_t)(el - ARM_MS) * TRIG_MAX_ANGLE / PROMPT_MS : 0;
    ring_round(ctx, R, ang > TRIG_MAX_ANGLE ? TRIG_MAX_ANGLE : (int32_t)ang, armed);
  } else {
    int32_t gone = armed ? (int32_t)(el - ARM_MS) * 1000 / PROMPT_MS : 0;
    ring_rect(ctx, pop, gone > 1000 ? 1000 : gone, armed);
  }

  // Icon, the question in big words, and what a shake does.
  int cx = geo.center.x, cy = geo.center.y;
  int tw = geo.round ? 2 * R - 34 : pop.size.w - 16;
  icon_disc(ctx, icon, GPoint(cx, cy - 58), 18, accent);
  graphics_context_set_text_color(ctx, pop_fg);
  int ty = cy - 34;
  if (kicker) {
    graphics_draw_text(ctx, kicker, fonts_get_system_font(FONT_KEY_GOTHIC_18), GRect(cx - tw / 2, ty - 4, tw, 22),
                       GTextOverflowModeFill, GTextAlignmentCenter, NULL);
    ty += 16;
  }
  GFont big = fonts_get_system_font(FONT_KEY_GOTHIC_28_BOLD);
  GRect tr = GRect(cx - tw / 2, ty, tw, cy + 38 - ty);
  GSize sz = graphics_text_layout_get_content_size(label, big, tr, GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter);
  if (sz.h > tr.size.h - 4 || sz.h > 34 * 2) big = fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD);
  sz = graphics_text_layout_get_content_size(label, big, tr, GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter);
  tr.origin.y += (tr.size.h - sz.h) / 2 - 4;   // centred in its space
  graphics_draw_text(ctx, label, big, tr, GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  // What each answer is: shake for yes, wait for no (and which choice of how many).
  char no[24];
  if (s_state == M_PICKER && g.alt_count > 1) snprintf(no, sizeof no, "Wait: no  %d/%d", s_index + 1, picker_count());
  else snprintf(no, sizeof no, "Wait: no");
  GFont hf = fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD);
  graphics_draw_text(ctx, armed ? "Shake: yes" : "...", hf, GRect(cx - tw / 2, cy + 40, tw, 24), GTextOverflowModeFill,
                     GTextAlignmentCenter, NULL);
  if (armed)
    graphics_draw_text(ctx, no, hf, GRect(cx - tw / 2, cy + 58, tw, 24), GTextOverflowModeFill, GTextAlignmentCenter, NULL);
}

void menu_init(void) { accel_tap_service_subscribe(tap); }
void menu_deinit(void) { accel_tap_service_unsubscribe(); close_menu(); }
