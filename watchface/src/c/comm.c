#include "common.h"

static uint32_t s_seq;
static int s_pending_evt, s_pending_arg;
static AppTimer *s_retry;

static void copy_str(char *dst, int n, Tuple *t) {
  if (!t) { dst[0] = 0; return; }
  strncpy(dst, t->value->cstring, n - 1);
  dst[n - 1] = 0;
}

static int32_t i32(DictionaryIterator *it, uint32_t key, int32_t def) {
  Tuple *t = dict_find(it, key);
  return t ? t->value->int32 : def;
}

static void save_settings(void) { persist_write_data(1, &g.cfg, sizeof g.cfg); }

static void parse_alts(const char *s) {
  g.alt_count = 0;
  while (*s && g.alt_count < MAX_ALTS) {
    const char *tab = strchr(s, '\t');
    int n = tab ? tab - s : (int)strlen(s);
    if (n >= TITLE_LEN) n = TITLE_LEN - 1;
    memcpy(g.alts[g.alt_count], s, n);
    g.alts[g.alt_count][n] = 0;
    g.alt_count++;
    if (!tab) break;
    s = tab + 1;
  }
}

static void inbox(DictionaryIterator *it, void *ctx) {
  int cmd = i32(it, MESSAGE_KEY_cmd, 0);
  switch (cmd) {
    case CMD_BEGIN:
      g.pending_ctx = i32(it, MESSAGE_KEY_ctx, 0);
      g.pending_rail_color = i32(it, MESSAGE_KEY_railColor, g.rail_color);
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
      copy_str(c->title, TITLE_LEN, dict_find(it, MESSAGE_KEY_title));
      copy_str(c->body, BODY_LEN, dict_find(it, MESSAGE_KEY_body));
      copy_str(c->items, ITEMS_LEN, dict_find(it, MESSAGE_KEY_items));
      break;
    }
    case CMD_COMMIT:
      ui_apply_layout();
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
    case CMD_CFG:
      g.cfg.theme = i32(it, MESSAGE_KEY_theme, g.cfg.theme);
      g.cfg.anim = i32(it, MESSAGE_KEY_anim, g.cfg.anim);
      g.cfg.show_date = i32(it, MESSAGE_KEY_showDate, g.cfg.show_date);
      g.cfg.dbl = i32(it, MESSAGE_KEY_dbl, g.cfg.dbl);
      g.cfg.vibe = i32(it, MESSAGE_KEY_vibe, g.cfg.vibe);
      save_settings();
      ui_dirty();
      break;
    case CMD_RAIL:
      g.wx_icon = i32(it, MESSAGE_KEY_wxIcon, g.wx_icon);
      copy_str(g.wx_text, sizeof g.wx_text, dict_find(it, MESSAGE_KEY_wxText));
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

static int32_t health_sum(HealthMetric m, time_t from, time_t to) {
  HealthServiceAccessibilityMask mask = health_service_metric_accessible(m, from, to);
  if (!(mask & HealthServiceAccessibilityMaskAvailable)) return 0;
  return (int32_t)health_service_sum(m, from, to);
}

void comm_send_heartbeat(void) {
  DictionaryIterator *out;
  if (app_message_outbox_begin(&out) != APP_MSG_OK) return;
  time_t now = time(NULL);
  dict_write_int32(out, MESSAGE_KEY_hb, ++s_seq);
  dict_write_int32(out, MESSAGE_KEY_steps, health_sum(HealthMetricStepCount, time_start_of_today(), now));
  dict_write_int32(out, MESSAGE_KEY_cadence, health_sum(HealthMetricStepCount, now - 180, now - 60));
  dict_write_int32(out, MESSAGE_KEY_act, (int32_t)health_service_peek_current_activities());
  dict_write_int32(out, MESSAGE_KEY_batt, battery_state_service_peek().charge_percent);
  dict_write_int32(out, MESSAGE_KEY_dism, g.dismissed ? 1 : 0);
  app_message_outbox_send();
}

static void outbox_failed(DictionaryIterator *it, AppMessageResult reason, void *ctx) {
  APP_LOG(APP_LOG_LEVEL_WARNING, "outbox failed %d", (int)reason);
}

static void hello(void *ctx) { comm_send_event(EVT_HELLO, 0); }

void comm_init(void) {
  app_message_register_inbox_received(inbox);
  app_message_register_outbox_failed(outbox_failed);
  uint32_t in = app_message_inbox_size_maximum();
  if (in > 1536) in = 1536;
  app_message_open(in, 128);
  app_timer_register(800, hello, NULL);
}
