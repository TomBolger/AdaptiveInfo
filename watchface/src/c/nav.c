#include "common.h"

// The driving view: a heading-up map with you on it, the next turn across the top and time left
// across the bottom. Laid out as the author's PebbleMaps lays out its navigation window
// (src/c/win_nav.c), and its maneuver arrows and position arrow are ported from there (ui.c).
// The phone (src/pkjs/drive.js) does the navigating; this only draws and buzzes.

#define C_NAVGREEN GColorJaegerGreen
#define C_NAVGREEN_DK GColorDarkGreen

// ---- Maneuver arrows (PebbleMaps ui.c): a thick polyline and a head on a 40x40 design square,
// drawn for right turns and mirrored for left. ---------------------------------------------------
static GPoint s_c;
static int s_sz;
static inline GPoint P(int x, int y) { return GPoint(s_c.x + (x - 20) * s_sz / 40, s_c.y + (y - 20) * s_sz / 40); }
static inline int S(int v) { int r = v * s_sz / 40; return r < 1 ? 1 : r; }

typedef struct {
  int8_t n;
  int8_t pts[12];
  int8_t ghost[4];  // optional faint branch (x1,y1,x2,y2), all zero = none
} ManShape;

static const ManShape MAN_SHAPES[] = {
  [MAN_STRAIGHT]     = {2, {20, 38, 20, 8}, {0}},
  [MAN_SLIGHT_RIGHT] = {3, {15, 38, 15, 24, 27, 11}, {0}},
  [MAN_RIGHT]        = {3, {12, 38, 12, 19, 30, 19}, {0}},
  [MAN_SHARP_RIGHT]  = {3, {13, 38, 13, 9, 28, 25}, {0}},
  [MAN_UTURN_RIGHT]  = {6, {11, 38, 11, 15, 15, 8, 25, 8, 29, 15, 29, 26}, {0}},
  [MAN_RAMP_RIGHT]   = {3, {15, 38, 15, 24, 27, 11}, {15, 24, 15, 4}},
  [MAN_FORK_RIGHT]   = {3, {20, 38, 20, 25, 29, 12}, {20, 25, 11, 12}},
  [MAN_MERGE]        = {3, {28, 38, 20, 24, 20, 8}, {12, 38, 20, 24}},
};

static void draw_shape(GContext *ctx, const ManShape *sh, bool mirror, GColor fg, GColor ghost) {
  int sw = s_sz / 7;
  if (sw < 2) sw = 2;
  GPoint pts[6];
  for (int i = 0; i < sh->n; i++) {
    int x = sh->pts[2 * i];
    if (mirror) x = 40 - x;
    pts[i] = P(x, sh->pts[2 * i + 1]);
  }
  if (sh->ghost[0] || sh->ghost[1]) {
    graphics_context_set_stroke_color(ctx, ghost);
    graphics_context_set_stroke_width(ctx, sw > 3 ? sw - 2 : 2);
    int x1 = mirror ? 40 - sh->ghost[0] : sh->ghost[0];
    int x2 = mirror ? 40 - sh->ghost[2] : sh->ghost[2];
    graphics_draw_line(ctx, P(x1, sh->ghost[1]), P(x2, sh->ghost[3]));
  }
  graphics_context_set_stroke_color(ctx, fg);
  graphics_context_set_fill_color(ctx, fg);
  graphics_context_set_stroke_width(ctx, sw);
  // shorten the final segment so the head sits at the end
  GPoint a = pts[sh->n - 2], b = pts[sh->n - 1];
  int dx = b.x - a.x, dy = b.y - a.y;
  int len = isqrt(dx * dx + dy * dy);
  if (len == 0) len = 1;
  int hl = sw * 2;          // head length
  int hw = sw * 3 / 2 + 1;  // head half-width
  GPoint base = GPoint(b.x - dx * hl / len, b.y - dy * hl / len);
  for (int i = 0; i < sh->n - 2; i++) graphics_draw_line(ctx, pts[i], pts[i + 1]);
  graphics_draw_line(ctx, a, base);
  for (int i = 1; i < sh->n - 1; i++) graphics_fill_circle(ctx, pts[i], sw / 2);
  GPoint head[3] = {
    b,
    GPoint(base.x + (-dy) * hw / len, base.y + dx * hw / len),
    GPoint(base.x - (-dy) * hw / len, base.y - dx * hw / len),
  };
  GPath path = { .num_points = 3, .points = head };
  gpath_draw_filled(ctx, &path);
  graphics_context_set_stroke_width(ctx, 1);
}

// A chequered flag on a pole (arrive) and a position arrow (depart), drawn on the same square.
static void draw_flag(GContext *ctx, GColor fg) {
  graphics_context_set_stroke_color(ctx, fg);
  graphics_context_set_stroke_width(ctx, S(3));
  graphics_draw_line(ctx, P(10, 38), P(10, 4));
  graphics_context_set_fill_color(ctx, fg);
  int x0 = P(11, 0).x, y0 = P(0, 5).y, cw = S(6), chh = S(6);
  for (int r = 0; r < 3; r++)
    for (int k = 0; k < 4; k++)
      if ((r + k) % 2 == 0) graphics_fill_rect(ctx, GRect(x0 + k * cw, y0 + r * chh, cw, chh), 0, GCornerNone);
  graphics_context_set_stroke_width(ctx, 1);
  graphics_draw_rect(ctx, GRect(x0, y0, cw * 4, chh * 3));
}

static void draw_depart(GContext *ctx, GColor fg) {
  GPoint pts[4] = { P(20, 4), P(33, 36), P(20, 28), P(7, 36) };
  GPath path = { .num_points = 4, .points = pts };
  graphics_context_set_fill_color(ctx, fg);
  gpath_draw_filled(ctx, &path);
}

void maneuver_draw(GContext *ctx, int code, GPoint c, int size, GColor fg, GColor ghost) {
  s_c = c;
  s_sz = size;
  graphics_context_set_antialiased(ctx, true);
  switch (code) {
    case MAN_STRAIGHT:
    case MAN_NONE:
      draw_shape(ctx, &MAN_SHAPES[MAN_STRAIGHT], false, fg, ghost);
      break;
    case MAN_SLIGHT_RIGHT: case MAN_RIGHT: case MAN_SHARP_RIGHT: case MAN_UTURN_RIGHT:
    case MAN_RAMP_RIGHT: case MAN_FORK_RIGHT: case MAN_MERGE:
      draw_shape(ctx, &MAN_SHAPES[code], false, fg, ghost);
      break;
    case MAN_SLIGHT_LEFT: draw_shape(ctx, &MAN_SHAPES[MAN_SLIGHT_RIGHT], true, fg, ghost); break;
    case MAN_LEFT: draw_shape(ctx, &MAN_SHAPES[MAN_RIGHT], true, fg, ghost); break;
    case MAN_SHARP_LEFT: draw_shape(ctx, &MAN_SHAPES[MAN_SHARP_RIGHT], true, fg, ghost); break;
    case MAN_UTURN_LEFT: draw_shape(ctx, &MAN_SHAPES[MAN_UTURN_RIGHT], true, fg, ghost); break;
    case MAN_RAMP_LEFT: draw_shape(ctx, &MAN_SHAPES[MAN_RAMP_RIGHT], true, fg, ghost); break;
    case MAN_FORK_LEFT: draw_shape(ctx, &MAN_SHAPES[MAN_FORK_RIGHT], true, fg, ghost); break;
    case MAN_ROUNDABOUT_LEFT:
    case MAN_ROUNDABOUT_RIGHT: {
      bool left = code == MAN_ROUNDABOUT_LEFT;
      graphics_context_set_stroke_color(ctx, ghost);
      graphics_context_set_stroke_width(ctx, s_sz / 10 > 1 ? s_sz / 10 : 2);
      graphics_draw_circle(ctx, P(20, 17), S(9));
      ManShape sh = {3, {20, 38, 20, 26, 31, 9}, {0}};
      draw_shape(ctx, &sh, left, fg, ghost);
      break;
    }
    case MAN_DEPART: draw_depart(ctx, fg); break;
    case MAN_ARRIVE: draw_flag(ctx, fg); break;
    default:
      draw_shape(ctx, &MAN_SHAPES[MAN_STRAIGHT], false, fg, ghost);
      break;
  }
}

// You: an arrow turned to your heading (PebbleMaps' draw_puck).
static void draw_puck(GContext *ctx, GPoint c, int r, int heading_deg) {
  graphics_context_set_antialiased(ctx, true);
  int ox[4] = { 0, r + 3, 0, -r - 3 }, oy[4] = { -r - 4, r + 3, r / 2 + 2, r + 3 };
  int ix[4] = { 0, r, 0, -r }, iy[4] = { -r, r, r / 2, r };
  int32_t a = DEG_TO_TRIGANGLE(heading_deg);
  int32_t sn = sin_lookup(a), cs = cos_lookup(a);
  GPoint outer[4], inner[4];
  for (int i = 0; i < 4; i++) {
    outer[i] = GPoint(c.x + (ox[i] * cs - oy[i] * sn) / TRIG_MAX_RATIO, c.y + (ox[i] * sn + oy[i] * cs) / TRIG_MAX_RATIO);
    inner[i] = GPoint(c.x + (ix[i] * cs - iy[i] * sn) / TRIG_MAX_RATIO, c.y + (ix[i] * sn + iy[i] * cs) / TRIG_MAX_RATIO);
  }
  GPath po = { .num_points = 4, .points = outer };
  GPath pi = { .num_points = 4, .points = inner };
  graphics_context_set_fill_color(ctx, GColorWhite);
  gpath_draw_filled(ctx, &po);
  graphics_context_set_stroke_color(ctx, GColorBlack);
  graphics_context_set_stroke_width(ctx, 1);
  gpath_draw_outline(ctx, &po);
  graphics_context_set_fill_color(ctx, GColorBlueMoon);
  gpath_draw_filled(ctx, &pi);
}

// ---- Messages ------------------------------------------------------------------------------
static void copy(char *dst, int n, DictionaryIterator *it, uint32_t key) {
  Tuple *t = dict_find(it, key);
  if (!t) { dst[0] = 0; return; }
  strncpy(dst, t->value->cstring, n - 1);
  dst[n - 1] = 0;
}
static int32_t num(DictionaryIterator *it, uint32_t key, int32_t def) {
  Tuple *t = dict_find(it, key);
  return t ? t->value->int32 : def;
}

static void buzz(const uint32_t *segs, int n) {
  if (quiet_time_is_active()) return;
  VibePattern p = { .durations = segs, .num_segments = n };
  vibes_enqueue_custom_pattern(p);
  light_enable_interaction();
}

void nav_message(DictionaryIterator *it) {
  bool was_arrived = g.nav.have && (g.nav.flags & NAV_ARRIVED);
  g.nav.have = true;
  copy(g.nav.text, sizeof g.nav.text, it, MESSAGE_KEY_navText);
  copy(g.nav.dist, sizeof g.nav.dist, it, MESSAGE_KEY_navDist);
  copy(g.nav.remain, sizeof g.nav.remain, it, MESSAGE_KEY_navRemain);
  copy(g.nav.speed, sizeof g.nav.speed, it, MESSAGE_KEY_navSpeed);
  g.nav.eta = num(it, MESSAGE_KEY_navEta, 0);
  g.nav.man = num(it, MESSAGE_KEY_navMan, MAN_NONE);
  g.nav.then = num(it, MESSAGE_KEY_navThen, MAN_NONE);
  g.nav.flags = num(it, MESSAGE_KEY_navFlags, 0);
  g.nav.x = num(it, MESSAGE_KEY_navX, -1);
  g.nav.y = num(it, MESSAGE_KEY_navY, -1);
  g.nav.head = num(it, MESSAGE_KEY_navHead, 0);
  g.nav.img = num(it, MESSAGE_KEY_navImg, 0);
  static const uint32_t soon[] = { 120, 120, 120 }, now[] = { 400, 150, 400 }, there[] = { 600, 200, 200, 200, 600 };
  // Never the same alert for the same turn twice within a minute, whatever the phone sends.
  static char s_last[24];
  static int s_last_kind;
  static time_t s_last_at;
  int kind = (g.nav.flags & NAV_ALERT_NOW) ? 2 : (g.nav.flags & NAV_ALERT_SOON) ? 1 : 0;
  bool repeat = kind && kind == s_last_kind && !strncmp(s_last, g.nav.text, sizeof s_last - 1) && time(NULL) - s_last_at < 60;
  if (kind && !repeat) { s_last_kind = kind; strncpy(s_last, g.nav.text, sizeof s_last - 1); s_last_at = time(NULL); }
  if ((g.nav.flags & NAV_ARRIVED) && !was_arrived) buzz(there, ARRAY_LENGTH(there));
  else if (kind == 2 && !repeat) buzz(now, ARRAY_LENGTH(now));
  else if (kind == 1 && !repeat) buzz(soon, ARRAY_LENGTH(soon));
  ui_dirty();
}

bool nav_showing(void) {
  for (int i = 0; i < MAX_SLOTS; i++) {
    Card *c = &g.cards[i];
    if (c->used && c->kind == KIND_NAV && c->phase != PH_EXIT && !(g.animating && c->phase != PH_STATIC)) return true;
  }
  return false;
}

// ---- Drawing ------------------------------------------------------------------------------------
static void say(GContext *ctx, const char *s, const char *font, GRect r, GTextAlignment al, GColor c) {
  graphics_context_set_text_color(ctx, c);
  graphics_draw_text(ctx, s, fonts_get_system_font(font), r, GTextOverflowModeTrailingEllipsis, al, NULL);
}

static void clock_text(time_t t, char *buf, int n) {
  bool h24 = g.cfg.hours24 == 2 || (g.cfg.hours24 == 0 && clock_is_24h_style());
  strftime(buf, n, h24 ? "%H:%M" : "%I:%M", localtime(&t));
  if (!h24 && buf[0] == '0') memmove(buf, buf + 1, strlen(buf));
}

// Where you sit on the screen: low, and centred on the map left of the rail, so most of it is
// ahead of you. The phone draws its map picture for this spot (drive.js layout()).
static GPoint puck_at(void) {
  GSize s = geo.screen.size;
  return geo.round ? GPoint(113, 186) : GPoint(geo.rail_x / 2, s.h - 60);
}

static bool routed(void) { return g.nav.have && !(g.nav.flags & NAV_FREE); }

static int banner_h(void) {
  GSize s = geo.screen.size;
  if (!routed()) return geo.round ? 58 : 30;
  const char *text = (g.nav.flags & NAV_REROUTING) ? "Finding a new route…" : g.nav.text;
  if (geo.round) {
    GSize ts = graphics_text_layout_get_content_size(text, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                                                     GRect(0, 0, s.w - 50, 100), GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter);
    int h = 40 + ts.h + 8;
    return h < 70 ? 70 : h > s.h * 45 / 100 ? s.h * 45 / 100 : h;
  }
  int col = 54;
  GSize ts = graphics_text_layout_get_content_size(text, fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD),
                                                   GRect(0, 0, s.w - col - 3, 200), GTextOverflowModeWordWrap, GTextAlignmentLeft);
  int h = ts.h + 6, left = 38 + 18 + 8;
  if (h < left) h = left;
  return h > s.h * 42 / 100 ? s.h * 42 / 100 : h;
}

static int bottom_h(void) { return geo.round ? 52 : 40; }

static void draw_map(GContext *ctx, GColor bg) {
  GRect scr = geo.screen;
  graphics_context_set_fill_color(ctx, bg);
  graphics_fill_rect(ctx, scr, 0, GCornerNone);
  GPoint pk = puck_at();
  if (g.img && g.nav.img && g.img_id == g.nav.img && g.nav.x >= 0) {
    // The picture stays put, covering the screen from its top-left corner, and you move on it
    // until the phone sends the next one (moving the picture instead left gaps at the sides).
    GSize is = gbitmap_get_bounds(g.img).size;
    graphics_context_set_compositing_mode(ctx, GCompOpAssign);
    graphics_draw_bitmap_in_rect(ctx, g.img, GRect(0, 0, is.w, is.h));
    pk = GPoint(g.nav.x, g.nav.y);
  } else if (g.map_len) {
    // OpenStreetMap roads, turned heading-up around you (no Maps key)
    graphics_context_set_antialiased(ctx, true);
    ui_map_lines(ctx, scr, pk.x, pk.y, geo.round ? 320 : 260);
  }
  if (g.nav.have) draw_puck(ctx, pk, 8, g.nav.head);
}

static void draw_banner(GContext *ctx, const Card *c, int bh) {
  GSize s = geo.screen.size;
  if (!routed()) {   // no destination: the road you're on
    graphics_context_set_fill_color(ctx, color8(c->color));
    graphics_fill_rect(ctx, GRect(0, 0, s.w, bh), 0, GCornerNone);
    const char *t = g.nav.have && g.nav.text[0] ? g.nav.text : "Driving";
    GRect r = geo.round ? GRect(40, 24, s.w - 80, 26) : GRect(6, 2, s.w - 12, 26);
    say(ctx, t, FONT_KEY_GOTHIC_18_BOLD, r, GTextAlignmentCenter, contrast(color8(c->color)));
    return;
  }
  bool grey = g.nav.flags & (NAV_NO_GPS | NAV_REROUTING);
  graphics_context_set_fill_color(ctx, grey ? GColorDarkGray : C_NAVGREEN);
  graphics_fill_rect(ctx, GRect(0, 0, s.w, bh), 0, GCornerNone);
  GColor ghost = GColorMintGreen;
  const char *text = (g.nav.flags & NAV_REROUTING) ? "Finding a new route…" : g.nav.text;
  if (geo.round) {
    if (!(g.nav.flags & NAV_NO_GPS)) maneuver_draw(ctx, g.nav.man, GPoint(s.w / 2 - 24, 24), 28, GColorWhite, ghost);
    say(ctx, g.nav.dist, FONT_KEY_GOTHIC_28_BOLD, GRect(s.w / 2 - 6, 4, 84, 32), GTextAlignmentLeft, GColorWhite);
    say(ctx, text, FONT_KEY_GOTHIC_18_BOLD, GRect(25, 38, s.w - 50, bh - 40), GTextAlignmentCenter, GColorWhite);
  } else {
    int isz = 38, col = isz + 16;
    if (!(g.nav.flags & NAV_NO_GPS)) maneuver_draw(ctx, g.nav.man, GPoint(col / 2, 4 + isz / 2), isz, GColorWhite, ghost);
    say(ctx, g.nav.dist, FONT_KEY_GOTHIC_18_BOLD, GRect(0, isz + 2, col, 22), GTextAlignmentCenter, GColorWhite);
    GRect tr = GRect(col, -3, s.w - col - 3, bh + 3);
    GFont big = fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD);
    int two = graphics_text_layout_get_content_size("A\nA", big, tr, GTextOverflowModeWordWrap, GTextAlignmentLeft).h;
    int h = graphics_text_layout_get_content_size(text, big, tr, GTextOverflowModeWordWrap, GTextAlignmentLeft).h;
    say(ctx, text, h <= two ? FONT_KEY_GOTHIC_24_BOLD : FONT_KEY_GOTHIC_18_BOLD, tr, GTextAlignmentLeft, GColorWhite);
  }
  if (g.nav.then != MAN_NONE) {   // the turn right after this one
    int th = 18;
    GRect r = GRect(geo.round ? s.w / 2 - 34 : 0, bh, 68, th);
    graphics_context_set_fill_color(ctx, C_NAVGREEN_DK);
    graphics_fill_rect(ctx, r, 4, GCornersBottom);
    say(ctx, "Then", FONT_KEY_GOTHIC_14_BOLD, GRect(r.origin.x + 6, bh - 1, 34, 16), GTextAlignmentLeft, GColorWhite);
    maneuver_draw(ctx, g.nav.then, GPoint(r.origin.x + 52, bh + th / 2), 15, GColorWhite, GColorWhite);
  }
}

static void draw_bottom(GContext *ctx) {
  GSize s = geo.screen.size;
  int h = bottom_h(), y = s.h - h;
  GColor bg = ui_bg(), fg = ui_fg();
  bool dk = gcolor_equal(fg, GColorWhite);
  GColor green = dk ? GColorGreen : GColorIslamicGreen;
  graphics_context_set_fill_color(ctx, bg);
  graphics_fill_rect(ctx, GRect(0, y, s.w, h), 0, GCornerNone);
  graphics_context_set_stroke_color(ctx, fg);
  graphics_context_set_stroke_width(ctx, 1);
  graphics_draw_line(ctx, GPoint(0, y), GPoint(s.w, y));
  // The time is in the rail; here, the trip.
  char eta[8], line2[40];
  int inset = geo.round ? 34 : 4;
  line2[0] = 0;
  if (routed() && g.nav.remain[0]) {
    say(ctx, g.nav.remain, FONT_KEY_GOTHIC_18_BOLD, GRect(inset - 10, y, s.w - 2 * inset + 20, 22), GTextAlignmentCenter, green);
    if (g.nav.eta) { clock_text((time_t)g.nav.eta, eta, sizeof eta); snprintf(line2, sizeof line2, "arrive %s", eta); }
  } else {
    say(ctx, g.nav.speed[0] ? g.nav.speed : "", FONT_KEY_GOTHIC_18_BOLD, GRect(inset - 10, y, s.w - 2 * inset + 20, 22), GTextAlignmentCenter, fg);
  }
  say(ctx, line2, FONT_KEY_GOTHIC_14, GRect(inset, y + 19, s.w - 2 * inset, 18), GTextAlignmentCenter, fg);
}

// Your speed on a small pill over the map, when the bottom bar is busy with the trip.
static void draw_speed(GContext *ctx, int top) {
  if (!routed() || !g.nav.speed[0]) return;
  GFont f = fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD);
  GSize sz = graphics_text_layout_get_content_size(g.nav.speed, f, GRect(0, 0, 80, 18), GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft);
  int w = sz.w + 10, x = geo.round ? 24 : 4, y = geo.screen.size.h - bottom_h() - (geo.round ? 26 : 24);
  graphics_context_set_fill_color(ctx, GColorBlack);
  graphics_fill_rect(ctx, GRect(x, y, w, 18), 8, GCornersAll);
  say(ctx, g.nav.speed, FONT_KEY_GOTHIC_14_BOLD, GRect(x + 5, y, sz.w + 2, 18), GTextAlignmentLeft, GColorWhite);
}

static void draw_arrived(GContext *ctx, const Card *c) {
  GSize s = geo.screen.size;
  graphics_context_set_fill_color(ctx, C_NAVGREEN);
  graphics_fill_rect(ctx, geo.screen, 0, GCornerNone);
  maneuver_draw(ctx, MAN_ARRIVE, GPoint(s.w / 2, s.h / 2 - 40), 44, GColorWhite, GColorWhite);
  say(ctx, "You've arrived", FONT_KEY_GOTHIC_28_BOLD, GRect(4, s.h / 2 - 8, s.w - 8, 34), GTextAlignmentCenter, GColorWhite);
  const char *where = g.nav.text[0] ? g.nav.text : c->title;
  say(ctx, where, FONT_KEY_GOTHIC_18, GRect(geo.round ? 30 : 6, s.h / 2 + 26, s.w - (geo.round ? 60 : 12), 44), GTextAlignmentCenter, GColorWhite);
  char now[8];
  clock_text(time(NULL), now, sizeof now);
  say(ctx, now, FONT_KEY_GOTHIC_24_BOLD, GRect(0, s.h - (geo.round ? 48 : 34), s.w, 30), GTextAlignmentCenter, GColorWhite);
}

void nav_draw(GContext *ctx, GRect rc, const Card *c) {
  if (g.nav.have && (g.nav.flags & NAV_ARRIVED)) { draw_arrived(ctx, c); return; }
  bool dk = gcolor_equal(ui_fg(), GColorWhite);
  draw_map(ctx, dk ? GColorOxfordBlue : GColorLightGray);
  int bh = banner_h();
  widgets_drive(ctx, bh, geo.screen.size.h - bottom_h());
  draw_banner(ctx, c, bh);
  draw_speed(ctx, bh);
  draw_bottom(ctx);
}
