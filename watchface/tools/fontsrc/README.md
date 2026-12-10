# Clock fonts

The clock draws its digits as filled vector outlines (`gpath_draw_filled`), not bitmap fonts:
Pebble's font compiler caps a glyph at 512 bytes, far too small for 86 px digits. These TTFs are
the sources; `../glyphs.py` flattens their digits and colon into polygons and writes
`resources/glyphs/*.bin`, which is what ships.

```
python3 tools/glyphs.py      # needs fontTools; run from watchface/
```

| File | From | Licence |
|---|---|---|
| `leco-regular.ttf`, `leco-light.ttf` | LECO 1976, as bundled in Freakified's TimeStyle (`fonts/`) | Pebble's system typeface; TimeStyle ships it without a licence file. Check before publishing to the app store. |
| `figtree-medium.ttf`, `figtree-bold.ttf` | Figtree (google/fonts), weights 500 and 700, tabular digits | SIL OFL 1.1, `Figtree-OFL.txt` |
| `garamond-regular.ttf`, `garamond-bold.ttf` | EB Garamond (google/fonts), weights 400 and 700 | SIL OFL 1.1, `EBGaramond-OFL.txt` |

Format of a `.bin`: `u16 units_per_em, i16 digit_top, u8 count, u16 offsets[count]`, then per glyph
`i16 advance, u8 contours`, and per contour `u8 n` and `n × (i16 x, i16 y)` in font units.
