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
