# Clock fonts

Digits and colon only (`0-9:`), so each is a few KB. Static weights were cut from the variable
fonts and subset with fontTools, without the .notdef outline (Pebble caps a glyph at 512 bytes).

| File | From | Licence |
|---|---|---|
| `leco-regular.ttf`, `leco-light.ttf` | LECO 1976, as bundled in Freakified's TimeStyle (`fonts/`) | Pebble's system typeface; TimeStyle ships it without a licence file. Check before publishing to the app store. |
| `figtree-medium.ttf`, `figtree-bold.ttf` | Figtree (google/fonts), weights 500 and 700 | SIL OFL 1.1, `Figtree-OFL.txt` |
| `garamond-regular.ttf`, `garamond-bold.ttf` | EB Garamond (google/fonts), weights 400 and 700 | SIL OFL 1.1, `EBGaramond-OFL.txt` |

Sizes (see `package.json` and `src/c/clock.c`): LECO 108/40, Figtree 98/40, EB Garamond 108/44 px,
about 70–76 px tall digits on two lines and 28 px in the header.
