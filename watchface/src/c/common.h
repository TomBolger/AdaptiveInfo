#pragma once
#include <pebble.h>

// ---- Protocol (keep in sync with src/pkjs/protocol.js) ----------------------
enum {
  CMD_BEGIN = 1,   // ctx, count, railColor: start a new layout
  CMD_CARD = 2,    // one card of the pending layout
  CMD_COMMIT = 3,  // apply the pending layout (animate the diff)
  CMD_MAP = 4,     // mapSeq/mapTotal/mapData: polyline chunk for the map card
  CMD_CFG = 5,     // theme, anim, showDate, dbl, vibe
  CMD_RAIL = 6,    // wxIcon, wxText: idle complications
  CMD_ALTS = 7,    // alts: "a\tb\tc" choices for "Different cards?"
  CMD_IMG = 8,     // imgSeq/imgTotal/imgData (+ imgW/imgH/imgPal/imgId first): 4-bit picture; imgSlot 1: a card's photo
  CMD_NAV = 9,     // nav*: the driving view's next turn, time left, where you are on the picture
  CMD_BUSY = 10,   // busy: 1 while the agent is working on cards (bouncing dots), 0 when done
  CMD_ASK = 11,    // qText/qId/qIcon: the agent's next yes/no question; no qText: done, qSay to show
  // Billy Companion (an Android app) and this face's phone code can't reach each other on the phone,
  // so the watch passes cx* messages between them: phone code -> CX_OUT -> watch -> CX_UP (Companion
  // hears it); Companion -> CX_DOWN -> watch -> CX_IN (the phone code hears it). Each side ignores the
  // other's. Nothing leaves the phone and watch.
  CMD_CX_OUT = 40,
  CMD_CX_DOWN = 41,
  CMD_CX_UP = 42,
  CMD_CX_IN = 43,
};

// Turn-by-turn (as in the author's PebbleMaps; keep in sync with src/pkjs/protocol.js)
enum {
  MAN_STRAIGHT = 0, MAN_SLIGHT_LEFT, MAN_LEFT, MAN_SHARP_LEFT, MAN_UTURN_LEFT,
  MAN_SLIGHT_RIGHT, MAN_RIGHT, MAN_SHARP_RIGHT, MAN_UTURN_RIGHT,
  MAN_RAMP_LEFT, MAN_RAMP_RIGHT, MAN_MERGE, MAN_FORK_LEFT, MAN_FORK_RIGHT,
  MAN_FERRY, MAN_ROUNDABOUT_LEFT, MAN_ROUNDABOUT_RIGHT, MAN_DEPART, MAN_ARRIVE, MAN_NONE = 255
};
enum { NAV_ALERT_SOON = 1, NAV_ALERT_NOW = 2, NAV_ARRIVED = 4, NAV_REROUTING = 8, NAV_FREE = 16, NAV_NO_GPS = 32, NAV_NEAR = 128 };

enum {
  EVT_HELLO = 9,
  EVT_REFRESH = 1,
  EVT_DISMISS = 2,
  EVT_RESTORE = 3,
  EVT_PICK = 4,     // evtArg = alternative index
  EVT_NONE = 5,     // "None of these"
  EVT_MENU = 6,     // the shake menu opened (evtArg 1: over a full-screen view): get questions ready
  EVT_ASK = 7,      // "Chat with the agent?": yes
  EVT_ANSWER = 8,   // evtArg = qId * 2 + (1 yes, 0 no)
  EVT_NODEST = 10,  // "Stop directions?": drive on with just the map
  EVT_VOICE = 11,   // voice: what you said (dictation)
  EVT_CANCEL = 12,  // the conversation was closed before the agent answered
  EVT_AREA = 13,    // the trip card's open area: evtArg x | y<<8 | w<<16 | h<<24 in the card, `area` w | h<<10 of the card
  EVT_DRIVE_OFF = 14,   // "Exit driving mode?": no driving view until you ask for it again
  EVT_DRIVE_ON = 15,    // "Driving mode?": back to the driving view
  EVT_DISMISS_ONE = 16, // "Dismiss <card>?": evtArg = card id; the phone lays out the rest again
  EVT_DEMOTE = 17,      // "Was it irrelevant to you?": evtArg = card id; show that kind less
};

// Contexts (rail colour/behaviour hints; keep in sync with src/pkjs/protocol.js)
enum { CTX_IDLE = 0, CTX_HOME, CTX_DESK, CTX_RUN, CTX_WALK, CTX_DRIVE, CTX_SKI, CTX_VENUE, CTX_SLEEP, CTX_TRAVEL };

enum { KIND_TEXT = 0, KIND_METRICS = 1, KIND_LIST = 2, KIND_MAP = 3, KIND_NAV = 4, KIND_HOURLY = 5, KIND_RICH = 6 };
// Weather conditions with the Weather app's icons (keep in sync with src/pkjs/protocol.js)
enum { WX_SUN, WX_PARTLY, WX_CLOUDY, WX_LIGHT_RAIN, WX_HEAVY_RAIN, WX_LIGHT_SNOW, WX_HEAVY_SNOW, WX_RAIN_SNOW, WX_GENERIC, WX_COUNT };
enum { SZ_T = 0, SZ_Q = 1, SZ_S = 2, SZ_M = 3, SZ_L = 4, SZ_V3 = 5, SZ_V4 = 6, SZ_FULL = 7 };

enum {
  ICON_NONE = 0, ICON_CALENDAR, ICON_SUN, ICON_CLOUD, ICON_RAIN, ICON_SNOW, ICON_RUN, ICON_WALK,
  ICON_CAR, ICON_MOUNTAIN, ICON_FORK, ICON_BRIEFCASE, ICON_HOME, ICON_MOON, ICON_PIN, ICON_STEPS,
  ICON_ALERT, ICON_REFRESH, ICON_DISMISS, ICON_SHUFFLE, ICON_LIFT, ICON_SPARK, ICON_CLOCK,
  ICON_BATTERY, ICON_PARTLY, ICON_WIND, ICON_BOLT, ICON_SLEEP, ICON_SUNRISE, ICON_SUNSET,
  ICON_DISTANCE, ICON_DISCONNECTED, ICON_TIDE, ICON_MONEY, ICON_FLIGHT, ICON_GIFT, ICON_COUNT
};

// Rail widgets shown when there are no cards (keep in sync with src/pkjs/protocol.js)
enum {
  W_NONE = 0, W_WEATHER, W_FORECAST, W_BATTERY, W_DATE, W_STEPS, W_SLEEP, W_WEEK, W_WORLD, W_SUN,
  W_PRECIP, W_UV, W_DISTANCE
};

// Map polyline styles
enum {
  MS_ROAD_MINOR = 0, MS_ROAD_MAJOR, MS_HIGHWAY, MS_PATH, MS_PISTE_EASY, MS_PISTE_MID, MS_PISTE_HARD,
  MS_PISTE_EXPERT, MS_LIFT, MS_ROUTE, MS_TRAIL, MS_WATER, MS_TRAFFIC_OK, MS_TRAFFIC_SLOW, MS_TRAFFIC_JAM,
  MS_HERE   // one point: where you are, on an area map (card value -4)
};

// ---- Model -------------------------------------------------------------------
#define MAX_CARDS 8
#define MAX_SLOTS 14       // live + exiting cards
#define TITLE_LEN 32
#define BODY_LEN 256
#define ITEMS_LEN 200
#define VIZ_LEN 8
// Card pictures (src/pkjs/viz.js): a calendar's timeline, one event's approach, a value's ring or
// the sky, metrics' bars, the sun's height, the moon's phase.
enum { VZ_NONE = 0, VZ_AGENDA = 1, VZ_APPROACH = 2, VZ_GLANCE = 3, VZ_PROGRESS = 4, VZ_SUN = 5, VZ_MOON = 6, VZ_SKY = 7 };
#define VZ_MARGIN 12   // px the margin pictures take from the words beside them
#define VZ_SKY_W 30    // px the sky takes from the right end of a one-row card (viz.js SKY_W)
#define MAP_MAX 4096
#define MAX_ALTS 8          // the cards on screen, for "Dismiss a card?"

typedef enum { PH_STATIC = 0, PH_ENTER, PH_MOVE, PH_EXIT, PH_REFRESH } Phase;

typedef struct {
  bool used;
  uint8_t id, kind, size, col, row, icon;
  uint8_t color;   // GColor8 argb
  int16_t value;   // map: heading in degrees (-1 none); metrics: progress; rich: stars x10 (-1 none)
  uint8_t photo;   // rich: shows picture `photo` when its id is this card's
  uint8_t viz[VIZ_LEN];   // a picture beside or instead of words: [VZ_*, ...] (src/pkjs/viz.js)
  char title[TITLE_LEN];
  char body[BODY_LEN];
  char items[ITEMS_LEN];
  // animation
  Phase phase;
  GRect from, to;
  GPoint rail_from, rail_to;
} Card;

typedef struct {
  bool anim;
  uint8_t dbl;          // 0 auto, 1 always double-shake, 2 never
  bool vibe;            // buzz when a menu choice is made
  // clock
  uint8_t font;         // 0 LECO, 1 sans, 2 serif
  bool hours_bold, minutes_bold;
  bool leading_zero;
  uint8_t hours24;      // 0 as the watch is set, 1 12-hour, 2 24-hour
  bool ampm;            // AM/PM beside the time in 12-hour
  uint8_t align;        // 0 right against the rail, 1 centred
  uint8_t hour_color, minute_color;   // GColor8; 0 = the text colour
  uint8_t bg_color;     // GColor8 background; text is black or white to suit
  uint8_t rail_fixed;   // GColor8; 0 = the rail takes the context's colour
  // with no cards
  uint8_t widgets[3];
  bool status;          // icon for phone disconnected / quiet time
  // buzzes
  bool bt_vibe;
  uint8_t hourly;       // 0 off, 1 every hour, 2 every half hour
  // health
  bool restful;         // sleep widget counts restful sleep only
  bool metric;
  bool voice;           // offer "Dictate" (to the agent) in the shake menu
  bool menu;            // two shakes open the menu; else a shake only lights the watch
  uint8_t scroll_every; // minutes between passes of long text (battery profile); 0 never
} Settings;

typedef struct {
  // persistent-ish
  Settings cfg;
  // layout
  Card cards[MAX_SLOTS];
  Card pending[MAX_CARDS];
  int pending_count;
  uint8_t ctx, pending_ctx;
  uint8_t rail_color, pending_rail_color;
  bool calm, pending_calm;
  bool drive_wanted;              // you turned driving mode off, and the phone thinks you're driving        // the calm main screen: one card under a bigger clock
  int16_t calm_top;               // ... the top of that card
  bool layout_held;     // a layout came while the shake chat was open: it goes up, animated, when it closes
  bool dismissed;
  uint32_t dismissed_at;          // ms; layouts already on their way then are ignored
  // map
  uint8_t map[MAP_MAX];
  uint16_t map_len;
  uint8_t map_stage[MAP_MAX];
  uint16_t map_stage_len;
  GBitmap *img;                   // a map picture (Google Static Maps): the trip card's or the driving view's
  uint16_t img_id;                // which picture it is (the driving view's puck positions name one)
  struct Rle *rle;                // the driving map: run-length coded (img.c), moved under the puck
  GBitmap *photo;                 // a photo for a rich card the agent built (a Google Maps place's)
  uint16_t photo_id;              // ... the card it belongs to
  // the driving view
  struct {
    bool have;
    char text[84], dist[16], remain[32], speed[12];
    int32_t eta;                  // arrival, epoch seconds (0 unknown)
    uint8_t man, then;
    uint16_t flags;
    int16_t x, y, head;           // you on picture `img` (x < 0: on the vector map's centre)
    uint16_t img;
  } nav;
  // rail widgets' data from the phone
  uint8_t wx_icon;
  char wx_text[12];
  char wx_hilo[12];
  int8_t wx_precip, wx_uv;        // -1 unknown
  int16_t sunrise, sunset;        // minutes after local midnight, -1 unknown
  char alt_name[8];
  int16_t alt_offset;             // world clock: minutes from UTC
  // alternatives for the picker
  char alts[MAX_ALTS][TITLE_LEN];   // each card's name for the menu ("Dismiss <name>?")
  uint8_t alt_ids[MAX_ALTS];         // and its card id
  int alt_count;
  bool busy;                      // the agent is working on cards
  uint32_t frames;                // screen redraws since the last heartbeat (battery report)
  uint32_t msgs_in;               // messages from the phone since the last heartbeat
  // animation progress 0..1000 (spring-eased per element)
  int32_t t;            // raw linear 0..1000
  bool animating;
  // time view transition
  int time_mode, time_mode_from;   // 0 two big lines, 1 header line, 2 in the rail, 3 calm: one big line
} State;

extern State g;

// ---- Shared helpers ------------------------------------------------------------
static inline GColor contrast(GColor c) {
  int l = 2 * ((c.argb >> 4) & 3) + 3 * ((c.argb >> 2) & 3) + (c.argb & 3);
  return l >= 9 ? GColorBlack : GColorWhite;
}
// Text cut to fit must be cut between characters: one cut in half (the phone's "…" is three bytes)
// makes the whole string invalid UTF-8, and Pebble then draws none of it. Drops a last character
// that isn't whole.
static inline void utf8_cut(char *s) {
  int len = strlen(s), i = len;
  while (i > 0 && ((uint8_t)s[i - 1] & 0xC0) == 0x80) i--;   // back over continuation bytes
  if (i == 0 || !((uint8_t)s[i - 1] & 0x80)) return;          // ends in plain ASCII
  uint8_t lead = s[i - 1];
  int need = (lead & 0xE0) == 0xC0 ? 2 : (lead & 0xF0) == 0xE0 ? 3 : (lead & 0xF8) == 0xF0 ? 4 : 1;
  if (len - (i - 1) < need) s[i - 1] = 0;
}

static inline GColor color8(uint8_t argb) { return (GColor){ .argb = argb ? argb : GColorBlueMoonARGB8 }; }

// geom.c
typedef struct {
  GRect screen;
  bool round;
  int16_t rail_x;      // left edge of the rail (round: the mandorla's leftmost point)
  GPoint rail_c;       // round: centre of the rail circle, off the right of the display
  int16_t rail_r;      // round: its radius
  int16_t orbit_r;     // round: radius pin icons orbit the rail centre at
  GPoint center;
  int16_t radius;
  GRect stage;         // full stage (left of rail)
  GRect grid;          // card grid area
  int16_t cell_w, cell_h;
  GRect header;        // compact time header
} Geom;
extern Geom geo;
void geom_init(GRect bounds);
GRect geom_card_rect(uint8_t size, uint8_t col, uint8_t row);
int16_t geom_rail_left(int y, int grow);
bool geom_span(GRect rc, int y, int k, int16_t *l, int16_t *r);
GRect geom_content(GRect rc, int y, int h, int pad);
void geom_rail_beside(const GPoint *at, const int *ink, int n, GPoint *out);
GPoint geom_rail_point(int index, int count, bool full);
int isqrt(int v);

// anim.c
int32_t spring(int32_t t);        // t 0..1000 -> eased 0..~1110..1000
int32_t ease_in(int32_t t);
GRect anim_rect(const Card *c, int32_t t);
GPoint anim_point(GPoint a, GPoint b, int32_t e);
void anim_start(void);
void anim_snapshot(void);

// icons.c
#define ICON_SIZE 25
void icon_draw(GContext *ctx, int id, GPoint c);
int icon_ink_r(int id);
void icon_disc(GContext *ctx, int id, GPoint c, int r, GColor fill);
void icons_deinit(void);

// wx.c
void wx_draw(GContext *ctx, int wx, int moon, GPoint c, int r);
#define WX_SMALL 17   // the icons drawn small, at most: a one-row forecast (bigger, and their lines thicken)
void wx_draw_small(GContext *ctx, int wx, int moon, GPoint c, int r);
void moon_draw(GContext *ctx, GPoint c, int radius, int elong, GColor outline);
void wx_deinit(void);

// ui.c
void ui_init(Window *w);
void ui_deinit(void);
void ui_busy(bool on);
void ui_dirty(void);
void ui_apply_layout(void);
GColor ui_bg(void);
GColor ui_fg(void);
GColor ui_rail(void);
GColor ui_rail_text(void);
void ui_dismiss_all(void);
void ui_dismiss_card(uint8_t id);
bool ui_card_live(uint8_t id);
void ui_restore(void);
void ui_scroll_now(void);   // the screen just lit: scroll long text now
bool ui_has_cards(void);
void ui_save_screen(void);   // the cards on screen, kept for the next start
bool ui_load_screen(void);   // ... and put back at once, before the phone answers
void ui_card_shape(GContext *ctx, GRect rc, GColor fill, GColor stroke);
void ui_card_frame(GContext *ctx, GRect rc);

// clock.c
void clock_update(struct tm *t);
void clock_draw(GContext *ctx);
void clock_deinit(void);
GColor clock_color(int line);

// widgets.c
void widgets_draw(GContext *ctx);
void widgets_nav(GContext *ctx);
void widgets_header(GContext *ctx, int clock_left, int clock_right, int bottom);
void widgets_deinit(void);
void status_draw(GContext *ctx);

// main.c
void settings_save(void);

// nav.c
void nav_message(DictionaryIterator *it);
void nav_draw(GContext *ctx, GRect rc, const Card *c);
bool nav_showing(void);
bool nav_present(void);
void maneuver_draw(GContext *ctx, int code, GPoint c, int size, GColor fg, GColor ghost);

// ui.c (map)
void ui_map_lines(GContext *ctx, GRect clip, int cx, int cy, int S);

// img.c
void img_chunk(DictionaryIterator *it);
void img_deinit(void);
void img_nav_named(uint16_t id);
// The driving map picture, kept run-length coded (see packRle in src/pkjs/mapimage.js).
typedef struct Rle { uint16_t w, h, id; uint8_t pal[16]; uint32_t len, got; uint8_t data[]; } Rle;
void img_draw_rle(GContext *ctx, const Rle *r, GPoint off);
void menu_init(void);
void menu_deinit(void);
void menu_draw(GContext *ctx);
void menu_hint_draw(GContext *ctx);
bool menu_active(void);
void menu_ask(DictionaryIterator *it);

// comm.c
void comm_init(void);
void comm_send_heartbeat(void);
void comm_tick(void);   // each minute: a heartbeat when one is due
void comm_send_event(int evt, int arg);
void comm_send_area(int rect, int frame);
void comm_send_voice(const char *text);
void comm_note_use(bool light);   // the backlight came on (true) or a shake (false)
void comm_note_unplug(void);
