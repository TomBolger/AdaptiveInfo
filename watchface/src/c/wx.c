#include "common.h"

// Weather conditions as the author's PebbleOS-NS Weather app draws its hours: PebbleOS's 25px
// weather icons on a disc of the condition's colour, and on a clear or partly cloudy night the
// moon in its phase (peeking out behind the cloud when partly cloudy) on a night sky.
//
// The moon is PebbleOS-NS's weather_moon.c (Apache-2.0, from the Halcylune watchface), redone in
// integer maths; the phone works out the phase (weather.js).

static const uint32_t s_res[WX_COUNT] = {
  RESOURCE_ID_PDC_SUNNY_DAY, RESOURCE_ID_PDC_PARTLY_CLOUDY, RESOURCE_ID_PDC_CLOUDY_DAY,
  RESOURCE_ID_PDC_LIGHT_RAIN, RESOURCE_ID_PDC_HEAVY_RAIN, RESOURCE_ID_PDC_LIGHT_SNOW,
  RESOURCE_ID_PDC_HEAVY_SNOW, RESOURCE_ID_PDC_RAINING_AND_SNOWING, RESOURCE_ID_PDC_GENERIC_WEATHER,
};
static GDrawCommandImage *s_img[WX_COUNT];

// The Weather app's condition colours (weather_types.c).
static GColor disc_color(int wx) {
  switch (wx) {
    case WX_SUN: return GColorOrange;
    case WX_PARTLY: return GColorChromeYellow;
    case WX_LIGHT_RAIN: return GColorPictonBlue;
    case WX_HEAVY_RAIN: return GColorBlueMoon;
    case WX_LIGHT_SNOW: return GColorElectricBlue;
    case WX_HEAVY_SNOW: return GColorTiffanyBlue;
    case WX_RAIN_SNOW: return GColorMidnightGreen;
    default: return GColorLightGray;
  }
}
#define NIGHT_SKY GColorOxfordBlue

static GDrawCommandImage *image(int wx) {
  if (wx < 0 || wx >= WX_COUNT) wx = WX_GENERIC;
  if (!s_img[wx]) s_img[wx] = gdraw_command_image_create_with_resource(s_res[wx]);
  return s_img[wx];
}

// The same icons drawn small (a one-row forecast: an hour in about 33px): a copy of each, its
// points scaled, made once.
static GDrawCommandImage *s_small[WX_COUNT];
static int s_small_n = WX_SMALL;   // the size the copies are made at: the strip's discs vary with its room
static int scaled(int v) { return (v * s_small_n + (v >= 0 ? ICON_SIZE / 2 : -ICON_SIZE / 2)) / ICON_SIZE; }
static void small_size(int n) {
  if (n == s_small_n) return;
  for (int i = 0; i < WX_COUNT; i++) if (s_small[i]) { gdraw_command_image_destroy(s_small[i]); s_small[i] = NULL; }
  s_small_n = n;
}
static bool scale_cmd(GDrawCommand *cmd, uint32_t index, void *context) {
  uint16_t n = gdraw_command_get_num_points(cmd);
  for (uint16_t i = 0; i < n; i++) {
    GPoint p = gdraw_command_get_point(cmd, i);
    gdraw_command_set_point(cmd, i, GPoint(scaled(p.x), scaled(p.y)));
  }
  uint8_t sw = gdraw_command_get_stroke_width(cmd);
  if (sw > 1) { int w = scaled(sw); gdraw_command_set_stroke_width(cmd, w < 1 ? 1 : w); }
  if (gdraw_command_get_type(cmd) == GDrawCommandTypeCircle) gdraw_command_set_radius(cmd, scaled(gdraw_command_get_radius(cmd)));
  return true;
}
static GDrawCommandImage *small(int wx) {
  if (wx < 0 || wx >= WX_COUNT) wx = WX_GENERIC;
  if (!s_small[wx]) {
    GDrawCommandImage *src = image(wx);
    if (!src || !(s_small[wx] = gdraw_command_image_clone(src))) return NULL;
    gdraw_command_list_iterate(gdraw_command_image_get_command_list(s_small[wx]), scale_cmd, NULL);
    gdraw_command_image_set_bounds_size(s_small[wx], GSize(s_small_n, s_small_n));
  }
  return s_small[wx];
}

void wx_deinit(void) {
  for (int i = 0; i < WX_COUNT; i++) {
    if (s_img[i]) gdraw_command_image_destroy(s_img[i]);
    if (s_small[i]) gdraw_command_image_destroy(s_small[i]);
    s_img[i] = s_small[i] = NULL;
  }
}

// ---- The moon -------------------------------------------------------------------------------
#define MOON_OUTLINE 2
#define MOON_LIMB_DOTS 12
#define MOON_MAX_R 12
#define GRID_HALF (MOON_MAX_R + MOON_OUTLINE)
#define GRID (GRID_HALF * 2 + 1)
enum { MP_NONE, MP_LIMB, MP_OUTLINE, MP_LIT, MP_MARE };

// A few of the large near-side maria, north up: x, y, r in hundredths of the moon's radius.
static const int8_t MARIA[][3] = {
  { -30, -34, 26 },   // Imbrium
  { 28, -22, 22 },    // Serenitatis / Tranquillitatis
  { -56, 20, 22 },    // Procellarum
  { 64, -36, 12 },    // Crisium
  { -6, 50, 14 },     // Nubium
};

// The moon at c, `radius` px (at most 12), `elong` degrees from the sun (0 new, 180 full).
void moon_draw(GContext *ctx, GPoint c, int radius, int elong, GColor outline) {
  if (radius > MOON_MAX_R) radius = MOON_MAX_R;
  int half = radius + MOON_OUTLINE;
  uint8_t grid[GRID][GRID];
  memset(grid, MP_NONE, sizeof grid);
  // The terminator is a half ellipse: on a row of half width w it sits at x = w cos(elong).
  // Waxing moons are lit on its right, waning ones on its left.
  bool waxing = elong < 180;
  int32_t term = cos_lookup(elong * TRIG_MAX_ANGLE / 360);   // x TRIG_MAX_RATIO
  int disk_r2 = radius * radius - radius;
  for (int y = -radius; y <= radius; y++) {
    int32_t w16 = isqrt((disk_r2 - y * y) * 256);           // half width, 1/16 px
    for (int x = -radius; x <= radius; x++) {
      if (x * x + y * y > disk_r2) continue;
      int32_t lhs = (int32_t)x * 16 * TRIG_MAX_RATIO, rhs = w16 * term;
      if (waxing ? lhs <= rhs : lhs >= -rhs) continue;
      uint8_t px = MP_LIT;
      for (unsigned i = 0; i < ARRAY_LENGTH(MARIA); i++) {
        int dx = x * 100 - MARIA[i][0] * radius, dy = y * 100 - MARIA[i][1] * radius, mr = MARIA[i][2] * radius;
        if (dx * dx + dy * dy <= mr * mr) { px = MP_MARE; break; }
      }
      grid[y + GRID_HALF][x + GRID_HALF] = px;
    }
  }
  // Outline: any unlit pixel within MOON_OUTLINE of a lit one.
  for (int y = -half; y <= half; y++) {
    for (int x = -half; x <= half; x++) {
      uint8_t *px = &grid[y + GRID_HALF][x + GRID_HALF];
      if (*px != MP_NONE) continue;
      for (int dy = -MOON_OUTLINE; dy <= MOON_OUTLINE && !*px; dy++) {
        for (int dx = -MOON_OUTLINE; dx <= MOON_OUTLINE; dx++) {
          int nx = x + dx, ny = y + dy;
          if (dx * dx + dy * dy > MOON_OUTLINE * MOON_OUTLINE || nx < -radius || nx > radius || ny < -radius || ny > radius) continue;
          uint8_t n = grid[ny + GRID_HALF][nx + GRID_HALF];
          if (n == MP_LIT || n == MP_MARE) { *px = MP_OUTLINE; break; }
        }
      }
    }
  }
  // A dotted circle around the disk, left showing on the dark side only.
  for (int i = 0; i < MOON_LIMB_DOTS; i++) {
    int32_t a = i * TRIG_MAX_ANGLE / MOON_LIMB_DOTS;
    int32_t sn = sin_lookup(a), cs = -cos_lookup(a);   // limb radius r - 1/2, rounded half away
    int x = ((2 * radius - 1) * sn + (sn >= 0 ? TRIG_MAX_RATIO : -TRIG_MAX_RATIO)) / (2 * TRIG_MAX_RATIO);
    int y = ((2 * radius - 1) * cs + (cs >= 0 ? TRIG_MAX_RATIO : -TRIG_MAX_RATIO)) / (2 * TRIG_MAX_RATIO);
    uint8_t *px = &grid[y + GRID_HALF][x + GRID_HALF];
    if (*px == MP_NONE) *px = MP_LIMB;
  }
  const GColor colors[] = { GColorClear, GColorLightGray, outline, GColorWhite, GColorLightGray };
  for (int y = -half; y <= half; y++) {
    const uint8_t *row = grid[y + GRID_HALF];
    int x = -half;
    while (x <= half) {
      uint8_t px = row[x + GRID_HALF];
      int start = x;
      while (x <= half && row[x + GRID_HALF] == px) x++;
      if (px == MP_NONE) continue;
      graphics_context_set_fill_color(ctx, colors[px]);
      graphics_fill_rect(ctx, GRect(c.x + start, c.y + y, x - start, 1), 0, GCornerNone);
    }
  }
}

// A condition on its disc of radius r at c. moon: the moon's elongation at that hour if it is
// night, else -1.
void wx_draw(GContext *ctx, int wx, int moon, GPoint c, int r) {
  bool night = moon >= 0 && (wx == WX_SUN || wx == WX_PARTLY);
  graphics_context_set_fill_color(ctx, night ? NIGHT_SKY : disc_color(wx));
  graphics_fill_circle(ctx, c, r);
  if (night && wx == WX_SUN) { moon_draw(ctx, c, ICON_SIZE / 2 - 1, moon, NIGHT_SKY); return; }
  if (night) {   // a smaller moon behind the cloud of the cloudy icon
    moon_draw(ctx, GPoint(c.x - ICON_SIZE / 6, c.y - ICON_SIZE / 6), ICON_SIZE / 3, moon, NIGHT_SKY);
    GDrawCommandImage *cloud = image(WX_CLOUDY);
    if (cloud) gdraw_command_image_draw(ctx, cloud, GPoint(c.x - ICON_SIZE / 2 + 2, c.y - ICON_SIZE / 2 + 2));
    return;
  }
  GDrawCommandImage *img = image(wx);
  if (img) gdraw_command_image_draw(ctx, img, GPoint(c.x - ICON_SIZE / 2, c.y - ICON_SIZE / 2));
}

// The same, small: on a disc of radius r, the icon as big as the disc holds (WX_SMALL at most).
void wx_draw_small(GContext *ctx, int wx, int moon, GPoint c, int r) {
  int n = 2 * r - 3;
  if (n > WX_SMALL) n = WX_SMALL;
  if (n < 9) n = 9;
  small_size(n);
  bool night = moon >= 0 && (wx == WX_SUN || wx == WX_PARTLY);
  graphics_context_set_fill_color(ctx, night ? NIGHT_SKY : disc_color(wx));
  graphics_fill_circle(ctx, c, r);
  if (night && wx == WX_SUN) { moon_draw(ctx, c, n / 2 - 1, moon, NIGHT_SKY); return; }
  if (night) {
    moon_draw(ctx, GPoint(c.x - n / 6, c.y - n / 6), n / 3, moon, NIGHT_SKY);
    GDrawCommandImage *cloud = small(WX_CLOUDY);
    if (cloud) gdraw_command_image_draw(ctx, cloud, GPoint(c.x - n / 2 + 1, c.y - n / 2 + 1));
    return;
  }
  GDrawCommandImage *img = small(wx);
  if (img) gdraw_command_image_draw(ctx, img, GPoint(c.x - n / 2, c.y - n / 2));
}
