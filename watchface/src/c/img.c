#include "common.h"

// The trip card's map picture: a 4-bit, 16-colour bitmap cut from Google Static Maps on the
// phone (see src/pkjs/staticmap.js), sent in chunks. The first chunk carries the size and the
// palette; rows arrive packed at (w + 1) / 2 bytes, leftmost pixel in the high nibble, as in the
// author's PebbleMaps. The old picture stays up until the new one is complete.

static GBitmap *s_stage;
static uint32_t s_got;          // bytes of pixel data received so far
static uint16_t s_stage_id;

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
  if (total == 0) {             // no picture: back to the drawn route
    if (g.img) { gbitmap_destroy(g.img); g.img = NULL; ui_dirty(); }
    return;
  }
  if (seq == 0) {
    if (s_stage) { gbitmap_destroy(s_stage); s_stage = NULL; }
    int w = (t = dict_find(it, MESSAGE_KEY_imgW)) ? (int)t->value->int32 : 0;
    int h = (t = dict_find(it, MESSAGE_KEY_imgH)) ? (int)t->value->int32 : 0;
    Tuple *pal = dict_find(it, MESSAGE_KEY_imgPal);
    if (w <= 0 || h <= 0 || w > 260 || h > 260 || !pal || pal->length < 16) return;
    s_stage_id = (t = dict_find(it, MESSAGE_KEY_imgId)) ? (uint16_t)t->value->int32 : 0;
    s_stage = create(w, h, pal->value->data);
    s_got = 0;
    if (!s_stage && g.img) {   // no room for two: drop the old picture rather than miss the new one
      gbitmap_destroy(g.img);
      g.img = NULL;
      g.img_id = 0;
      s_stage = create(w, h, pal->value->data);
    }
    if (!s_stage) APP_LOG(APP_LOG_LEVEL_WARNING, "no memory for a %dx%d picture", w, h);
  }
  if (!s_stage) return;
  Tuple *d = dict_find(it, MESSAGE_KEY_imgData);
  if (d) {
    GSize sz = gbitmap_get_bounds(s_stage).size;
    int stride = (sz.w + 1) / 2, bpr = gbitmap_get_bytes_per_row(s_stage);
    uint8_t *data = gbitmap_get_data(s_stage);
    for (uint16_t i = 0; i < d->length; i++, s_got++) {
      uint32_t y = s_got / stride, x = s_got % stride;
      if (y >= (uint32_t)sz.h) break;
      data[y * bpr + x] = d->value->data[i];
    }
  }
  if (seq >= total - 1) {
    if (g.img) gbitmap_destroy(g.img);
    g.img = s_stage;
    g.img_id = s_stage_id;
    s_stage = NULL;
    ui_dirty();
  }
}

void img_deinit(void) {
  if (s_stage) { gbitmap_destroy(s_stage); s_stage = NULL; }
  if (g.img) { gbitmap_destroy(g.img); g.img = NULL; }
}
