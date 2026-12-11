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

// The driving map arrives run-length coded and stays that way: a fraction of the 4-bit picture's
// size, so the next one can arrive while this one is still up (two 4-bit pictures didn't fit,
// which is what turned the map grey at every swap).
static Rle *s_rstage, *s_rready;

void img_nav_named(uint16_t id) {
  if (s_rready && id == s_rready->id) {
    free(g.rle);
    g.rle = s_rready;
    s_rready = NULL;
  }
  if (!s_ready || id != s_ready_id) return;
  if (g.img) gbitmap_destroy(g.img);
  g.img = s_ready;
  g.img_id = s_ready_id;
  s_ready = NULL;
}

static void rle_chunk(DictionaryIterator *it, int seq, int total) {
  Tuple *t;
  if (total == 0) {   // driving is over
    free(s_rstage); s_rstage = NULL;
    free(s_rready); s_rready = NULL;
    if (g.rle) { free(g.rle); g.rle = NULL; ui_dirty(); }
    return;
  }
  if (seq == 0) {
    free(s_rstage); s_rstage = NULL;
    free(s_rready); s_rready = NULL;   // never named: a newer one is coming
    int w = (t = dict_find(it, MESSAGE_KEY_imgW)) ? (int)t->value->int32 : 0;
    int h = (t = dict_find(it, MESSAGE_KEY_imgH)) ? (int)t->value->int32 : 0;
    int len = (t = dict_find(it, MESSAGE_KEY_imgLen)) ? (int)t->value->int32 : 0;
    Tuple *pal = dict_find(it, MESSAGE_KEY_imgPal);
    if (w <= 0 || h <= 0 || w > 512 || h > 512 || len <= 0 || len > 40000 || !pal || pal->length < 16) return;
    s_rstage = malloc(sizeof(Rle) + len);
    if (!s_rstage && (g.img || g.photo)) {   // the cards' pictures aren't on screen while driving
      if (g.img) { gbitmap_destroy(g.img); g.img = NULL; g.img_id = 0; }
      if (g.photo) { gbitmap_destroy(g.photo); g.photo = NULL; g.photo_id = 0; }
      s_rstage = malloc(sizeof(Rle) + len);
    }
    if (!s_rstage) { APP_LOG(APP_LOG_LEVEL_WARNING, "no memory for a %d byte map", len); return; }
    s_rstage->w = w; s_rstage->h = h; s_rstage->len = len; s_rstage->got = 0;
    s_rstage->id = (t = dict_find(it, MESSAGE_KEY_imgId)) ? (uint16_t)t->value->int32 : 0;
    memcpy(s_rstage->pal, pal->value->data, 16);
  }
  if (!s_rstage) return;
  Tuple *d = dict_find(it, MESSAGE_KEY_imgData);
  if (d) {
    uint32_t n = d->length;
    if (s_rstage->got + n > s_rstage->len) n = s_rstage->len - s_rstage->got;
    memcpy(s_rstage->data + s_rstage->got, d->value->data, n);
    s_rstage->got += n;
  }
  if (seq >= total - 1) {
    if (s_rstage->got < s_rstage->len) { free(s_rstage); s_rstage = NULL; return; }   // a chunk went missing
    if (nav_present() && g.rle && s_rstage->id != g.nav.img) {   // shown once a nav state names it
      s_rready = s_rstage;
      s_rstage = NULL;
      return;
    }
    free(g.rle);
    g.rle = s_rstage;
    s_rstage = NULL;
    ui_dirty();
  }
}

// Straight onto the screen, with the picture's top-left at off. Rows above and below the screen
// are skipped; the rest of the screen is left as it was.
void img_draw_rle(GContext *ctx, const Rle *r, GPoint off) {
  GBitmap *fb = graphics_capture_frame_buffer(ctx);
  if (!fb) return;
  GBitmapFormat fmt = gbitmap_get_format(fb);
  if (fmt != GBitmapFormat8Bit && fmt != GBitmapFormat8BitCircular) { graphics_release_frame_buffer(ctx, fb); return; }
  int H = gbitmap_get_bounds(fb).size.h;
  const uint8_t *p = r->data, *end = r->data + r->len;
  for (int y = 0; y < r->h && p < end; y++) {
    int sy = y + off.y;
    if (sy >= H) break;
    bool vis = sy >= 0;
    GBitmapDataRowInfo ri = { 0 };
    if (vis) ri = gbitmap_get_data_row_info(fb, sy);
    int x = 0;
    while (x < r->w && p < end) {
      uint8_t b = *p++;
      int n;
      if (b >= 0xE0 && b < 0xF0) {   // literal pixels
        n = (b & 15) + 1;
        if (vis) for (int j = 0; j < n; j++) {
          int sx = x + j + off.x;
          if (sx < ri.min_x || sx > ri.max_x) continue;
          uint8_t v = p[j >> 1];
          ri.data[sx] = r->pal[j & 1 ? v & 15 : v >> 4];
        }
        p += (n + 1) >> 1;
      } else {
        uint8_t c = b & 15;
        if (b < 0xE0) n = (b >> 4) + 1;
        else { if (p >= end) break; n = 15 + *p++; }
        if (vis) {
          int x0 = x + off.x, x1 = x + n - 1 + off.x;
          if (x0 < ri.min_x) x0 = ri.min_x;
          if (x1 > ri.max_x) x1 = ri.max_x;
          if (x1 >= x0) memset(ri.data + x0, r->pal[c], x1 - x0 + 1);
        }
      }
      x += n;
    }
  }
  graphics_release_frame_buffer(ctx, fb);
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
  if (k == 0 && (t = dict_find(it, MESSAGE_KEY_imgFmt)) && t->value->int32 == 1) { rle_chunk(it, seq, total); return; }
  GBitmap **cur = live(k);
  if (total == 0) {             // no picture: back to the drawn route, or a card without its photo
    if (*cur) { gbitmap_destroy(*cur); *cur = NULL; *live_id(k) = 0; ui_dirty(); }
    return;
  }
  if (seq == 0) {
    if (s_stage[k]) { gbitmap_destroy(s_stage[k]); s_stage[k] = NULL; }
    if (k == 0) { free(s_rstage); s_rstage = NULL; }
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
  free(s_rstage); s_rstage = NULL;
  free(s_rready); s_rready = NULL;
  free(g.rle); g.rle = NULL;
  if (s_ready) { gbitmap_destroy(s_ready); s_ready = NULL; }
  for (int k = 0; k < SLOTS; k++) {
    if (s_stage[k]) { gbitmap_destroy(s_stage[k]); s_stage[k] = NULL; }
    GBitmap **cur = live(k);
    if (*cur) { gbitmap_destroy(*cur); *cur = NULL; }
  }
}
