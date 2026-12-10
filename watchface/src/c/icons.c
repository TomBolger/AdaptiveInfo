#include "common.h"

// Pin icons: PebbleOS's own 25x25 timeline icons, and a few drawn to the same rules, as PDC
// resources (see icons/README.md). Loaded once, on first use.

static const uint32_t s_res[ICON_COUNT] = {
  0,
  RESOURCE_ID_PDC_CALENDAR,  // ICON_CALENDAR
  RESOURCE_ID_PDC_SUNNY_DAY,  // ICON_SUN
  RESOURCE_ID_PDC_CLOUDY_DAY,  // ICON_CLOUD
  RESOURCE_ID_PDC_LIGHT_RAIN,  // ICON_RAIN
  RESOURCE_ID_PDC_LIGHT_SNOW,  // ICON_SNOW
  RESOURCE_ID_PDC_RUN,  // ICON_RUN
  RESOURCE_ID_PDC_ACTIVITY,  // ICON_WALK
  RESOURCE_ID_PDC_CAR_RENTAL,  // ICON_CAR
  RESOURCE_ID_PDC_MOUNTAIN,  // ICON_MOUNTAIN
  RESOURCE_ID_PDC_DINNER_RESERVATION,  // ICON_FORK
  RESOURCE_ID_PDC_BRIEFCASE,  // ICON_BRIEFCASE
  RESOURCE_ID_PDC_HOME,  // ICON_HOME
  RESOURCE_ID_PDC_MOON,  // ICON_MOON
  RESOURCE_ID_PDC_LOCATION,  // ICON_PIN
  RESOURCE_ID_PDC_ACTIVITY,  // ICON_STEPS
  RESOURCE_ID_PDC_GENERIC_WARNING,  // ICON_ALERT
  RESOURCE_ID_PDC_REFRESH,  // ICON_REFRESH
  RESOURCE_ID_PDC_DISMISS,  // ICON_DISMISS
  RESOURCE_ID_PDC_GENERIC_QUESTION,  // ICON_SHUFFLE
  RESOURCE_ID_PDC_LIFT,  // ICON_LIFT
  RESOURCE_ID_PDC_SPARK,  // ICON_SPARK
  RESOURCE_ID_PDC_DURATION,  // ICON_CLOCK
  RESOURCE_ID_PDC_BATTERY,  // ICON_BATTERY
  RESOURCE_ID_PDC_PARTLY_CLOUDY,  // ICON_PARTLY
  RESOURCE_ID_PDC_WIND,  // ICON_WIND
  RESOURCE_ID_PDC_BOLT,  // ICON_BOLT
  RESOURCE_ID_PDC_SLEEP,  // ICON_SLEEP
  RESOURCE_ID_PDC_SUNRISE,  // ICON_SUNRISE
  RESOURCE_ID_PDC_SUNSET,  // ICON_SUNSET
  RESOURCE_ID_PDC_DISTANCE,  // ICON_DISTANCE
  RESOURCE_ID_PDC_DISMISSED_CALL,  // ICON_DISCONNECTED
  RESOURCE_ID_PDC_TIDE_IS_HIGH,  // ICON_TIDE
  RESOURCE_ID_PDC_STOCKS_EVENT,  // ICON_MONEY
  RESOURCE_ID_PDC_SCHEDULED_FLIGHT,  // ICON_FLIGHT
  RESOURCE_ID_PDC_BIRTHDAY_EVENT,  // ICON_GIFT
};

static GDrawCommandImage *s_img[ICON_COUNT];

static GDrawCommandImage *get(int id) {
  if (id <= 0 || id >= ICON_COUNT) return NULL;
  if (!s_img[id]) {
    for (int i = 1; i < ICON_COUNT; i++)   // icons can share a resource
      if (i != id && s_img[i] && s_res[i] == s_res[id]) return s_img[id] = s_img[i];
    s_img[id] = gdraw_command_image_create_with_resource(s_res[id]);
  }
  return s_img[id];
}

// How far an icon's ink reaches from its centre (its points, plus half the stroke): the 25px boxes
// have air at their corners, so icons can sit closer to each other and to the glass than their boxes.
static uint8_t s_ink[ICON_COUNT];
typedef struct { int cx2, cy2; int32_t far2; } InkScan;   // centre in half pixels
static bool ink_cmd(GDrawCommand *cmd, uint32_t i, void *ctx) {
  InkScan *k = ctx;
  int sw = gdraw_command_get_stroke_width(cmd);
  if (!gcolor_equal(gdraw_command_get_stroke_color(cmd), GColorClear) && sw < 1) sw = 1;
  for (uint16_t j = 0; j < gdraw_command_get_num_points(cmd); j++) {
    GPoint p = gdraw_command_get_point(cmd, j);
    if (gdraw_command_get_type(cmd) == GDrawCommandTypePrecisePath) { p.x /= 8; p.y /= 8; }   // 1/8 px
    int dx = 2 * p.x - k->cx2, dy = 2 * p.y - k->cy2;
    int r = isqrt(dx * dx + dy * dy) + sw;   // half pixels: + half the stroke on each side
    if (r * r > k->far2) k->far2 = r * r;
  }
  return true;
}
int icon_ink_r(int id) {
  if (id <= 0 || id >= ICON_COUNT) return 12;
  if (s_ink[id]) return s_ink[id];
  GDrawCommandImage *img = get(id);
  if (!img) return 12;
  GSize sz = gdraw_command_image_get_bounds_size(img);
  InkScan k = { sz.w, sz.h, 0 };   // the centre icon_draw puts on c, doubled
  gdraw_command_list_iterate(gdraw_command_image_get_command_list(img), ink_cmd, &k);
  int r = (isqrt(k.far2) + 1) / 2;
  if (r < 4) r = 4;
  if (r > 16) r = 16;
  return s_ink[id] = r;
}

void icon_draw(GContext *ctx, int id, GPoint c) {
  GDrawCommandImage *img = get(id);
  if (!img) return;
  GSize s = gdraw_command_image_get_bounds_size(img);
  gdraw_command_image_draw(ctx, img, GPoint(c.x - s.w / 2, c.y - s.h / 2));
}

// The icon on a disc of colour, as the Weather app shows a forecast's icon.
void icon_disc(GContext *ctx, int id, GPoint c, int r, GColor fill) {
  graphics_context_set_fill_color(ctx, fill);
  graphics_fill_circle(ctx, c, r);
  icon_draw(ctx, id, c);
}

void icons_deinit(void) {
  for (int i = 1; i < ICON_COUNT; i++) {
    if (!s_img[i]) continue;
    GDrawCommandImage *img = s_img[i];
    for (int j = i; j < ICON_COUNT; j++) if (s_img[j] == img) s_img[j] = NULL;
    gdraw_command_image_destroy(img);
  }
}
