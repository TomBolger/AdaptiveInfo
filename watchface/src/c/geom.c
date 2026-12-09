#include "common.h"

Geom geo;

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
    // Rail = the circle segment right of this chord (the "orbital wheel").
    geo.rail_x = b.size.w * 196 / 260;
    geo.header = GRect(b.size.w * 40 / 260, b.size.h * 12 / 260, geo.rail_x - b.size.w * 44 / 260, 40);
    int top = b.size.h * 54 / 260;
    int left = b.size.w * 12 / 260;
    geo.cell_h = (b.size.h * 236 / 260 - top) / 4;
    geo.cell_w = (geo.rail_x - 4 - left) / 2;
    geo.grid = GRect(left, top, geo.cell_w * 2, geo.cell_h * 4);
  } else {
    geo.rail_x = b.size.w - 36;
    geo.header = GRect(4, 0, geo.rail_x - 8, 44);
    int top = 46;
    geo.cell_h = (b.size.h - 2 - top) / 4;
    geo.cell_w = (geo.rail_x - 4 - 4) / 2;
    geo.grid = GRect(4, top, geo.cell_w * 2, geo.cell_h * 4);
  }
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

GRect geom_card_rect(uint8_t size, uint8_t col, uint8_t row) {
  if (size == SZ_FULL) return geo.stage;
  int cols, rows;
  size_units(size, &cols, &rows);
  if (col + cols > 2) col = 2 - cols;
  if (row + rows > 4) row = 4 - rows;
  const int gap = 4;
  return GRect(geo.grid.origin.x + col * geo.cell_w, geo.grid.origin.y + row * geo.cell_h,
               cols * geo.cell_w - gap, rows * geo.cell_h - gap);
}

static int half_chord(int y) {
  int dy = y - geo.center.y;
  int r = geo.radius;
  if (dy >= r || dy <= -r) return 0;
  return isqrt(r * r - dy * dy);
}

GRect geom_safe(GRect r) {
  if (!geo.round) return r;
  int top = r.origin.y, bottom = r.origin.y + r.size.h - 1;
  int h1 = half_chord(top), h2 = half_chord(bottom);
  int half = h1 < h2 ? h1 : h2;
  int left = geo.center.x - half + 4;
  int right = geo.center.x + half - 4;
  if (left < r.origin.x) left = r.origin.x;
  int rmax = r.origin.x + r.size.w;
  if (right > rmax) right = rmax;
  if (right > geo.rail_x - 4) right = geo.rail_x - 4;
  if (right - left < 24) right = left + 24;
  return GRect(left, r.origin.y, right - left, r.size.h);
}

GPoint geom_rail_point(int index, int count, bool full) {
  if (count < 1) count = 1;
  if (geo.round) {
    // Icons ride an orbit around the screen centre, inside the rail segment.
    int orbit = geo.radius * 100 / 130;
    int step = count > 1 ? 80 / (count - 1) : 0;
    if (step > 26) step = 26;
    int start = 90 - step * (count - 1) / 2;
    if (full) { step = 22; start = 128 - step * (count - 1); if (start < 50) start = 50; }
    int deg = start + step * index;
    int32_t a = DEG_TO_TRIGANGLE(deg);
    return GPoint(geo.center.x + orbit * sin_lookup(a) / TRIG_MAX_RATIO,
                  geo.center.y - orbit * cos_lookup(a) / TRIG_MAX_RATIO);
  }
  int cx = geo.rail_x + (geo.screen.size.w - geo.rail_x) / 2;
  if (full) return GPoint(cx, 80 + index * 34);
  int cy = geo.screen.size.h / 2;
  return GPoint(cx, cy + (index * 2 - (count - 1)) * 17);
}
