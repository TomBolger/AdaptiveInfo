#include "common.h"

// The only input a watchface has is a shake, and a shake also turns the backlight on, so the
// first one only wakes the face: "Shake for menu" shows in small type at the bottom for a few
// seconds. A second shake then opens a one-at-a-time list of questions: shake again (after a
// short arming delay) for "yes", wait to skip. Waiting never changes anything: a question you let
// pass only moves on to the next, or closes the menu.
//
// With cards up: Dismiss a card? / Chat with the agent?. "Dismiss a card?" opens its own list:
// Fetch new cards? / Dismiss <each card>? / Clear the screen?. A card dismissed is read: it stays
// away while it's the same news, and the rest fill its room. Then "Why?": a shake says it was not
// relevant (that kind shows less); waiting just leaves it read. With none:
// Show cards? / Chat?. Driving: Exit driving mode? first, then Chat? and Stop directions? while
// routed. After you've left driving mode, while the phone still thinks you're driving: Driving
// mode? first.
// "Chat" hands the menu to the agent: it asks a few yes/no questions of its own (CMD_ASK), each
// answered the same way, while bouncing dots show it thinking, and ends with what it did.
// The pop-up sits in the middle with its timer ring round it; the face shows around the edge.

#define BURST_MS 400      // taps closer than this are one shake (brushing snow off a sleeve)
#define WAKE_MS 4000      // after the first shake, a second within this opens the menu
#define ARM_MS 700        // a prompt ignores shakes until it has been up this long
#define PROMPT_MS 3000    // then waits this long for a yes
#ifdef LAB_MENU
#undef PROMPT_MS
#define PROMPT_MS 600000  // the lab holds the prompt up to look at it
#endif
#define WAIT_MS 15000     // the agent gets this long to answer
#define SAY_MS 2600       // its last word stays up this long
#define FRAME_MS 33       // ~30 fps so the timer ring moves a few pixels per frame
#define POP_MS 220

typedef enum { M_IDLE, M_PROMPT, M_WAIT, M_QUESTION, M_SAY } MenuState;
typedef enum { A_CARDS, A_REFRESH, A_DISMISS_ONE, A_CLEAR, A_DEMOTE, A_SHOW, A_CHAT, A_NODEST, A_VOICE, A_DRIVE_OFF, A_DRIVE_ON } Action;

// What a shake and waiting do, when it isn't plain yes and skip ("Why?").
typedef struct { Action action; uint8_t icon; uint8_t card; const char *text; const char *yes, *no; } Prompt;

static MenuState s_state;
#define MAX_PROMPTS (MAX_ALTS + 3)
#define PROMPT_LEN 44
static Prompt s_prompts[MAX_PROMPTS];
static char s_texts[MAX_PROMPTS][PROMPT_LEN];   // the questions made up on the spot ("Dismiss Weather?")
static int s_count, s_index;
static uint32_t s_shown_at, s_last_tap, s_woke_at;
static AppTimer *s_timer, *s_wake_timer;
static char s_q[100], s_say[100];
static int s_qid, s_qicon;

static uint32_t now_ms(void) {
  time_t s; uint16_t ms;
  time_ms(&s, &ms);
  return (uint32_t)s * 1000 + ms;
}

// The watch's millisecond clock can step back a little (it's resynced to the second); read that as
// no time gone rather than as 49 days, or a prompt would skip itself.
static uint32_t since(uint32_t t) { int32_t d = (int32_t)(now_ms() - t); return d > 0 ? (uint32_t)d : 0; }

bool menu_active(void) { return s_state != M_IDLE; }

static void close_menu(void) {
  if (s_state == M_WAIT || s_state == M_QUESTION) comm_send_event(EVT_CANCEL, 0);
  s_state = M_IDLE;
  if (s_timer) { app_timer_cancel(s_timer); s_timer = NULL; }
  ui_dirty();
}

static void frame(void *ctx);

static void enter(MenuState st) {
  s_state = st;
  s_shown_at = now_ms();
  if (!s_timer) s_timer = app_timer_register(FRAME_MS, frame, NULL);
  ui_dirty();
}

static void show(int index) {
  s_index = index;
  enter(M_PROMPT);
}

static void advance(void) {
  if (s_index + 1 >= s_count) { close_menu(); return; }
  show(s_index + 1);
}

static void say(const char *text) {
  snprintf(s_say, sizeof s_say, "%s", text);
  enter(M_SAY);
}

static void answer(bool yes) {
  if (yes && g.cfg.vibe) vibes_short_pulse();
  comm_send_event(EVT_ANSWER, s_qid * 2 + (yes ? 1 : 0));
  enter(M_WAIT);
}

static void frame(void *ctx) {
  s_timer = NULL;
  uint32_t el = since(s_shown_at);
  switch (s_state) {
    case M_PROMPT: if (el >= ARM_MS + PROMPT_MS) advance(); break;
    case M_QUESTION: if (el >= ARM_MS + PROMPT_MS) answer(false); break;   // waiting is "no", and a "no" never acts
    case M_WAIT:
      if (el >= WAIT_MS) { comm_send_event(EVT_CANCEL, 0); s_state = M_IDLE; say("No answer from the agent"); }
      break;
    case M_SAY: if (el >= SAY_MS) close_menu(); break;
    default: break;
  }
  if (s_state != M_IDLE && !s_timer) s_timer = app_timer_register(FRAME_MS, frame, NULL);
  ui_dirty();
}

// A full-screen view (driving, a big map) is up: the face's own menu items mean little there.
static bool full_view(void) {
  for (int i = 0; i < MAX_SLOTS; i++)
    if (g.cards[i].used && g.cards[i].phase != PH_EXIT && g.cards[i].size == SZ_FULL) return true;
  return false;
}

static bool routed(void) { return nav_present() && g.nav.have && !(g.nav.flags & (NAV_FREE | NAV_ARRIVED)); }

static bool voice_ok(void) {
#if defined(PBL_MICROPHONE)
  return g.cfg.voice && connection_service_peek_pebble_app_connection();
#else
  return false;
#endif
}

static void add(Action a, uint8_t icon, const char *text) {
  if (s_count < MAX_PROMPTS) s_prompts[s_count++] = (Prompt){ a, icon, 0, text, NULL, NULL };
}

static void open_menu(void) {
  s_count = 0;
  bool full = full_view();
  if (g.ctx == CTX_DRIVE) add(A_DRIVE_OFF, ICON_CAR, "Exit driving mode?");
  else if (g.drive_wanted) add(A_DRIVE_ON, ICON_CAR, "Driving mode?");
  if (full && g.ctx == CTX_DRIVE) {
    add(A_CHAT, ICON_SPARK, "Chat with the agent?");
    if (routed()) add(A_NODEST, ICON_CAR, "Stop directions?");
  } else if (ui_has_cards()) {
    add(A_CARDS, ICON_DISMISS, "Dismiss a card?");
    add(A_CHAT, ICON_SPARK, "Chat with the agent?");
  } else {
    add(A_SHOW, ICON_SPARK, "Show cards?");
    add(A_CHAT, ICON_SPARK, "Chat with the agent?");
  }
  if (voice_ok()) add(A_VOICE, ICON_SPARK, "Speak to the agent?");
  comm_send_event(EVT_MENU, full ? 1 : 0);   // the phone gets its questions ready meanwhile
  show(0);
}

// "Dismiss a card?": yes. New cards first, then each card on screen by name, then all of them.
static void cards_menu(void) {
  s_count = 0;
  add(A_REFRESH, ICON_REFRESH, "Fetch new cards?");
  for (int i = 0; i < g.alt_count && s_count < MAX_PROMPTS - 1; i++) {
    if (!ui_card_live(g.alt_ids[i])) continue;
    snprintf(s_texts[s_count], PROMPT_LEN, "Dismiss %s?", g.alts[i]);
    s_prompts[s_count] = (Prompt){ A_DISMISS_ONE, ICON_DISMISS, g.alt_ids[i], s_texts[s_count], NULL, NULL };
    s_count++;
  }
  add(A_CLEAR, ICON_DISMISS, "Clear the screen?");
  show(0);
}

// After a card goes: why? It was no use (a shake), or you've read it (waiting, the usual).
static void demote_menu(uint8_t id) {
  s_count = 0;
  s_prompts[s_count++] = (Prompt){ A_DEMOTE, ICON_DISMISS, id, "Why?", "Shake: \xF0\x9F\x91\x8E not relevant",
                                   "Wait: \xF0\x9F\x91\x8D mark as read" };
  show(0);
}

#if defined(PBL_MICROPHONE)
static DictationSession *s_dict;
static void dictated(DictationSession *ds, DictationSessionStatus status, char *text, void *ctx) {
  if (status == DictationSessionStatusSuccess && text && text[0]) {
    comm_send_voice(text);
    enter(M_WAIT);
  } else {
    say("Didn't catch that");
  }
}
static void dictate(void) {
  if (!s_dict) s_dict = dictation_session_create(200, dictated, NULL);
  if (!s_dict) { say("Voice isn't available"); return; }
  dictation_session_enable_confirmation(s_dict, false);   // no buttons on a watchface to confirm with
  dictation_session_enable_error_dialogs(s_dict, false);
  s_state = M_WAIT;
  s_shown_at = now_ms();
  if (dictation_session_start(s_dict) != DictationSessionStatusSuccess) say("Voice isn't available");
}
#endif

static void confirm(void) {
  if (g.cfg.vibe) vibes_short_pulse();
  Action a = s_prompts[s_index].action;
  uint8_t card = s_prompts[s_index].card;
  switch (a) {
    case A_CARDS: cards_menu(); break;
    case A_REFRESH: close_menu(); comm_send_event(EVT_REFRESH, 0); break;   // the phone fetches and re-picks
    case A_DISMISS_ONE: ui_dismiss_card(card); comm_send_event(EVT_DISMISS_ONE, card); demote_menu(card); break;
    case A_DEMOTE: comm_send_event(EVT_DEMOTE, card); say("OK, less like that"); break;   // waiting: it's read, nothing more
    case A_CLEAR: close_menu(); ui_dismiss_all(); comm_send_event(EVT_DISMISS, 0); break;
    case A_SHOW: close_menu(); ui_restore(); comm_send_event(EVT_RESTORE, 0); break;
    case A_NODEST: close_menu(); comm_send_event(EVT_NODEST, 0); break;
    case A_DRIVE_OFF: close_menu(); comm_send_event(EVT_DRIVE_OFF, 0); break;
    case A_DRIVE_ON: close_menu(); g.drive_wanted = false; comm_send_event(EVT_DRIVE_ON, 0); break;
    case A_CHAT: comm_send_event(EVT_ASK, 0); enter(M_WAIT); break;
    case A_VOICE:
#if defined(PBL_MICROPHONE)
      dictate();
#endif
      break;
  }
}

// The agent's next question (qText), or its last word (no qText; qSay).
void menu_ask(DictionaryIterator *it) {
  if (s_state != M_WAIT && s_state != M_QUESTION) return;   // you closed it meanwhile
  Tuple *q = dict_find(it, MESSAGE_KEY_qText), *sy = dict_find(it, MESSAGE_KEY_qSay);
  Tuple *id = dict_find(it, MESSAGE_KEY_qId), *ic = dict_find(it, MESSAGE_KEY_qIcon);
  const char *qt = q && q->type == TUPLE_CSTRING ? (const char *)q->value : NULL;
  const char *st = sy && sy->type == TUPLE_CSTRING ? (const char *)sy->value : NULL;
  if (qt && qt[0]) {
    snprintf(s_q, sizeof s_q, "%s", qt);
    s_qid = id ? id->value->int32 : 0;
    s_qicon = ic ? ic->value->int32 : ICON_SPARK;
    enter(M_QUESTION);
    return;
  }
  s_state = M_IDLE;
  say(st && st[0] ? st : "OK");
}

static void wake_over(void *ctx) { s_wake_timer = NULL; ui_dirty(); }

static bool awake(uint32_t now) { return s_woke_at && since(s_woke_at) < WAKE_MS; }

static void tap(AccelAxisType axis, int32_t direction) {
  uint32_t now = now_ms();
  if (s_last_tap && since(s_last_tap) < BURST_MS) { s_last_tap = now; return; }
  s_last_tap = now;
  if (s_state == M_IDLE) {
    if (!awake(now)) {   // the first shake: the backlight, the hint, and long text scrolls
      s_woke_at = now;
      ui_scroll_now();
      if (s_wake_timer) app_timer_cancel(s_wake_timer);
      s_wake_timer = app_timer_register(WAKE_MS, wake_over, NULL);
      ui_dirty();
      return;
    }
    s_woke_at = 0;
    if (s_wake_timer) { app_timer_cancel(s_wake_timer); s_wake_timer = NULL; }
    open_menu();
    return;
  }
  if (since(s_shown_at) < ARM_MS) return;
  if (s_state == M_PROMPT) confirm();
  else if (s_state == M_QUESTION) answer(true);
  else if (s_state == M_SAY) close_menu();
  // M_WAIT: shakes are ignored while the agent thinks
}

// "Shake for menu", small, in the flat strip at the bottom, while a second shake would open it.
void menu_hint_draw(GContext *ctx) {
  if (s_state != M_IDLE || !awake(now_ms())) return;
  const char *t = "Shake for menu";
  GFont f = fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD);
  int w = graphics_text_layout_get_content_size(t, f, GRect(0, 0, 200, 20), GTextOverflowModeFill, GTextAlignmentCenter).w + 12;
  int cx = geo.round ? geo.center.x : geo.rail_x / 2, by = geo.screen.size.h - (geo.round ? 13 : 9);
  graphics_context_set_fill_color(ctx, ui_fg());
  graphics_fill_rect(ctx, GRect(cx - w / 2, by - 11, w, 17), 8, GCornersAll);
  graphics_context_set_text_color(ctx, ui_bg());
  graphics_draw_text(ctx, t, f, GRect(cx - w / 2, by - 13, w, 18), GTextOverflowModeFill, GTextAlignmentCenter, NULL);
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

// Three dots bouncing in the middle of the pop-up while the agent thinks.
static void dots(GContext *ctx, GColor col, uint32_t t) {
  graphics_context_set_fill_color(ctx, col);
  for (int i = 0; i < 3; i++) {
    int32_t a = (int32_t)(((t + (uint32_t)(2 - i) * 140) % 900) * TRIG_MAX_ANGLE / 900);
    int32_t sn = sin_lookup(a);
    int lift = sn > 0 ? 10 * sn / TRIG_MAX_RATIO : 0;
    graphics_fill_circle(ctx, GPoint(geo.center.x - 18 + i * 18, geo.center.y + 6 - lift), 5);
  }
}

// One line of what an answer does, a size smaller if it wouldn't fit on one line (Emery's narrower pop-up).
static void hint(GContext *ctx, const char *t, GFont f, GRect r) {
  GSize sz = graphics_text_layout_get_content_size(t, f, GRect(0, 0, r.size.w, 100), GTextOverflowModeWordWrap, GTextAlignmentCenter);
  if (sz.h > 26) { f = fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD); r.origin.y += 3; }
  graphics_draw_text(ctx, t, f, r, GTextOverflowModeFill, GTextAlignmentCenter, NULL);
}

void menu_draw(GContext *ctx) {
  if (s_state == M_IDLE) return;
  uint32_t el = since(s_shown_at);
  const char *label = s_state == M_QUESTION ? s_q : s_state == M_SAY ? s_say : s_state == M_PROMPT ? s_prompts[s_index].text : "";
  uint8_t icon = s_state == M_QUESTION ? s_qicon : s_state == M_PROMPT ? s_prompts[s_index].icon : ICON_SPARK;
  // Drawn in the face's opposite colour so it can never blend in.
  GColor face = ui_bg(), pop_bg = ui_fg(), pop_fg = contrast(pop_bg), accent = ui_rail();
  if (gcolor_equal(accent, pop_bg) || gcolor_equal(accent, face)) accent = wheel_color();
  bool spring_in = s_state == M_PROMPT && s_index == 0;   // only the first pop-up springs out
  int32_t k = spring_in ? spring(el >= POP_MS ? 1000 : (int32_t)el * 1000 / POP_MS) : 1000;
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
  if (spring_in && el < POP_MS) return;   // ring and words once the pop-up has landed
  int cx = geo.center.x, cy = geo.center.y;
  int tw = geo.round ? 2 * R - 34 : pop.size.w - 16;
  if (s_state == M_WAIT) {
    icon_disc(ctx, ICON_SPARK, GPoint(cx, cy - 58), 18, accent);
    dots(ctx, pop_fg, el);
    return;
  }
  bool asking = s_state == M_PROMPT || s_state == M_QUESTION;
  bool armed = asking && el >= ARM_MS;
  if (asking) {
    if (geo.round) {
      int64_t ang = armed ? (int64_t)(el - ARM_MS) * TRIG_MAX_ANGLE / PROMPT_MS : 0;
      ring_round(ctx, R, ang > TRIG_MAX_ANGLE ? TRIG_MAX_ANGLE : (int32_t)ang, armed);
    } else {
      int32_t gone = armed ? (int32_t)(el - ARM_MS) * 1000 / PROMPT_MS : 0;
      ring_rect(ctx, pop, gone > 1000 ? 1000 : gone, armed);
    }
  }

  // Icon, the question in big words, and what a shake does.
  icon_disc(ctx, icon, GPoint(cx, cy - 58), 18, accent);
  graphics_context_set_text_color(ctx, pop_fg);
  // A prompt with its own answers ("Why?") is a short word over two longer lines: those sit higher,
  // where a round screen is wider.
  const Prompt *p = s_state == M_PROMPT ? &s_prompts[s_index] : NULL;
  bool own = p && p->yes;
  int ty = cy - 34, hy = own ? cy + 12 : cy + 40;
  GFont big = fonts_get_system_font(FONT_KEY_GOTHIC_28_BOLD);
  GRect tr = GRect(cx - tw / 2, ty, tw, hy - 2 - ty);
  // Measured unclipped (as if the box were tall) so a long question steps down a size instead of losing its end.
  GRect tall = GRect(tr.origin.x, tr.origin.y, tr.size.w, 400);
  GSize sz = graphics_text_layout_get_content_size(label, big, tall, GTextOverflowModeWordWrap, GTextAlignmentCenter);
  if (sz.h > tr.size.h - 4 || sz.h > 34 * 2) big = fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD);
  sz = graphics_text_layout_get_content_size(label, big, tall, GTextOverflowModeWordWrap, GTextAlignmentCenter);
  if (sz.h > tr.size.h - 2) big = fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD);
  sz = graphics_text_layout_get_content_size(label, big, tr, GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter);
  tr.origin.y += (tr.size.h - sz.h) / 2 - 4;   // centred in its space
  graphics_draw_text(ctx, label, big, tr, GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  if (!asking) return;
  // What each answer is: shake for yes, wait for no.
  GFont hf = fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD);
  const char *yes = own ? p->yes : "Shake: yes", *no = own && p->no ? p->no : "Wait: skip";
  hint(ctx, armed ? yes : "...", hf, GRect(cx - tw / 2, hy, tw, 24));
  if (armed) hint(ctx, no, hf, GRect(cx - tw / 2, hy + (own ? 22 : 18), tw, 24));
}

// The backlight coming on (the back button, a flick of the wrist, a notification): you're looking,
// so text too long for its card scrolls once.
static void lit(bool on) { if (on && s_state == M_IDLE) ui_scroll_now(); }

#ifdef LAB_MENU
static void lab_menu(void *ctx) { demote_menu(1); s_shown_at = now_ms() - ARM_MS - 200; }
#endif
void menu_init(void) {
  accel_tap_service_subscribe(tap);
  backlight_service_subscribe(lit);
#ifdef LAB_MENU
  app_timer_register(1500, lab_menu, NULL);   // the lab's look at the "Why?" screen
#endif
}
void menu_deinit(void) {
  accel_tap_service_unsubscribe();
  backlight_service_unsubscribe();
#if defined(PBL_MICROPHONE)
  if (s_dict) { dictation_session_destroy(s_dict); s_dict = NULL; }
#endif
  if (s_wake_timer) { app_timer_cancel(s_wake_timer); s_wake_timer = NULL; }
  close_menu();
}
