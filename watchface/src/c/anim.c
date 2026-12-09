#include "common.h"

// Spring curve, 33 samples of 1 - e^(-7.5t)·cos(9.5t): a quick lunge, a ~11% overshoot and a
// settle. Close in spirit to PebbleOS's "moook" motion: elements stretch, overshoot and snap.
static const int16_t SPRING[33] = {
  0, 244, 481, 689, 854, 973, 1051, 1094, 1110, 1108, 1095, 1075, 1055, 1036, 1020, 1008, 999,
  994, 991, 991, 991, 993, 994, 996, 998, 999, 1000, 1000, 1001, 1001, 1001, 1001, 1000
};

#define ANIM_MS 420
#define LAG 140   // trailing edges start this much later (per mille), which makes the stretch

static Animation *s_anim;

int32_t spring(int32_t t) {
  if (t <= 0) return 0;
  if (t >= 1000) return 1000;
  int32_t pos = t * 32;
  int i = pos / 1000;
  int32_t frac = pos % 1000;
  return SPRING[i] + (SPRING[i + 1] - SPRING[i]) * frac / 1000;
}

int32_t ease_in(int32_t t) {
  if (t <= 0) return 0;
  if (t >= 1000) return 1000;
  return t * t / 1000 * t / 1000;   // cubic: slow start, then gone
}

static int32_t lagged(int32_t t) {
  if (t <= LAG) return 0;
  return spring((t - LAG) * 1000 / (1000 - LAG));
}

static int lerp(int a, int b, int32_t e) { return a + (b - a) * e / 1000; }

GPoint anim_point(GPoint a, GPoint b, int32_t e) {
  return GPoint(lerp(a.x, b.x, e), lerp(a.y, b.y, e));
}

// Move an axis [a0,a1] -> [b0,b1]: the edge on the side of travel leads, the other trails.
static void stretch_axis(int a0, int a1, int b0, int b1, int32_t t, int *o0, int *o1) {
  int travel = (b0 + b1) - (a0 + a1);
  int32_t fast = spring(t), slow = lagged(t);
  int32_t e0 = travel < 0 ? fast : (travel > 0 ? slow : fast);
  int32_t e1 = travel > 0 ? fast : (travel < 0 ? slow : fast);
  *o0 = lerp(a0, b0, e0);
  *o1 = lerp(a1, b1, e1);
  if (*o1 < *o0 + 2) *o1 = *o0 + 2;
}

GRect anim_rect(const Card *c, int32_t t) {
  if (!g.animating || c->phase == PH_STATIC) return c->to;
  if (c->phase == PH_EXIT) {
    int32_t e = ease_in(t);
    int dist = c->from.origin.x + c->from.size.w + 40;
    GRect r = c->from;
    r.origin.x -= dist * e / 1000;
    return r;
  }
  int x0, x1, y0, y1;
  stretch_axis(c->from.origin.x, c->from.origin.x + c->from.size.w,
               c->to.origin.x, c->to.origin.x + c->to.size.w, t, &x0, &x1);
  stretch_axis(c->from.origin.y, c->from.origin.y + c->from.size.h,
               c->to.origin.y, c->to.origin.y + c->to.size.h, t, &y0, &y1);
  return GRect(x0, y0, x1 - x0, y1 - y0);
}

static void finalize(void) {
  for (int i = 0; i < MAX_SLOTS; i++) {
    Card *c = &g.cards[i];
    if (!c->used) continue;
    if (c->phase == PH_EXIT) { c->used = false; continue; }
    c->phase = PH_STATIC;
    c->from = c->to;
    c->rail_from = c->rail_to;
  }
  g.animating = false;
  g.t = 1000;
  g.time_mode_from = g.time_mode;
  ui_dirty();
}

// Freeze every element where it is on screen right now, so a new layout can start from there.
void anim_snapshot(void) {
  for (int i = 0; i < MAX_SLOTS; i++) {
    Card *c = &g.cards[i];
    if (!c->used) continue;
    if (c->phase == PH_EXIT) { c->used = false; continue; }
    GRect now = anim_rect(c, g.t);
    GPoint rp = g.animating ? anim_point(c->rail_from, c->rail_to, spring(g.t)) : c->rail_to;
    c->from = c->to = now;
    c->rail_from = c->rail_to = rp;
    c->phase = PH_STATIC;
  }
  if (s_anim) {
    Animation *a = s_anim;
    s_anim = NULL;
    animation_unschedule(a);
  }
  g.animating = false;
}

static void update(Animation *a, const AnimationProgress p) {
  g.t = (int32_t)p * 1000 / ANIMATION_NORMALIZED_MAX;
  ui_dirty();
}

static void stopped(Animation *a, bool finished, void *ctx) {
  if (a != s_anim) return;   // superseded
  s_anim = NULL;
  finalize();
}

static const AnimationImplementation s_impl = { .update = update };

void anim_start(void) {
  if (!g.cfg.anim) { g.animating = true; finalize(); return; }
  g.animating = true;
  g.t = 0;
  s_anim = animation_create();
  animation_set_duration(s_anim, ANIM_MS);
  animation_set_curve(s_anim, AnimationCurveLinear);
  animation_set_implementation(s_anim, &s_impl);
  animation_set_handlers(s_anim, (AnimationHandlers){ .stopped = stopped }, NULL);
  animation_schedule(s_anim);
}
