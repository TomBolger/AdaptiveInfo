#include "common.h"

static uint32_t s_seq;
static int s_pending_evt, s_pending_arg;
static int s_area;   // the trip card's size, sent with EVT_AREA
static AppTimer *s_retry;
// Heartbeat cadence. The phone says how often it wants to hear from the watch (every minute while
// you're on the move or something is coming up; less often when you've been sitting still). Steps
// on the watch bring it back to every minute at once, for a few minutes, so a walk to the car or
// out of the door is seen straight away whatever the phone last said.
static int s_hb_every = 1, s_hb_wait, s_hb_fast;
// Whether you're wearing and using the watch (the phone decides, wear.js): the backlight coming on and
// shakes since the last heartbeat, sent with it. While the phone says the watch is resting (on the
// charger, off your wrist, unused), the first sign of use sends a heartbeat at once, so your AI wakes
// with you rather than at the next 15-minute check-in.
static int s_lights, s_taps;
static bool s_resting;

static void copy_str(char *dst, int n, Tuple *t) {
  if (!t) { dst[0] = 0; return; }
  strncpy(dst, t->value->cstring, n - 1);
  dst[n - 1] = 0;
  utf8_cut(dst);
}

static int32_t i32(DictionaryIterator *it, uint32_t key, int32_t def) {
  Tuple *t = dict_find(it, key);
  return t ? t->value->int32 : def;
}


// The cards on screen for "Dismiss a card?": "id:name", tab-separated, in reading order.
static void parse_alts(const char *s) {
  g.alt_count = 0;
  while (*s && g.alt_count < MAX_ALTS) {
    const char *tab = strchr(s, '\t');
    int n = tab ? tab - s : (int)strlen(s);
    int id = 0, k = 0;
    while (k < n && s[k] >= '0' && s[k] <= '9') id = id * 10 + (s[k++] - '0');
    if (k > 0 && k < n && s[k] == ':') {
      const char *name = s + k + 1;
      int m = n - k - 1;
      if (m >= TITLE_LEN) m = TITLE_LEN - 1;
      memcpy(g.alts[g.alt_count], name, m);
      g.alts[g.alt_count][m] = 0;
      utf8_cut(g.alts[g.alt_count]);
      g.alt_ids[g.alt_count] = (uint8_t)id;
      g.alt_count++;
    }
    if (!tab) break;
    s = tab + 1;
  }
}

// Billy Companion <-> this face's phone code, through the watch (see CMD_CX_* in common.h). A few
// messages wait here while the outbox is busy; the senders on both sides go one message at a time.
#define CX_TEXT 400
#define CX_SLOTS 4
typedef struct { uint8_t cmd, part, of, kind; int32_t id; uint16_t len; char text[CX_TEXT + 1]; } CxMsg;
static CxMsg s_cx[CX_SLOTS];
static int s_cx_head, s_cx_count;
static AppTimer *s_cx_timer;

static bool cx_send(const CxMsg *m) {
  DictionaryIterator *out;
  if (app_message_outbox_begin(&out) != APP_MSG_OK) return false;
  dict_write_int32(out, MESSAGE_KEY_cmd, m->cmd);
  dict_write_int32(out, MESSAGE_KEY_cxKind, m->kind);
  dict_write_int32(out, MESSAGE_KEY_cxId, m->id);
  dict_write_int32(out, MESSAGE_KEY_cxPart, m->part);
  dict_write_int32(out, MESSAGE_KEY_cxOf, m->of);
  if (m->len) dict_write_cstring(out, MESSAGE_KEY_cxText, m->text);
  return app_message_outbox_send() == APP_MSG_OK;
}

static void cx_pump(void *ctx) {
  s_cx_timer = NULL;
  if (!s_cx_count) return;
  if (!cx_send(&s_cx[s_cx_head])) { s_cx_timer = app_timer_register(150, cx_pump, NULL); return; }
  s_cx_head = (s_cx_head + 1) % CX_SLOTS;
  s_cx_count--;   // the next one goes when this one is through (outbox_sent)
}

static void cx_forward(DictionaryIterator *it, int cmd) {
  if (s_cx_count >= CX_SLOTS) return;   // full: the sender times out and tries again
  CxMsg *m = &s_cx[(s_cx_head + s_cx_count) % CX_SLOTS];
  m->cmd = (uint8_t)cmd;
  m->kind = (uint8_t)i32(it, MESSAGE_KEY_cxKind, 0);
  m->id = i32(it, MESSAGE_KEY_cxId, 0);
  m->part = (uint8_t)i32(it, MESSAGE_KEY_cxPart, 0);
  m->of = (uint8_t)i32(it, MESSAGE_KEY_cxOf, 1);
  m->len = 0;
  m->text[0] = 0;
  Tuple *t = dict_find(it, MESSAGE_KEY_cxText);
  if (t && t->type == TUPLE_CSTRING) {
    size_t n = strlen(t->value->cstring);
    if (n > CX_TEXT) n = CX_TEXT;
    memcpy(m->text, t->value->cstring, n);
    m->text[n] = 0;
    m->len = (uint16_t)n;
  }
  s_cx_count++;
  if (s_cx_count == 1 && !s_cx_timer) cx_pump(NULL);
}

static void inbox(DictionaryIterator *it, void *ctx) {
  g.msgs_in++;
  int cmd = i32(it, MESSAGE_KEY_cmd, 0);
  Tuple *hbe = dict_find(it, MESSAGE_KEY_hbEvery);
  if (hbe) {
    int v = hbe->value->int32;
    s_hb_every = v < 1 ? 1 : v > 15 ? 15 : v;
    if (s_hb_wait > s_hb_every) s_hb_wait = s_hb_every;
  }
  Tuple *rest = dict_find(it, MESSAGE_KEY_rest);
  if (rest) s_resting = rest->value->int32 != 0;
  switch (cmd) {
    case CMD_BEGIN:
      g.pending_ctx = i32(it, MESSAGE_KEY_ctx, 0);
      g.pending_rail_color = i32(it, MESSAGE_KEY_railColor, g.rail_color);
      g.pending_calm = i32(it, MESSAGE_KEY_calm, 0) != 0;
      g.drive_wanted = i32(it, MESSAGE_KEY_driveOff, 0) != 0;
      g.pending_count = 0;
      break;
    case CMD_CARD: {
      if (g.pending_count >= MAX_CARDS) break;
      Card *c = &g.pending[g.pending_count++];
      memset(c, 0, sizeof *c);
      c->id = i32(it, MESSAGE_KEY_cid, g.pending_count);
      c->kind = i32(it, MESSAGE_KEY_kind, KIND_TEXT);
      c->size = i32(it, MESSAGE_KEY_size, SZ_S);
      c->col = i32(it, MESSAGE_KEY_col, 0);
      c->row = i32(it, MESSAGE_KEY_row, 0);
      c->icon = i32(it, MESSAGE_KEY_icon, 0);
      c->color = i32(it, MESSAGE_KEY_color, 0);
      c->value = i32(it, MESSAGE_KEY_value, -1);
      c->photo = i32(it, MESSAGE_KEY_photo, 0);
      copy_str(c->title, TITLE_LEN, dict_find(it, MESSAGE_KEY_title));
      copy_str(c->body, BODY_LEN, dict_find(it, MESSAGE_KEY_body));
      copy_str(c->items, ITEMS_LEN, dict_find(it, MESSAGE_KEY_items));
      Tuple *vz = dict_find(it, MESSAGE_KEY_viz);
      if (vz && vz->type == TUPLE_BYTE_ARRAY) memcpy(c->viz, vz->value->data, vz->length < VIZ_LEN ? vz->length : VIZ_LEN);
      break;
    }
    case CMD_COMMIT:
      // While the shake chat covers the face, the new cards wait, so they're seen arriving.
      if (menu_active()) g.layout_held = true;
      else ui_apply_layout();
      break;
    case CMD_MAP: {
      int seq = i32(it, MESSAGE_KEY_mapSeq, 0), total = i32(it, MESSAGE_KEY_mapTotal, 1);
      Tuple *d = dict_find(it, MESSAGE_KEY_mapData);
      if (seq == 0) g.map_stage_len = 0;
      if (d && g.map_stage_len + d->length <= MAP_MAX) {
        memcpy(g.map_stage + g.map_stage_len, d->value->data, d->length);
        g.map_stage_len += d->length;
      }
      if (seq >= total - 1) {
        memcpy(g.map, g.map_stage, g.map_stage_len);
        g.map_len = g.map_stage_len;
        ui_dirty();
      }
      break;
    }
    case CMD_IMG:
      img_chunk(it);
      break;
    case CMD_NAV:
      nav_message(it);
      break;
    case CMD_BUSY:
      ui_busy(i32(it, MESSAGE_KEY_busy, 0) != 0);
      break;
    case CMD_ASK:
      menu_ask(it);
      break;
    case CMD_CX_OUT:
      cx_forward(it, CMD_CX_UP);
      break;
    case CMD_CX_DOWN:
      cx_forward(it, CMD_CX_IN);
      break;
    case CMD_CFG: {
      Settings *c = &g.cfg;
      c->anim = i32(it, MESSAGE_KEY_anim, c->anim);
      c->dbl = i32(it, MESSAGE_KEY_dbl, c->dbl);
      c->vibe = i32(it, MESSAGE_KEY_vibe, c->vibe);
      c->font = i32(it, MESSAGE_KEY_font, c->font);
      c->hours_bold = i32(it, MESSAGE_KEY_hBold, c->hours_bold);
      c->minutes_bold = i32(it, MESSAGE_KEY_mBold, c->minutes_bold);
      c->leading_zero = i32(it, MESSAGE_KEY_lead, c->leading_zero);
      c->hours24 = i32(it, MESSAGE_KEY_h24, c->hours24);
      c->ampm = i32(it, MESSAGE_KEY_ampm, c->ampm);
      c->align = i32(it, MESSAGE_KEY_align, c->align);
      c->hour_color = i32(it, MESSAGE_KEY_hColor, c->hour_color);
      c->minute_color = i32(it, MESSAGE_KEY_mColor, c->minute_color);
      c->bg_color = i32(it, MESSAGE_KEY_bg, c->bg_color);
      c->rail_fixed = i32(it, MESSAGE_KEY_railFixed, c->rail_fixed);
      for (int i = 0; i < 3; i++) c->widgets[i] = i32(it, MESSAGE_KEY_widget + i, c->widgets[i]);
      c->status = i32(it, MESSAGE_KEY_status, c->status);
      c->bt_vibe = i32(it, MESSAGE_KEY_btVibe, c->bt_vibe);
      c->hourly = i32(it, MESSAGE_KEY_hourly, c->hourly);
      c->restful = i32(it, MESSAGE_KEY_restful, c->restful);
      c->metric = i32(it, MESSAGE_KEY_metric, c->metric);
      c->voice = i32(it, MESSAGE_KEY_voiceOn, c->voice);
      c->menu = i32(it, MESSAGE_KEY_menuOn, c->menu);
      c->scroll_every = i32(it, MESSAGE_KEY_scrollEvery, c->scroll_every);
      settings_save();
      time_t now = time(NULL);
      clock_update(localtime(&now));   // leading zero may have changed
      ui_dirty();
      break;
    }
    case CMD_RAIL:
      g.wx_icon = i32(it, MESSAGE_KEY_wxIcon, g.wx_icon);
      copy_str(g.wx_text, sizeof g.wx_text, dict_find(it, MESSAGE_KEY_wxText));
      copy_str(g.wx_hilo, sizeof g.wx_hilo, dict_find(it, MESSAGE_KEY_wxHiLo));
      g.wx_precip = i32(it, MESSAGE_KEY_wxPrecip, g.wx_precip);
      g.wx_uv = i32(it, MESSAGE_KEY_wxUv, g.wx_uv);
      g.sunrise = i32(it, MESSAGE_KEY_sunrise, g.sunrise);
      g.sunset = i32(it, MESSAGE_KEY_sunset, g.sunset);
      if (dict_find(it, MESSAGE_KEY_altName)) copy_str(g.alt_name, sizeof g.alt_name, dict_find(it, MESSAGE_KEY_altName));
      g.alt_offset = i32(it, MESSAGE_KEY_altOffset, g.alt_offset);
      if (!g.cards[0].used && dict_find(it, MESSAGE_KEY_railColor)) g.rail_color = i32(it, MESSAGE_KEY_railColor, g.rail_color);
      ui_dirty();
      break;
    case CMD_ALTS: {
      Tuple *t = dict_find(it, MESSAGE_KEY_alts);
      parse_alts(t ? t->value->cstring : "");
      break;
    }
  }
}

static bool send_event_now(int evt, int arg) {
  DictionaryIterator *out;
  if (app_message_outbox_begin(&out) != APP_MSG_OK) return false;
  dict_write_int32(out, MESSAGE_KEY_evt, evt);
  dict_write_int32(out, MESSAGE_KEY_evtArg, arg);
  dict_write_int32(out, MESSAGE_KEY_dism, g.dismissed ? 1 : 0);
  dict_write_int32(out, MESSAGE_KEY_frames, (int32_t)g.frames);
  dict_write_int32(out, MESSAGE_KEY_msgsIn, (int32_t)g.msgs_in);
  g.frames = 0;
  g.msgs_in = 0;
  if (evt == EVT_AREA) dict_write_int32(out, MESSAGE_KEY_area, s_area);
  return app_message_outbox_send() == APP_MSG_OK;
}

static void retry(void *ctx) {
  s_retry = NULL;
  if (!s_pending_evt) return;
  if (send_event_now(s_pending_evt, s_pending_arg)) s_pending_evt = 0;
  else s_retry = app_timer_register(700, retry, NULL);
}

void comm_send_event(int evt, int arg) {
  if (send_event_now(evt, arg)) return;
  s_pending_evt = evt;
  s_pending_arg = arg;
  if (!s_retry) s_retry = app_timer_register(500, retry, NULL);
}

// Where the trip card has room for its route, so the phone fits Google's picture to the same box.
void comm_send_area(int rect, int frame) {
  s_area = frame;
  comm_send_event(EVT_AREA, rect);
}

void comm_send_voice(const char *text) {
  DictionaryIterator *out;
  if (app_message_outbox_begin(&out) != APP_MSG_OK) return;
  dict_write_int32(out, MESSAGE_KEY_evt, EVT_VOICE);
  dict_write_cstring(out, MESSAGE_KEY_voice, text);
  app_message_outbox_send();
}

static int32_t health_sum(HealthMetric m, time_t from, time_t to) {
  HealthServiceAccessibilityMask mask = health_service_metric_accessible(m, from, to);
  if (!(mask & HealthServiceAccessibilityMaskAvailable)) return 0;
  return (int32_t)health_service_sum(m, from, to);
}

// The last 20 minutes from Health's minute records: how much the watch moved (vmc), how often it
// turned (a watch lying on a table never does), steps and any heart rate. Records can lag a few
// minutes; none at all (no Health) leaves valid at 0 and the phone goes by the rest.
#define WEAR_MIN 20
typedef struct { int valid, vmc, turns, steps; bool hr; } Wear;
static Wear wear_read(time_t now) {
  Wear w = { 0 };
  static HealthMinuteData m[WEAR_MIN];
  time_t from = now - WEAR_MIN * 60, to = now;
  uint32_t n = health_service_get_minute_history(m, WEAR_MIN, &from, &to);
  int last = -1;
  for (uint32_t i = 0; i < n; i++) {
    if (m[i].is_invalid) continue;
    w.valid++;
    w.vmc += m[i].vmc;
    w.steps += m[i].steps;
    if (m[i].heart_rate_bpm) w.hr = true;
    if (last >= 0 && m[i].orientation != last) w.turns++;
    last = m[i].orientation;
  }
  return w;
}
static int cap(int v, int hi) { return v < 0 ? 0 : v > hi ? hi : v; }

void comm_note_use(bool light) {
  if (light) s_lights++; else s_taps++;
  if (s_resting) { s_resting = false; s_hb_wait = 1; comm_send_heartbeat(); }   // the phone says again if it disagrees
}
void comm_note_unplug(void) {
  if (!s_resting) return;
  s_hb_fast = 10;   // off the charger: every minute for a while, so it sees you put it on
  comm_send_heartbeat();
}

void comm_send_heartbeat(void) {
  DictionaryIterator *out;
  if (app_message_outbox_begin(&out) != APP_MSG_OK) return;
  time_t now = time(NULL);
  Wear w = wear_read(now);
  BatteryChargeState b = battery_state_service_peek();
  // use: lights (6 bits), shakes (6 bits), on the charger, a heart rate seen, minutes of records.
  dict_write_int32(out, MESSAGE_KEY_use, cap(s_lights, 63) | cap(s_taps, 63) << 6 | (b.is_plugged ? 1 << 12 : 0) |
                                         (w.hr ? 1 << 13 : 0) | cap(w.valid, 255) << 16);
  dict_write_int32(out, MESSAGE_KEY_vmc, w.vmc);
  dict_write_int32(out, MESSAGE_KEY_turns, w.turns | cap(w.steps, 65535) << 8);
  s_lights = 0;
  s_taps = 0;
  dict_write_int32(out, MESSAGE_KEY_hb, ++s_seq);
  dict_write_int32(out, MESSAGE_KEY_steps, health_sum(HealthMetricStepCount, time_start_of_today(), now));
  dict_write_int32(out, MESSAGE_KEY_cadence, health_sum(HealthMetricStepCount, now - 180, now - 60));
  dict_write_int32(out, MESSAGE_KEY_act, (int32_t)health_service_peek_current_activities());
  dict_write_int32(out, MESSAGE_KEY_batt, battery_state_service_peek().charge_percent);
  dict_write_int32(out, MESSAGE_KEY_dism, g.dismissed ? 1 : 0);
  dict_write_int32(out, MESSAGE_KEY_frames, (int32_t)g.frames);
  dict_write_int32(out, MESSAGE_KEY_msgsIn, (int32_t)g.msgs_in);
  g.frames = 0;
  g.msgs_in = 0;
  app_message_outbox_send();
}

void comm_tick(void) {
  time_t now = time(NULL);
  // Walking (or running) in the last two minutes: every minute, and for five minutes after.
  int32_t walked = health_sum(HealthMetricStepCount, now - 150, now);
  if (s_resting && walked > 10) { s_resting = false; s_hb_wait = 1; }   // walking with it: wake now
  if (walked > 40) s_hb_fast = 5;
  else if (s_hb_fast > 0) s_hb_fast--;
  if (--s_hb_wait > 0 && s_hb_fast == 0) return;
  s_hb_wait = s_hb_every;
  comm_send_heartbeat();
}

static void outbox_failed(DictionaryIterator *it, AppMessageResult reason, void *ctx) {
  APP_LOG(APP_LOG_LEVEL_WARNING, "outbox failed %d", (int)reason);
  if (s_cx_count && !s_cx_timer) s_cx_timer = app_timer_register(150, cx_pump, NULL);   // the next one still goes
}

static void outbox_sent(DictionaryIterator *it, void *ctx) {
  if (s_cx_count && !s_cx_timer) s_cx_timer = app_timer_register(20, cx_pump, NULL);
}

static void hello(void *ctx) { comm_send_event(EVT_HELLO, 0); }

void comm_init(void) {
  app_message_register_inbox_received(inbox);
  app_message_register_outbox_failed(outbox_failed);
  app_message_register_outbox_sent(outbox_sent);
  uint32_t in = app_message_inbox_size_maximum();
  if (in > 1536) in = 1536;
  app_message_open(in, 560);   // 128 for our events; room for a Companion message passing through
  app_timer_register(800, hello, NULL);
}
