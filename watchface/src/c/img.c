#include "common.h"

// Pictures from the phone: 4-bit, 16-colour bitmaps sent in chunks. Slot 0 is the map picture
// (the trip card's or the driving view's, cut from Google Static Maps: src/pkjs/staticmap.js);
// slot 1 is a photo on a card the agent built (src/pkjs/photo.js). The first chunk carries the
// size and the palette; rows arrive packed at (w + 1) / 2 bytes, leftmost pixel in the high
// nibble, as in the author's PebbleMaps. The old picture stays up until the new one is complete.

#define SLOTS 2
static GBitmap *s_stage[SLOTS];
static uint32_t s_got[SLOTS];   // bytes of pixel data received so far
static uint16_t s_stage_id[SLOTS];
// The driving map's next picture, complete but not yet shown: the watch only knows where you are
// on a picture once the phone says so (navImg), so until a nav state names it, the old one stays
// up. Swapping straight away left a grey screen for a moment with every new picture.
static GBitmap *s_ready;
static uint16_t s_ready_id;

void img_nav_named(uint16_t id) {
  if (!s_ready || id != s_ready_id) return;
  if (g.img) gbitmap_destroy(g.img);
  g.img = s_ready;
  g.img_id = s_ready_id;
  s_ready = NULL;
}

static GBitmap **live(int slot) { return slot ? &g.photo : &g.img; }
static uint16_t *live_id(int slot) { return slot ? &g.photo_id : &g.img_id; }

static GBitmap *create(int w, int h, const uint8_t *pal) {
  GColor *p = malloc(16 * sizeof(GColor));
  if (!p) return NULL;
  for (int i = 0; i < 16; i++) p[i] = (GColor){ .argb = pal ? pal[i] : 0xFF };
  GBitmap *b = gbitmap_create_blank_with_palette(GSize(w, h), GBitmapFormat4BitPalette, p, true);
  if (!b) free(p);
  return b;
}

void img_chunk(DictionaryIterator *it) {
  Tuple *t;
  int seq = (t = dict_find(it, MESSAGE_KEY_imgSeq)) ? (int)t->value->int32 : 0;
  int total = (t = dict_find(it, MESSAGE_KEY_imgTotal)) ? (int)t->value->int32 : 1;
  int k = (t = dict_find(it, MESSAGE_KEY_imgSlot)) && t->value->int32 == 1 ? 1 : 0;
  GBitmap **cur = live(k);
  if (total == 0) {             // no picture: back to the drawn route, or a card without its photo
    if (*cur) { gbitmap_destroy(*cur); *cur = NULL; *live_id(k) = 0; ui_dirty(); }
    return;
  }
  if (seq == 0) {
    if (s_stage[k]) { gbitmap_destroy(s_stage[k]); s_stage[k] = NULL; }
    if (k == 0 && s_ready) { gbitmap_destroy(s_ready); s_ready = NULL; }   // never named: a newer one is coming
    int w = (t = dict_find(it, MESSAGE_KEY_imgW)) ? (int)t->value->int32 : 0;
    int h = (t = dict_find(it, MESSAGE_KEY_imgH)) ? (int)t->value->int32 : 0;
    Tuple *pal = dict_find(it, MESSAGE_KEY_imgPal);
    if (w <= 0 || h <= 0 || w > 260 || h > 260 || !pal || pal->length < 16) return;
    s_stage_id[k] = (t = dict_find(it, MESSAGE_KEY_imgId)) ? (uint16_t)t->value->int32 : 0;
    s_stage[k] = create(w, h, pal->value->data);
    s_got[k] = 0;
    if (!s_stage[k] && *cur) {   // no room for two: drop the old picture rather than miss the new one
      gbitmap_destroy(*cur);
      *cur = NULL;
      *live_id(k) = 0;
      s_stage[k] = create(w, h, pal->value->data);
    }
    if (!s_stage[k]) APP_LOG(APP_LOG_LEVEL_WARNING, "no memory for a %dx%d picture", w, h);
  }
  if (!s_stage[k]) return;
  Tuple *d = dict_find(it, MESSAGE_KEY_imgData);
  if (d) {
    GSize sz = gbitmap_get_bounds(s_stage[k]).size;
    int stride = (sz.w + 1) / 2, bpr = gbitmap_get_bytes_per_row(s_stage[k]);
    uint8_t *data = gbitmap_get_data(s_stage[k]);
    for (uint16_t i = 0; i < d->length; i++, s_got[k]++) {
      uint32_t y = s_got[k] / stride, x = s_got[k] % stride;
      if (y >= (uint32_t)sz.h) break;
      data[y * bpr + x] = d->value->data[i];
    }
  }
  if (seq >= total - 1) {
    if (k == 0 && nav_present() && g.img && s_stage_id[0] != g.nav.img) {   // shown once a nav state names it
      s_ready = s_stage[0];
      s_ready_id = s_stage_id[0];
      s_stage[0] = NULL;
      return;
    }
    if (*cur) gbitmap_destroy(*cur);
    *cur = s_stage[k];
    *live_id(k) = s_stage_id[k];
    s_stage[k] = NULL;
    ui_dirty();
  }
}

void img_deinit(void) {
  if (s_ready) { gbitmap_destroy(s_ready); s_ready = NULL; }
  for (int k = 0; k < SLOTS; k++) {
    if (s_stage[k]) { gbitmap_destroy(s_stage[k]); s_stage[k] = NULL; }
    GBitmap **cur = live(k);
    if (*cur) { gbitmap_destroy(*cur); *cur = NULL; }
  }
}
