#include "common.h"

// Bold, simple vector glyphs in the spirit of PebbleOS timeline icons. Drawn from primitives so
// they scale to any size and need no resources. `s` is the icon's box size in pixels.

#define U(n) ((s) * (n) / 16)

static void fill_poly(GContext *ctx, GPoint *pts, int n) {
  GPath p = { .num_points = n, .points = pts, .rotation = 0, .offset = GPointZero };
  gpath_draw_filled(ctx, &p);
}

static void cloud(GContext *ctx, GPoint c, int s, int dy) {
  graphics_fill_circle(ctx, GPoint(c.x - U(3), c.y + dy + U(1)), U(3));
  graphics_fill_circle(ctx, GPoint(c.x + U(1), c.y + dy - U(1)), U(4));
  graphics_fill_circle(ctx, GPoint(c.x + U(4), c.y + dy + U(1)), U(3));
  graphics_fill_rect(ctx, GRect(c.x - U(3), c.y + dy + U(1), U(7), U(3)), 0, GCornerNone);
}

static void sun(GContext *ctx, GPoint c, int s, int r) {
  graphics_fill_circle(ctx, c, r);
  for (int i = 0; i < 8; i++) {
    int32_t a = TRIG_MAX_ANGLE * i / 8;
    int r1 = r + U(2), r2 = r + U(4);
    graphics_draw_line(ctx,
                       GPoint(c.x + r1 * sin_lookup(a) / TRIG_MAX_RATIO, c.y - r1 * cos_lookup(a) / TRIG_MAX_RATIO),
                       GPoint(c.x + r2 * sin_lookup(a) / TRIG_MAX_RATIO, c.y - r2 * cos_lookup(a) / TRIG_MAX_RATIO));
  }
}

static void figure(GContext *ctx, GPoint c, int s, bool run) {
  graphics_fill_circle(ctx, GPoint(c.x + U(2), c.y - U(6)), U(2));
  GPoint hip = GPoint(c.x - U(1), c.y + U(2));
  GPoint neck = GPoint(c.x + U(1), c.y - U(3));
  graphics_draw_line(ctx, neck, hip);
  if (run) {
    graphics_draw_line(ctx, neck, GPoint(c.x + U(5), c.y));
    graphics_draw_line(ctx, neck, GPoint(c.x - U(4), c.y - U(1)));
    graphics_draw_line(ctx, hip, GPoint(c.x + U(4), c.y + U(4)));
    graphics_draw_line(ctx, GPoint(c.x + U(4), c.y + U(4)), GPoint(c.x + U(3), c.y + U(7)));
    graphics_draw_line(ctx, hip, GPoint(c.x - U(5), c.y + U(6)));
  } else {
    graphics_draw_line(ctx, neck, GPoint(c.x + U(3), c.y + U(1)));
    graphics_draw_line(ctx, neck, GPoint(c.x - U(2), c.y + U(1)));
    graphics_draw_line(ctx, hip, GPoint(c.x + U(2), c.y + U(7)));
    graphics_draw_line(ctx, hip, GPoint(c.x - U(3), c.y + U(7)));
  }
}

void icon_draw(GContext *ctx, int id, GPoint c, int s, GColor fg, GColor bg) {
  graphics_context_set_antialiased(ctx, true);
  graphics_context_set_fill_color(ctx, fg);
  graphics_context_set_stroke_color(ctx, fg);
  graphics_context_set_stroke_width(ctx, s >= 20 ? 3 : 2);
  int x = c.x, y = c.y;
  switch (id) {
    case ICON_CALENDAR: {
      GRect r = GRect(x - U(6), y - U(5), U(12), U(12));
      graphics_draw_round_rect(ctx, r, 2);
      graphics_fill_rect(ctx, GRect(r.origin.x, r.origin.y, r.size.w, U(4)), 2, GCornersTop);
      graphics_draw_line(ctx, GPoint(x - U(3), y - U(7)), GPoint(x - U(3), y - U(5)));
      graphics_draw_line(ctx, GPoint(x + U(3), y - U(7)), GPoint(x + U(3), y - U(5)));
      graphics_fill_rect(ctx, GRect(x - U(3), y + U(1), U(3), U(3)), 0, GCornerNone);
      break;
    }
    case ICON_SUN: sun(ctx, c, s, U(3)); break;
    case ICON_CLOUD: cloud(ctx, c, s, 0); break;
    case ICON_PARTLY:
      sun(ctx, GPoint(x - U(2), y - U(2)), s, U(2));
      graphics_context_set_fill_color(ctx, bg);
      graphics_fill_circle(ctx, GPoint(x + U(2), y + U(1)), U(5));
      graphics_context_set_fill_color(ctx, fg);
      cloud(ctx, GPoint(x + U(1), y + U(1)), s, 0);
      break;
    case ICON_RAIN:
      cloud(ctx, c, s, -U(3));
      for (int i = -1; i <= 1; i++)
        graphics_draw_line(ctx, GPoint(x + i * U(4) + U(1), y + U(3)), GPoint(x + i * U(4) - U(1), y + U(7)));
      break;
    case ICON_SNOW:
      cloud(ctx, c, s, -U(3));
      for (int i = -1; i <= 1; i++) graphics_fill_circle(ctx, GPoint(x + i * U(4), y + U(5) + (i & 1) * U(1)), U(1) + 1);
      break;
    case ICON_WIND:
      graphics_draw_line(ctx, GPoint(x - U(7), y - U(3)), GPoint(x + U(4), y - U(3)));
      graphics_draw_line(ctx, GPoint(x - U(7), y + U(1)), GPoint(x + U(6), y + U(1)));
      graphics_draw_line(ctx, GPoint(x - U(5), y + U(5)), GPoint(x + U(2), y + U(5)));
      break;
    case ICON_RUN: figure(ctx, c, s, true); break;
    case ICON_WALK: figure(ctx, c, s, false); break;
    case ICON_CAR: {
      graphics_fill_rect(ctx, GRect(x - U(7), y - U(1), U(14), U(5)), 2, GCornersAll);
      GPoint cab[] = { {x - U(4), y - U(1)}, {x - U(2), y - U(5)}, {x + U(3), y - U(5)}, {x + U(5), y - U(1)} };
      fill_poly(ctx, cab, 4);
      graphics_context_set_fill_color(ctx, bg);
      graphics_fill_circle(ctx, GPoint(x - U(4), y + U(4)), U(2) + 1);
      graphics_fill_circle(ctx, GPoint(x + U(4), y + U(4)), U(2) + 1);
      graphics_context_set_fill_color(ctx, fg);
      graphics_fill_circle(ctx, GPoint(x - U(4), y + U(4)), U(2));
      graphics_fill_circle(ctx, GPoint(x + U(4), y + U(4)), U(2));
      break;
    }
    case ICON_MOUNTAIN: {
      GPoint big[] = { {x - U(8), y + U(6)}, {x - U(1), y - U(6)}, {x + U(6), y + U(6)} };
      GPoint small[] = { {x, y + U(6)}, {x + U(4), y - U(1)}, {x + U(8), y + U(6)} };
      fill_poly(ctx, big, 3);
      fill_poly(ctx, small, 3);
      graphics_context_set_fill_color(ctx, bg);
      GPoint cap[] = { {x - U(3), y - U(2)}, {x - U(1), y - U(6)}, {x + U(1), y - U(2)} };
      fill_poly(ctx, cap, 3);
      break;
    }
    case ICON_LIFT:
      graphics_draw_line(ctx, GPoint(x - U(8), y - U(5)), GPoint(x + U(8), y - U(8)));
      graphics_draw_line(ctx, GPoint(x, y - U(6)), GPoint(x, y - U(1)));
      graphics_fill_rect(ctx, GRect(x - U(4), y - U(1), U(8), U(5)), 2, GCornersAll);
      graphics_draw_line(ctx, GPoint(x - U(4), y + U(6)), GPoint(x + U(4), y + U(6)));
      break;
    case ICON_FORK:
      graphics_draw_line(ctx, GPoint(x - U(4), y - U(7)), GPoint(x - U(4), y + U(7)));
      graphics_draw_line(ctx, GPoint(x - U(6), y - U(7)), GPoint(x - U(6), y - U(2)));
      graphics_draw_line(ctx, GPoint(x - U(2), y - U(7)), GPoint(x - U(2), y - U(2)));
      graphics_draw_line(ctx, GPoint(x - U(6), y - U(2)), GPoint(x - U(2), y - U(2)));
      graphics_fill_rect(ctx, GRect(x + U(2), y - U(7), U(4), U(8)), U(2), GCornersAll);
      graphics_draw_line(ctx, GPoint(x + U(4), y), GPoint(x + U(4), y + U(7)));
      break;
    case ICON_BRIEFCASE:
      graphics_fill_rect(ctx, GRect(x - U(7), y - U(3), U(14), U(10)), 2, GCornersAll);
      graphics_draw_round_rect(ctx, GRect(x - U(3), y - U(6), U(6), U(4)), 1);
      graphics_context_set_stroke_color(ctx, bg);
      graphics_draw_line(ctx, GPoint(x - U(7), y + U(1)), GPoint(x + U(7), y + U(1)));
      break;
    case ICON_HOME: {
      GPoint roof[] = { {x - U(8), y - U(1)}, {x, y - U(8)}, {x + U(8), y - U(1)} };
      fill_poly(ctx, roof, 3);
      graphics_fill_rect(ctx, GRect(x - U(5), y - U(1), U(10), U(8)), 0, GCornerNone);
      graphics_context_set_fill_color(ctx, bg);
      graphics_fill_rect(ctx, GRect(x - U(1), y + U(2), U(3), U(5)), 0, GCornerNone);
      break;
    }
    case ICON_MOON:
      graphics_fill_circle(ctx, c, U(6));
      graphics_context_set_fill_color(ctx, bg);
      graphics_fill_circle(ctx, GPoint(x + U(3), y - U(3)), U(5));
      break;
    case ICON_PIN: {
      graphics_fill_circle(ctx, GPoint(x, y - U(2)), U(5));
      GPoint tip[] = { {x - U(4), y}, {x + U(4), y}, {x, y + U(8)} };
      fill_poly(ctx, tip, 3);
      graphics_context_set_fill_color(ctx, bg);
      graphics_fill_circle(ctx, GPoint(x, y - U(2)), U(2));
      break;
    }
    case ICON_STEPS:
      graphics_fill_circle(ctx, GPoint(x - U(3), y + U(2)), U(3));
      graphics_fill_circle(ctx, GPoint(x - U(3), y + U(6)), U(1) + 1);
      graphics_fill_circle(ctx, GPoint(x + U(3), y - U(3)), U(3));
      graphics_fill_circle(ctx, GPoint(x + U(3), y + U(1)), U(1) + 1);
      break;
    case ICON_ALERT: {
      GPoint tri[] = { {x, y - U(7)}, {x + U(8), y + U(6)}, {x - U(8), y + U(6)} };
      fill_poly(ctx, tri, 3);
      graphics_context_set_stroke_color(ctx, bg);
      graphics_draw_line(ctx, GPoint(x, y - U(2)), GPoint(x, y + U(2)));
      graphics_context_set_fill_color(ctx, bg);
      graphics_fill_circle(ctx, GPoint(x, y + U(4)), 1);
      break;
    }
    case ICON_REFRESH: {
      GRect box = GRect(x - U(6), y - U(6), U(12), U(12));
      graphics_draw_arc(ctx, box, GOvalScaleModeFitCircle, DEG_TO_TRIGANGLE(30), DEG_TO_TRIGANGLE(320));
      GPoint head[] = { {x + U(1), y - U(9)}, {x + U(5), y - U(6)}, {x + U(1), y - U(3)} };
      fill_poly(ctx, head, 3);
      break;
    }
    case ICON_DISMISS:
      graphics_draw_line(ctx, GPoint(x - U(5), y - U(5)), GPoint(x + U(5), y + U(5)));
      graphics_draw_line(ctx, GPoint(x - U(5), y + U(5)), GPoint(x + U(5), y - U(5)));
      break;
    case ICON_SHUFFLE:
      graphics_draw_line(ctx, GPoint(x - U(7), y - U(4)), GPoint(x + U(5), y + U(4)));
      graphics_draw_line(ctx, GPoint(x - U(7), y + U(4)), GPoint(x + U(5), y - U(4)));
      { GPoint a[] = { {x + U(3), y - U(7)}, {x + U(8), y - U(4)}, {x + U(3), y - U(1)} }; fill_poly(ctx, a, 3); }
      { GPoint b[] = { {x + U(3), y + U(1)}, {x + U(8), y + U(4)}, {x + U(3), y + U(7)} }; fill_poly(ctx, b, 3); }
      break;
    case ICON_SPARK: {
      GPoint star[] = { {x, y - U(8)}, {x + U(2), y - U(2)}, {x + U(8), y}, {x + U(2), y + U(2)},
                        {x, y + U(8)}, {x - U(2), y + U(2)}, {x - U(8), y}, {x - U(2), y - U(2)} };
      fill_poly(ctx, star, 8);
      break;
    }
    case ICON_CLOCK:
      graphics_draw_circle(ctx, c, U(7));
      graphics_draw_line(ctx, c, GPoint(x, y - U(4)));
      graphics_draw_line(ctx, c, GPoint(x + U(3), y + U(1)));
      break;
    case ICON_BATTERY: {
      graphics_draw_round_rect(ctx, GRect(x - U(7), y - U(4), U(13), U(8)), 1);
      graphics_fill_rect(ctx, GRect(x + U(6), y - U(2), U(2), U(4)), 0, GCornerNone);
      int pct = battery_state_service_peek().charge_percent;
      graphics_fill_rect(ctx, GRect(x - U(5), y - U(2), U(9) * pct / 100 + 1, U(4)), 0, GCornerNone);
      break;
    }
    case ICON_BOLT: {
      GPoint bolt[] = { {x + U(2), y - U(8)}, {x - U(5), y + U(1)}, {x, y + U(1)}, {x - U(2), y + U(8)},
                        {x + U(5), y - U(1)}, {x, y - U(1)} };
      fill_poly(ctx, bolt, 6);
      break;
    }
    default:
      graphics_fill_circle(ctx, c, U(3));
      break;
  }
}
