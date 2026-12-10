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
  if (size == SZ_FULL) return geo.screen;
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

// Pin icons beside their cards: each level with the middle of its card (ys[i], top to bottom), at
// least ICON_GAP apart, and kept inside the visible rail (round: slid along the orbit so it never
// pokes past the glass). Writes n points to out.
#define ICON_GAP 27
void geom_rail_beside(const int16_t *ys, int n, GPoint *out) {
  int lo = geo.round ? 30 : 16, hi = geo.screen.size.h - (geo.round ? 30 : 16);
  int y[MAX_SLOTS];
  for (int i = 0; i < n && i < MAX_SLOTS; i++) y[i] = ys[i] < lo ? lo : ys[i] > hi ? hi : ys[i];
  for (int i = 1; i < n; i++) if (y[i] < y[i - 1] + ICON_GAP) y[i] = y[i - 1] + ICON_GAP;    // push down
  if (n && y[n - 1] > hi) y[n - 1] = hi;
  for (int i = n - 2; i >= 0; i--) if (y[i] > y[i + 1] - ICON_GAP) y[i] = y[i + 1] - ICON_GAP;  // then up
  for (int i = 0; i < n; i++) {
    if (!geo.round) { out[i] = GPoint(geo.rail_c.x, y[i]); continue; }
    // On the orbit at this height; nearer the midline until it's well inside the glass.
    int sr = geo.screen.size.w / 2 - 16;
    int dy = y[i] - geo.rail_c.y;
    for (;;) {
      int under = geo.orbit_r * geo.orbit_r - dy * dy;
      int dx = under > 0 ? (int)isqrt(under) : 0;
      GPoint p = GPoint(geo.rail_c.x - dx, geo.rail_c.y + dy);
      int ex = p.x - geo.center.x, ey = p.y - geo.center.y;
      if (ex * ex + ey * ey <= sr * sr || dy == 0) { out[i] = p; break; }
      dy += dy > 0 ? -1 : 1;
    }
  }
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
