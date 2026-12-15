#include "common.h"

// Geometry of the face.
//
// Round: the rail is a circle of radius RAIL_R hanging off the right side of the display, as in
// PebbleOS-NS's round timeline list. Only a mandorla of it shows, where it overlaps the glass.
// Pin icons orbit the circle's centre. Cards are shaped like the Weather app's round cards: the
// side by the bezel is an arc concentric with the glass, the side by the rail an arc concentric
// with the rail, and the top and bottom are straight.
//
// Rect: the rail is a straight bar down the right edge; cards are the Weather app's rounded
// rectangles.

Geom geo;

#define RAIL_R      130  // the rail circle's radius
#define RAIL_DEPTH  60   // how far the mandorla reaches in from the right edge, on the midline
#define ICON_INSET  17   // icon centres sit this far inside the rail's edge, as the timeline's do
#define CARD_X      4    // cards' outer edge from the bezel, as the Weather app's
#define CARD_GAP    4    // between cards, and between a card and the rail
#define STROKE      2

int isqrt(int v) {
  if (v <= 0) return 0;
  int x = v, y = (x + 1) / 2;
  while (y < x) { x = y; y = (x + v / x) / 2; }
  return x;
}

void geom_init(GRect b) {
  geo.screen = b;
#if defined(PBL_ROUND)
  geo.round = true;
#else
  geo.round = false;
#endif
  geo.center = GPoint(b.size.w / 2, b.size.h / 2);
  geo.radius = b.size.w / 2;
  if (geo.round) {
    geo.rail_r = RAIL_R;
    geo.rail_c = GPoint(b.size.w - RAIL_DEPTH + RAIL_R, b.size.h / 2);
    geo.orbit_r = RAIL_R - ICON_INSET;
    geo.rail_x = b.size.w - RAIL_DEPTH;   // the rail's leftmost point
    geo.header = GRect(40, 10, 180, 40);
    int top = 54, bottom = b.size.h - 22;
    geo.cell_h = (bottom - top) / 4;
    geo.grid = GRect(CARD_X, top, geo.rail_x - CARD_GAP - CARD_X, geo.cell_h * 4);
  } else {
    geo.rail_r = 0;
    geo.rail_x = b.size.w - 36;
    geo.rail_c = GPoint(geo.rail_x + 18, b.size.h / 2);
    geo.orbit_r = 0;
    geo.header = GRect(4, 0, geo.rail_x - 8, 44);
    int top = 46;
    geo.cell_h = (b.size.h - 3 - top) / 4;
    geo.grid = GRect(CARD_X, top, geo.rail_x - CARD_GAP - CARD_X, geo.cell_h * 4);
  }
  geo.cell_w = geo.grid.size.w / 2;
  geo.stage = GRect(0, 0, geo.rail_x, b.size.h);
}

static void size_units(uint8_t size, int *cols, int *rows) {
  switch (size) {
    case SZ_T: *cols = 1; *rows = 1; break;
    case SZ_Q: *cols = 1; *rows = 2; break;
    case SZ_S: *cols = 2; *rows = 1; break;
    case SZ_M: *cols = 2; *rows = 2; break;
    case SZ_L: *cols = 2; *rows = 3; break;
    case SZ_V3: *cols = 1; *rows = 3; break;
    case SZ_V4: *cols = 1; *rows = 4; break;
    default: *cols = 2; *rows = 4; break;
  }
}

// A card's box. On round, a side on the outside of the grid reaches past the screen, so that the
// bezel arc and the rail arc shape it instead.
GRect geom_card_rect(uint8_t size, uint8_t col, uint8_t row) {
  if (size == SZ_FULL)   // round: the bezel and the rail shape it; rect: the cards' margins, top to bottom
    return geo.round ? geo.screen : GRect(CARD_X, CARD_X, geo.rail_x - CARD_GAP - CARD_X, geo.screen.size.h - 2 * CARD_X);
  int cols, rows;
  size_units(size, &cols, &rows);
  if (col + cols > 2) col = 2 - cols;
  if (row + rows > 4) row = 4 - rows;
  const int half = CARD_GAP / 2;
  int x0 = geo.grid.origin.x + col * geo.cell_w + (col ? half : 0);
  int x1 = geo.grid.origin.x + (col + cols) * geo.cell_w - (col + cols < 2 ? half : 0);
  int y0 = geo.grid.origin.y + row * geo.cell_h;
  int y1 = y0 + rows * geo.cell_h - CARD_GAP;
  if (geo.round) {
    if (col == 0) x0 = 0;
    if (col + cols == 2) x1 = geo.screen.size.w;
  }
  return GRect(x0, y0, x1 - x0, y1 - y0);
}

// Half-chord of a circle of radius r at dy from its centre, or -1 past it.
static int chord(int r, int dy) {
  int q = r * r - dy * dy;
  return q < 0 ? -1 : isqrt(q);
}

// The rail's left edge at row y, grown by `grow`: where a card must stop to clear it.
int16_t geom_rail_left(int y, int grow) {
  if (!geo.round) return geo.rail_x - grow;
  int h = chord(geo.rail_r + grow, y - geo.rail_c.y);
  return h < 0 ? geo.screen.size.w + 100 : geo.rail_c.x - h;
}

// Span of a card's shape at row y, `k` pixels in from its outline (0 the outline's outer edge,
// STROKE its inner edge). False when the row is outside the shape.
bool geom_span(GRect rc, int y, int k, int16_t *l, int16_t *r) {
  if (y < rc.origin.y || y >= rc.origin.y + rc.size.h) return false;
  int left = rc.origin.x + k, right = rc.origin.x + rc.size.w - 1 - k;
  if (geo.round) {
    int h = chord(geo.radius - CARD_X - k, y - geo.center.y);
    if (h < 0) return false;
    if (geo.center.x - h > left) left = geo.center.x - h;
    if (geo.center.x + h < right) right = geo.center.x + h;
    int rail = geom_rail_left(y, CARD_GAP + k) - 1;
    if (rail < right) right = rail;
  }
  if (right < left) return false;
  *l = left;
  *r = right;
  return true;
}

// Content box for rows y..y+h-1 of a card: inside the outline by `pad`, at the narrowest of
// those rows. On round the bezel narrows away from the middle and the rail bulges towards it, so
// the ends and the row nearest the middle bound it.
GRect geom_content(GRect rc, int y, int h, int pad) {
  int16_t L = -1000, R = 1000;
  int rows[3] = { y, y + h - 1, geo.center.y };
  if (rows[2] < y) rows[2] = y;
  if (rows[2] > y + h - 1) rows[2] = y + h - 1;
  for (int i = 0; i < 3; i++) {
    int yy = rows[i];
    if (yy < rc.origin.y) yy = rc.origin.y;
    if (yy >= rc.origin.y + rc.size.h) yy = rc.origin.y + rc.size.h - 1;
    int16_t l, r;
    if (!geom_span(rc, yy, STROKE + pad, &l, &r)) continue;
    if (l > L) L = l;
    if (r < R) R = r;
  }
  if (L == -1000) return GRect(rc.origin.x, y, 0, h);
  if (R < L) R = L;
  return GRect(L, y, R - L + 1, h);
}

// Pin icons beside their cards. Round: each on the rail's orbit, on the line from the rail
// circle's centre to the middle of its card's right edge (at[i], top to bottom), so it points at
// its card; its ink (ink[i]: how far it reaches from its centre) clear of its neighbours' and
// just inside the glass, so a crowd of small cards at the bottom spreads to the end of the orbit.
// Rect: level with the middle of its card, in the bar. Writes n points to out.
#define ICON_GAP 27
#define INK_GAP 3       // between two icons' ink

// The point at angle a on the rail's orbit.
static GPoint rail_track(int32_t a) {
  return GPoint(geo.rail_c.x - geo.orbit_r * cos_lookup(a) / TRIG_MAX_RATIO,
                geo.rail_c.y + geo.orbit_r * sin_lookup(a) / TRIG_MAX_RATIO);
}

void geom_rail_beside(const GPoint *at, const int *ink, int n, GPoint *out) {
  if (n > MAX_SLOTS) n = MAX_SLOTS;
  if (!geo.round) {
    int y[MAX_SLOTS], lo = 16, hi = geo.screen.size.h - 16;
    for (int i = 0; i < n; i++) y[i] = at[i].y < lo ? lo : at[i].y > hi ? hi : at[i].y;
    for (int i = 1; i < n; i++) if (y[i] < y[i - 1] + ICON_GAP) y[i] = y[i - 1] + ICON_GAP;
    if (n && y[n - 1] > hi) y[n - 1] = hi;
    for (int i = n - 2; i >= 0; i--) if (y[i] > y[i + 1] - ICON_GAP) y[i] = y[i + 1] - ICON_GAP;
    for (int i = 0; i < n; i++) out[i] = GPoint(geo.rail_c.x, y[i]);
    return;
  }
  // Angles about the rail's centre, 0 straight left (towards the cards), positive downwards. Each
  // icon rides the orbit as far as its ink stays on the glass.
  const int32_t half = TRIG_MAX_ANGLE / 2, step = TRIG_MAX_ANGLE / 720;
  int32_t lim[MAX_SLOTS], ang[MAX_SLOTS];
  for (int i = 0; i < n; i++) {
    lim[i] = 0;
    int sr = geo.radius - ink[i] - 1;
    for (int32_t a = 0; a < TRIG_MAX_ANGLE / 4; a += step) {
      GPoint p = rail_track(a);
      int dx = p.x - geo.center.x, dy = p.y - geo.center.y;
      if (dx * dx + dy * dy > sr * sr) break;
      lim[i] = a;
    }
    int32_t a = atan2_lookup(at[i].y - geo.rail_c.y, at[i].x - geo.rail_c.x) - half;   // 0 = due left
    if (a > half) a -= TRIG_MAX_ANGLE;
    if (a < -half) a += TRIG_MAX_ANGLE;
    a = -a;   // atan2 runs anticlockwise from the left; we want downwards positive
    ang[i] = a < -lim[i] ? -lim[i] : a > lim[i] ? lim[i] : a;
  }
  // Each crowd of icons that would overlap is spread evenly about the middle of what they point
  // at, not pushed downwards one after another (two tall cards side by side point at the same
  // row: pushing down piled their icons up low). gap[i]: the angle between icons i and i+1 that
  // keeps their ink INK_GAP apart along the orbit.
  int32_t gap[MAX_SLOTS], off[MAX_SLOTS];
  for (int i = 0; i + 1 < n; i++) {
    int d = ink[i] + ink[i + 1] + INK_GAP;
    int32_t g = step;
    while (g < TRIG_MAX_ANGLE / 4 && 2 * geo.orbit_r * sin_lookup(g / 2) / TRIG_MAX_RATIO < d) g += step;
    gap[i] = g;
  }
  int first[MAX_SLOTS], last[MAX_SLOTS], nc = 0;
  int32_t pos[MAX_SLOTS];   // the angle of each crowd's first icon
  for (int i = 0; i < n; i++) {
    first[nc] = last[nc] = i; pos[nc] = ang[i]; nc++;
    for (;;) {
      int c = nc - 1;
      // Where this crowd sits: its icons' offsets from the first, the mean of where each wants to
      // be, then kept on the glass.
      int32_t sum = 0, lo = -TRIG_MAX_ANGLE, hi = TRIG_MAX_ANGLE;
      off[first[c]] = 0;
      for (int j = first[c]; j <= last[c]; j++) {
        if (j > first[c]) off[j] = off[j - 1] + gap[j - 1];
        sum += ang[j] - off[j];
        if (-lim[j] - off[j] > lo) lo = -lim[j] - off[j];
        if (lim[j] - off[j] < hi) hi = lim[j] - off[j];
      }
      int32_t p = sum / (last[c] - first[c] + 1);
      if (lo > hi) p = (lo + hi) / 2;   // more than fits: centred, the ends lean past the glass a little
      else p = p < lo ? lo : p > hi ? hi : p;
      pos[c] = p;
      if (c == 0) break;
      int32_t end = pos[c - 1] + off[last[c - 1]] + gap[last[c - 1]];
      if (end <= pos[c]) break;
      last[c - 1] = last[c]; nc--;   // overlaps the crowd above: one crowd now
    }
  }
  for (int c = 0; c < nc; c++) {
    int32_t a = pos[c];
    for (int j = first[c]; j <= last[c]; j++) { ang[j] = a; if (j < last[c]) a += gap[j]; }
  }
  for (int i = 0; i < n; i++) out[i] = rail_track(ang[i]);
}

// Where the index-th of `count` pin icons rests. Round: on the orbit about the rail circle's
// centre, spread about the midline (below the time when it sits in the rail). Rect: stacked in
// the bar.
GPoint geom_rail_point(int index, int count, bool full) {
  if (count < 1) count = 1;
  if (geo.round) {
    int deg;
    if (full) {
      static const int8_t slots[] = { 30, -30, 48, -48 };
      deg = slots[index < 4 ? index : 3];
    } else {
      int step = count > 1 ? 60 / (count - 1) : 0;
      if (step > 24) step = 24;
      deg = -step * (count - 1) / 2 + step * index;
    }
    int32_t a = DEG_TO_TRIGANGLE(deg);
    return GPoint(geo.rail_c.x - geo.orbit_r * cos_lookup(a) / TRIG_MAX_RATIO,
                  geo.rail_c.y + geo.orbit_r * sin_lookup(a) / TRIG_MAX_RATIO);
  }
  int cx = geo.rail_c.x;
  if (full) return GPoint(cx, 80 + index * 34);
  int cy = geo.screen.size.h / 2;
  return GPoint(cx, cy + (index * 2 - (count - 1)) * 17);
}
