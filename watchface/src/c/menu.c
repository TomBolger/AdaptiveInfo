#include "common.h"

// The shake menu is a chat with the agent. A watchface's only input is a shake, and a shake also
// turns the backlight on, so the first one only wakes the face: "Shake for menu" shows in small
// type at the bottom for a few seconds. A second shake opens the chat (unless settings turned the menu off):
//
//   - The agent's messages are pale purple bubbles; what you picked, pale yellow ones. A new message
//     comes in at the bottom and pushes the rest up and off the top, as in any chat.
//   - At the bottom, a pale yellow bubble offers one reply at a time: shake to send it (once it has
//     been up a moment), wait and the next one comes. A ring round that bubble runs down while it
//     waits. Waiting never changes anything: past the last reply, the chat closes.
//   - The agent starts as the chat opens (the phone has its questions ready by then, talk.js):
//     its question comes in as a message and "Yes" and "No" become the next replies. The face's own
//     replies are always there too: Dictate (to the agent), Fetch new cards, Dismiss a
//     card (then which one, then why), Clear the screen; while driving, Exit driving mode and Stop
//     directions; Show cards when the screen is clear.
//   - What you do in the chat is said in it ("Dismiss Weather"), and the agent answers.
//   - After you dictate, the chat holds on "Dictate" (its ring full, still) while the agent thinks:
//     shake to say more, or wait for its answer. Once the answer is in, the replies move on again.

#define BURST_MS 400      // taps closer than this are one shake (brushing snow off a sleeve)
#define WAKE_MS 4000      // after the first shake, a second within this opens the menu
#define ARM_MS 700        // a reply ignores shakes until it has been up this long
#define PROMPT_MS 3000    // then waits this long to be picked
#ifdef LAB_MENU
#undef PROMPT_MS
#define PROMPT_MS 600000  // the lab holds the reply up to look at it
#endif
#define WAIT_MS 20000     // the agent gets this long to answer
#define VOICE_WAIT_MS 90000   // and this long for what you dictated (it may use its tools)
#define BYE_MS 1600       // a closing word stays up this long
#define FRAME_MS 33       // ~30 fps so the ring moves a few pixels per frame
#define POP_MS 220        // the chat springs open
#define SCROLL_MS 260     // a new message slides the chat up

typedef enum { M_IDLE, M_CHAT, M_BYE } MenuState;
typedef enum { A_YES, A_NO, A_SPEAK, A_REFRESH, A_CARDS, A_DISMISS_ONE, A_CLEAR, A_SHOW, A_NODEST, A_DRIVE_OFF, A_DRIVE_ON,
               A_IRRELEVANT, A_JUST_READ } Action;

typedef struct { Action action; uint8_t card; const char *text; } Opt;
#define MAX_OPTS (MAX_ALTS + 8)
#define OPT_LEN 40
static Opt s_opts[MAX_OPTS];
static char s_opt_text[MAX_OPTS][OPT_LEN];   // replies made up on the spot (a card's name)
static int s_nopt, s_oi;

// The conversation, oldest first; the newest at the bottom.
#define LOG_MAX 6
#define MSG_LEN 100
typedef struct { bool me; bool typing; char text[MSG_LEN]; } Msg;
static Msg s_log[LOG_MAX];
static int s_nlog;

static MenuState s_state;
static uint32_t s_opened_at, s_opt_at, s_pushed_at, s_typing_at, s_last_tap, s_woke_at;
static AppTimer *s_timer, *s_wake_timer;
static int s_qid = -1;                 // the agent's open question (CMD_ASK qId), or -1
static uint8_t s_dismissed = 0;        // the card just dismissed, for "why"
static bool s_listening;               // dictation is up: the chat waits for it
static bool s_awaiting;                // you dictated: the chat holds on Dictate until the answer is in

static uint32_t now_ms(void) {
  time_t s; uint16_t ms;
  time_ms(&s, &ms);
  return (uint32_t)s * 1000 + ms;
}

// The watch's millisecond clock can step back a little (it's resynced to the second); read that as
// no time gone rather than as 49 days, or a reply would skip itself.
static uint32_t since(uint32_t t) { int32_t d = (int32_t)(now_ms() - t); return d > 0 ? (uint32_t)d : 0; }

bool menu_active(void) { return s_state != M_IDLE; }

// ---- the conversation ----------------------------------------------------------------------------
static bool typing(void) { return s_nlog && s_log[s_nlog - 1].typing; }

static void push(bool me, const char *text, bool is_typing) {
  if (s_nlog == LOG_MAX) { memmove(&s_log[0], &s_log[1], sizeof(Msg) * (LOG_MAX - 1)); s_nlog--; }
  Msg *m = &s_log[s_nlog++];
  m->me = me; m->typing = is_typing;
  snprintf(m->text, sizeof m->text, "%s", text ? text : "");
  s_pushed_at = now_ms();
  if (is_typing) s_typing_at = s_pushed_at;
  ui_dirty();
}

// The agent's next message: in place of its typing dots if they're up, else a new one.
static void agent_says(const char *text) {
  if (typing()) {
    if (!text || !text[0]) { s_nlog--; ui_dirty(); return; }
    Msg *m = &s_log[s_nlog - 1];
    m->typing = false;
    snprintf(m->text, sizeof m->text, "%s", text);
    s_pushed_at = now_ms();
    ui_dirty();
    return;
  }
  if (text && text[0]) push(false, text, false);
}
static void agent_thinking(void) { if (!typing()) push(false, "", true); }

// ---- replies -------------------------------------------------------------------------------------
static void add(Action a, const char *text) {
  if (s_nopt < MAX_OPTS) s_opts[s_nopt++] = (Opt){ a, 0, text };
}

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

static void show_opt(int i) { s_oi = i; s_opt_at = now_ms(); ui_dirty(); }

// "Dictate" up, if it's on offer; else the first reply.
static void show_dictate(void) {
  int k = 0;
  for (int i = 0; i < s_nopt; i++) if (s_opts[i].action == A_SPEAK) { k = i; break; }
  show_opt(k);
}

// The agent's answer to what you dictated is in (or it gave up): the replies move on from here.
static void answered(void) {
  if (!s_awaiting) return;
  s_awaiting = false;
  s_opt_at = now_ms();
}

// The face's own replies, after the agent's Yes and No when it has asked something.
static void main_opts(void) {
  s_nopt = 0;
  if (s_qid >= 0) { add(A_YES, "Yes"); add(A_NO, "No"); }
  if (g.ctx == CTX_DRIVE) add(A_DRIVE_OFF, "Exit driving mode");
  else if (g.drive_wanted) add(A_DRIVE_ON, "Driving mode");
  if (voice_ok()) add(A_SPEAK, "Dictate");
  if (full_view() && g.ctx == CTX_DRIVE) {
    if (routed()) add(A_NODEST, "Stop directions");
  } else if (ui_has_cards()) {
    add(A_REFRESH, "Fetch new cards");
    add(A_CARDS, "Dismiss a card");
    add(A_CLEAR, "Clear the screen");
  } else {
    add(A_SHOW, "Show cards");
    add(A_REFRESH, "Fetch new cards");
  }
  show_opt(0);
}

// "Dismiss a card": each card on the screen by name.
static void card_opts(void) {
  s_nopt = 0;
  for (int i = 0; i < g.alt_count && s_nopt < MAX_OPTS; i++) {
    if (!ui_card_live(g.alt_ids[i])) continue;
    snprintf(s_opt_text[s_nopt], OPT_LEN, "%s", g.alts[i]);
    s_opts[s_nopt] = (Opt){ A_DISMISS_ONE, g.alt_ids[i], s_opt_text[s_nopt] };
    s_nopt++;
  }
  if (!s_nopt) { agent_says("There are no cards up."); main_opts(); return; }
  show_opt(0);
}

static void why_opts(void) {
  s_nopt = 0;
  add(A_IRRELEVANT, "Not relevant");
  add(A_JUST_READ, "Just read it");
  show_opt(0);
}

// ---- opening and closing -------------------------------------------------------------------------
static void frame(void *ctx);
static void tick(void) { if (!s_timer) s_timer = app_timer_register(FRAME_MS, frame, NULL); }

static void close_menu(void) {
  s_state = M_IDLE;
  if (s_timer) { app_timer_cancel(s_timer); s_timer = NULL; }
  // The cards that came while you were chatting: in now, so you see them arrive.
  if (g.layout_held) { g.layout_held = false; ui_apply_layout(); }
  ui_dirty();
}

// A closing word, then the chat goes.
static void bye(const char *text) {
  agent_says(text);
  s_state = M_BYE;
  s_opt_at = now_ms();
  tick();
}

static void open_menu(void) {
  s_nlog = 0; s_qid = -1; s_dismissed = 0; s_listening = false; s_awaiting = false;
  s_state = M_CHAT;
  s_opened_at = now_ms();
  push(false, "What can I do?", false);
  agent_thinking();               // the agent is reading the screen: its question comes in below
  comm_send_event(EVT_MENU, full_view() ? 1 : 0);
  main_opts();
  tick();
}

// ---- dictation -----------------------------------------------------------------------------------
#if defined(PBL_MICROPHONE)
static DictationSession *s_dict;
static void dictated(DictationSession *ds, DictationSessionStatus status, char *text, void *ctx) {
  s_listening = false;
  if (s_state == M_IDLE) return;
  if (status == DictationSessionStatusSuccess && text && text[0]) {
    push(true, text, false);
    agent_thinking();
    s_typing_at = now_ms();   // its time to answer starts now
    comm_send_voice(text);
    s_awaiting = true;   // held on Dictate until the answer is in
    main_opts();
    show_dictate();
    return;
  }
  agent_says("Didn't catch that. Speak, then pause: it sends by itself.");
  main_opts();
  show_dictate();
}
static void dictate(void) {
  if (!s_dict) s_dict = dictation_session_create(200, dictated, NULL);
  if (!s_dict) { agent_says("Voice isn't available."); return; }
  dictation_session_enable_confirmation(s_dict, false);
  dictation_session_enable_error_dialogs(s_dict, false);
  s_listening = true;
  if (dictation_session_start(s_dict) != DictationSessionStatusSuccess) { s_listening = false; agent_says("Voice isn't available."); }
}
#endif

// ---- picking a reply -----------------------------------------------------------------------------
static void pick(void) {
  if (g.cfg.vibe) vibes_short_pulse();
  Opt o = s_opts[s_oi];
  if (o.action != A_SPEAK) push(true, o.text, false);   // what you say is the message
  switch (o.action) {
    case A_YES: case A_NO:
      comm_send_event(EVT_ANSWER, s_qid * 2 + (o.action == A_YES ? 1 : 0));
      s_qid = -1;
      agent_thinking();
      main_opts();
      break;
    case A_SPEAK:
#if defined(PBL_MICROPHONE)
      dictate();
#endif
      main_opts();
      show_dictate();
      break;
    case A_REFRESH: comm_send_event(EVT_REFRESH, 0); bye("Getting you new cards."); break;
    case A_CARDS: agent_says("Which one?"); card_opts(); break;
    case A_DISMISS_ONE:
      ui_dismiss_card(o.card);
      comm_send_event(EVT_DISMISS_ONE, o.card);
      s_dismissed = o.card;
      agent_says("Gone. Was it not relevant, or did you just read it?");
      why_opts();
      break;
    case A_IRRELEVANT: comm_send_event(EVT_DEMOTE, s_dismissed); agent_says("OK, fewer like that."); main_opts(); break;
    case A_JUST_READ: agent_says("Got it: it stays away until something changes."); main_opts(); break;
    case A_CLEAR: ui_dismiss_all(); comm_send_event(EVT_DISMISS, 0); bye("Cleared until there's something new."); break;
    case A_SHOW: ui_restore(); comm_send_event(EVT_RESTORE, 0); bye("Here's what there is."); break;
    case A_NODEST: comm_send_event(EVT_NODEST, 0); bye("Directions off."); break;
    case A_DRIVE_OFF: comm_send_event(EVT_DRIVE_OFF, 0); bye("Driving mode off for this trip."); break;
    case A_DRIVE_ON: g.drive_wanted = false; comm_send_event(EVT_DRIVE_ON, 0); bye("Driving mode on."); break;
  }
}

// The agent's next question (qText), or what it has to say (qSay; empty: nothing).
void menu_ask(DictionaryIterator *it) {
  if (s_state != M_CHAT) return;   // you closed it meanwhile
  Tuple *q = dict_find(it, MESSAGE_KEY_qText), *sy = dict_find(it, MESSAGE_KEY_qSay), *id = dict_find(it, MESSAGE_KEY_qId);
  const char *qt = q && q->type == TUPLE_CSTRING ? (const char *)q->value : NULL;
  const char *st = sy && sy->type == TUPLE_CSTRING ? (const char *)sy->value : NULL;
  answered();
  if (qt && qt[0]) {
    agent_says(qt);
    s_qid = id ? id->value->int32 : 0;
    // "Yes" and "No" now, then the rest from where you were.
    int keep = s_nopt, at = s_oi;
    Opt rest[MAX_OPTS];
    int n = 0;
    for (int i = at; i < keep && n < MAX_OPTS - 2; i++) if (s_opts[i].action != A_YES && s_opts[i].action != A_NO) rest[n++] = s_opts[i];
    s_nopt = 0;
    add(A_YES, "Yes"); add(A_NO, "No");
    for (int i = 0; i < n; i++) s_opts[s_nopt++] = rest[i];
    show_opt(0);
    return;
  }
  agent_says(st);
  if (s_oi < s_nopt) show_opt(s_oi);   // its timer starts now, under the answer
}

static void frame(void *ctx) {
  s_timer = NULL;
  // Nothing moves on while you speak; nor while the agent answers what you said: the reply stays
  // on Dictate, ready (armed, its ring full).
  if (s_listening || s_awaiting) s_opt_at = now_ms() - ARM_MS;
  if (s_state == M_CHAT) {
    if (typing() && since(s_typing_at) >= (s_awaiting ? VOICE_WAIT_MS : WAIT_MS)) { answered(); agent_says("No answer from the agent."); }
    else if (s_awaiting && !typing()) answered();
    if (since(s_opt_at) >= ARM_MS + PROMPT_MS) {
      if (s_oi + 1 < s_nopt) show_opt(s_oi + 1);
      else { close_menu(); return; }
    }
  } else if (s_state == M_BYE && since(s_opt_at) >= BYE_MS) { close_menu(); return; }
  if (s_state != M_IDLE) tick();
  ui_dirty();
}

static void wake_over(void *ctx) { s_wake_timer = NULL; ui_dirty(); }

static bool awake(uint32_t now) { return s_woke_at && since(s_woke_at) < WAKE_MS; }

static void tap(AccelAxisType axis, int32_t direction) {
  uint32_t now = now_ms();
  if (s_last_tap && since(s_last_tap) < BURST_MS) { s_last_tap = now; return; }
  s_last_tap = now;
  comm_note_use(false);
  if (s_state == M_IDLE) {
    if (!g.cfg.menu) { ui_scroll_now(); return; }   // turned off in settings: only the light, and long text scrolls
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
  if (s_state == M_BYE) { close_menu(); return; }
  if (since(s_opt_at) < ARM_MS) return;
  pick();
}

// "Shake for menu", small, in the flat strip at the bottom, while a second shake would open it.
void menu_hint_draw(GContext *ctx) {
  if (s_state != M_IDLE || !g.cfg.menu || !awake(now_ms())) return;
  const char *t = "Shake for menu";
  GFont f = fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD);
  int w = graphics_text_layout_get_content_size(t, f, GRect(0, 0, 200, 20), GTextOverflowModeFill, GTextAlignmentCenter).w + 12;
  int cx = geo.round ? geo.center.x : geo.rail_x / 2, by = geo.screen.size.h - (geo.round ? 13 : 9);
  graphics_context_set_fill_color(ctx, ui_fg());
  graphics_fill_rect(ctx, GRect(cx - w / 2, by - 11, w, 17), 8, GCornersAll);
  graphics_context_set_text_color(ctx, ui_bg());
  graphics_draw_text(ctx, t, f, GRect(cx - w / 2, by - 13, w, 18), GTextOverflowModeFill, GTextAlignmentCenter, NULL);
}

// ---- drawing -------------------------------------------------------------------------------------
#define BG PBL_IF_COLOR_ELSE(GColorImperialPurple, GColorBlack)
#define AGENT_BUB PBL_IF_COLOR_ELSE(GColorRichBrilliantLavender, GColorWhite)
#define ME_BUB PBL_IF_COLOR_ELSE(GColorPastelYellow, GColorWhite)
#define RING_ON PBL_IF_COLOR_ELSE(GColorYellow, GColorWhite)
#define RING_OFF PBL_IF_COLOR_ELSE(GColorPurple, GColorDarkGray)
#define RING_W 3
#define RAD 10         // a bubble's corners
#define GAP 6          // between messages
#define PADX 9
#define PADY 4

// Where the chat lives: the whole screen, under a strip at the top with the agent's mark.
static int top_strip(void) { return geo.round ? 40 : 28; }
static int chat_w(void) { return geo.round ? 176 : geo.screen.size.w - 24; }
static int msg_w(void) { return geo.round ? 156 : geo.screen.size.w - 40; }
static int bottom_y(void) { return geo.screen.size.h - (geo.round ? 48 : 12); }

static GSize measure(const char *t, GFont f, int w, int max_h) {
  GSize s = graphics_text_layout_get_content_size(t, f, GRect(0, 0, w, max_h), GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft);
  if (s.h > max_h) s.h = max_h;
  return s;
}

// The ring that runs down round the reply bubble: a rounded rectangle's outline from 12 o'clock
// clockwise; `gone` (0..1000) of it is used up, the rest is lit.
static int seg_len(int i, int w, int h, int r) {
  int arc = r * 157 / 100;   // a quarter circle
  switch (i) {
    case 0: case 8: return w / 2 - r;
    case 2: case 6: return h - 2 * r;
    case 4: return w - 2 * r;
    default: return arc;
  }
}
static void outline(GContext *ctx, GRect o, int r, int from, int to) {
  int x = o.origin.x, y = o.origin.y, w = o.size.w, h = o.size.h, pos = 0;
  for (int i = 0; i < 9; i++) {
    int L = seg_len(i, w, h, r), a = from > pos ? from : pos, b = to < pos + L ? to : pos + L;
    if (b > a && L > 0) {
      int s = a - pos, e = b - pos;
      GPoint p0, p1;
      switch (i) {
        case 0: p0 = GPoint(x + w / 2 + s, y); p1 = GPoint(x + w / 2 + e, y); break;
        case 2: p0 = GPoint(x + w, y + r + s); p1 = GPoint(x + w, y + r + e); break;
        case 4: p0 = GPoint(x + w - r - s, y + h); p1 = GPoint(x + w - r - e, y + h); break;
        case 6: p0 = GPoint(x, y + h - r - s); p1 = GPoint(x, y + h - r - e); break;
        case 8: p0 = GPoint(x + r + s, y); p1 = GPoint(x + r + e, y); break;
        default: {
          // corners: 1 top right, 3 bottom right, 5 bottom left, 7 top left
          GPoint c = i == 1 ? GPoint(x + w - r, y + r) : i == 3 ? GPoint(x + w - r, y + h - r) : i == 5 ? GPoint(x + r, y + h - r) : GPoint(x + r, y + r);
          int32_t base = (i / 2) * (TRIG_MAX_ANGLE / 4);
          graphics_draw_arc(ctx, GRect(c.x - r, c.y - r, 2 * r, 2 * r), GOvalScaleModeFitCircle,
                            base + (int32_t)s * (TRIG_MAX_ANGLE / 4) / L, base + (int32_t)e * (TRIG_MAX_ANGLE / 4) / L);
          pos += L;
          continue;
        }
      }
      graphics_draw_line(ctx, p0, p1);
    }
    pos += L;
  }
}
static void ring(GContext *ctx, GRect bub, int32_t gone, bool armed) {
  GRect o = grect_inset(bub, GEdgeInsets(-(RING_W + 2)));
  int r = RAD + RING_W + 2, per = 0;
  for (int i = 0; i < 9; i++) per += seg_len(i, o.size.w, o.size.h, r);
  graphics_context_set_stroke_width(ctx, RING_W);
  graphics_context_set_stroke_color(ctx, RING_OFF);
  outline(ctx, o, r, 0, per);
  if (armed) {
    graphics_context_set_stroke_color(ctx, RING_ON);
    outline(ctx, o, r, per * gone / 1000, per);
  }
}

// Three dots bouncing in a bubble while the agent thinks.
static void dots(GContext *ctx, GPoint c, uint32_t t) {
  graphics_context_set_fill_color(ctx, GColorBlack);
  for (int i = 0; i < 3; i++) {
    int32_t a = (int32_t)(((t + (uint32_t)(2 - i) * 140) % 900) * TRIG_MAX_ANGLE / 900);
    int32_t sn = sin_lookup(a);
    int lift = sn > 0 ? 4 * sn / TRIG_MAX_RATIO : 0;
    graphics_fill_circle(ctx, GPoint(c.x - 12 + i * 12, c.y - lift), 3);
  }
}

// One message, its bottom at y; returns its top.
static int draw_msg(GContext *ctx, const Msg *m, int y) {
  GFont f = fonts_get_system_font(m->me ? FONT_KEY_GOTHIC_18_BOLD : FONT_KEY_GOTHIC_18);
  int maxw = msg_w() - 2 * PADX;
  GSize s = m->typing ? GSize(36, 14) : measure(m->text, f, maxw, 3 * 20);
  int w = s.w + 2 * PADX + 2, h = s.h + 2 * PADY + (m->typing ? 4 : 4);
  int half = chat_w() / 2, x = m->me ? geo.center.x + half - w : geo.center.x - half;
  GRect r = GRect(x, y - h, w, h);
  graphics_context_set_fill_color(ctx, m->me ? ME_BUB : AGENT_BUB);
  graphics_fill_rect(ctx, r, RAD, GCornersAll);
  if (m->typing) { dots(ctx, GPoint(r.origin.x + w / 2, r.origin.y + h / 2 + 1), since(s_typing_at)); return r.origin.y; }
  graphics_context_set_text_color(ctx, GColorBlack);
  graphics_draw_text(ctx, m->text, f, GRect(x + PADX, r.origin.y + PADY - 3, maxw + 2, s.h + 6), GTextOverflowModeTrailingEllipsis,
                     GTextAlignmentLeft, NULL);
  return r.origin.y;
}

// The reply on offer, its bottom at y, with the ring; returns its top.
// A microphone, centred on c: the capsule, its cradle and stand.
static void mic(GContext *ctx, GPoint c) {
  graphics_context_set_fill_color(ctx, GColorBlack);
  graphics_fill_rect(ctx, GRect(c.x - 3, c.y - 9, 7, 12), 3, GCornersAll);
  graphics_context_set_stroke_color(ctx, GColorBlack);
  graphics_context_set_stroke_width(ctx, 2);
  graphics_draw_arc(ctx, GRect(c.x - 6, c.y - 6, 13, 12), GOvalScaleModeFitCircle, DEG_TO_TRIGANGLE(90), DEG_TO_TRIGANGLE(270));
  graphics_draw_line(ctx, GPoint(c.x, c.y + 6), GPoint(c.x, c.y + 9));
  graphics_draw_line(ctx, GPoint(c.x - 3, c.y + 10), GPoint(c.x + 3, c.y + 10));
  graphics_context_set_stroke_width(ctx, 1);
}

static int draw_reply(GContext *ctx, int y, uint32_t el) {
  const char *t = s_opts[s_oi].text;
  int w = chat_w() - 2 * (RING_W + 2), tw = w - 2 * PADX;
  GFont f = fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD);
  GSize s = measure(t, f, tw, 2 * 26);
  if (s.h > 30) { f = fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD); s = measure(t, f, tw, 2 * 20); }
  GFont hf = fonts_get_system_font(FONT_KEY_GOTHIC_14);
  int h = s.h + 14 + 2 * PADY + 4;
  GRect r = GRect(geo.center.x - w / 2, y - h, w, h);
  graphics_context_set_fill_color(ctx, ME_BUB);
  graphics_fill_rect(ctx, r, RAD, GCornersAll);
  bool armed = el >= ARM_MS;
  int32_t gone = armed ? (int32_t)((el - ARM_MS) * 1000 / PROMPT_MS) : 0;
  ring(ctx, r, gone > 1000 ? 1000 : gone, armed);
  graphics_context_set_text_color(ctx, GColorBlack);
  int dx = 0;
  if (s_opts[s_oi].action == A_SPEAK) {   // a microphone before the word
    dx = 10;
    mic(ctx, GPoint(geo.center.x - s.w / 2 - 4, r.origin.y + PADY + s.h / 2 + 1));
  }
  graphics_draw_text(ctx, t, f, GRect(r.origin.x + PADX + dx, r.origin.y + PADY - 4, tw, s.h + 8), GTextOverflowModeTrailingEllipsis,
                     GTextAlignmentCenter, NULL);
  char hint[32];
  snprintf(hint, sizeof hint, "shake: send  \xC2\xB7  %d/%d", s_oi + 1, s_nopt);
  graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorDarkGray, GColorBlack));
  graphics_draw_text(ctx, armed ? hint : "\xE2\x80\xA6", hf, GRect(r.origin.x, r.origin.y + h - 20, w, 18), GTextOverflowModeFill,
                     GTextAlignmentCenter, NULL);
  return r.origin.y;
}

void menu_draw(GContext *ctx) {
  if (s_state == M_IDLE) return;
  uint32_t el = since(s_opened_at);
  graphics_context_set_antialiased(ctx, true);
  int W = geo.screen.size.w, H = geo.screen.size.h;
  // It springs open from the middle over the face, then fills the screen.
  if (el < POP_MS) {
    int32_t k = spring((int32_t)el * 1000 / POP_MS);
    graphics_context_set_fill_color(ctx, BG);
    if (geo.round) graphics_fill_circle(ctx, geo.center, (W / 2 + 4) * k / 1000);
    else { int w = W * k / 1000, h = H * k / 1000; graphics_fill_rect(ctx, GRect(geo.center.x - w / 2, geo.center.y - h / 2, w, h), 12, GCornersAll); }
    return;
  }
  graphics_context_set_fill_color(ctx, BG);
  graphics_fill_rect(ctx, GRect(0, 0, W, H), 0, GCornerNone);

  // A new message slides everything up into place.
  uint32_t ps = since(s_pushed_at);
  int slide = ps < SCROLL_MS ? (int)(22 * (SCROLL_MS - ps) / SCROLL_MS) : 0;
  int y = bottom_y() + slide;
  if (s_state == M_CHAT && s_nopt) y = draw_reply(ctx, y, since(s_opt_at)) - GAP - RING_W - 4;
  for (int i = s_nlog - 1; i >= 0 && y > top_strip(); i--) y = draw_msg(ctx, &s_log[i], y) - GAP;

  // The strip at the top hides what has scrolled away, with the agent's mark.
  int ts = top_strip();
  graphics_context_set_fill_color(ctx, BG);
  graphics_fill_rect(ctx, GRect(0, 0, W, ts), 0, GCornerNone);
  graphics_context_set_stroke_color(ctx, RING_OFF);
  graphics_context_set_stroke_width(ctx, 1);
  graphics_draw_line(ctx, GPoint(geo.center.x - 50, ts - 1), GPoint(geo.center.x + 50, ts - 1));
  icon_disc(ctx, ICON_SPARK, GPoint(geo.center.x, ts - 15), 10, AGENT_BUB);
}

// The backlight coming on (the back button, a flick of the wrist, a notification): you're looking,
// so text too long for its card scrolls once.
static void lit(bool on) {
  if (on) comm_note_use(true);
  if (on && s_state == M_IDLE) ui_scroll_now();
}

#ifdef LAB_MENU
// The lab's look at a chat under way: a question from the agent, then a dismissal.
static void lab_menu(void *ctx) {
  g.cfg.voice = true;
  open_menu();
  agent_says("Going to Liberty Park?");
  s_qid = 0;
  push(true, "No", false);
  s_qid = -1;
  push(false, "Gone. Was it not relevant, or did you just read it?", false);
  main_opts();
  int k = 1;
  for (int i = 0; i < s_nopt; i++) if (s_opts[i].action == A_SPEAK) k = i;
  show_opt(k);
  s_opt_at = now_ms() - ARM_MS - PROMPT_MS / 3;
  s_opened_at = now_ms() - 5000;
  s_pushed_at = s_typing_at = now_ms() - 5000;   // settled: no slide
}
#endif
void menu_init(void) {
  accel_tap_service_subscribe(tap);
  backlight_service_subscribe(lit);
#ifdef LAB_MENU
  app_timer_register(1500, lab_menu, NULL);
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
