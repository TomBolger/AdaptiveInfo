# The layout lab

The lab checks what the face puts on the screen. It needs no watch and no one to watch it. It
has three parts:

1. **Measure.** The phone side measures each card before sending it
   (`src/pkjs/measure.js`). It uses the watch's own geometry, the glyph widths read out of the
   watch fonts (`src/pkjs/fontmetrics.js`, made by `lab/fonts.js`) and the watch's own line
   breaking. From that it knows whether every word of a card shows, is cut off, glides by, or is
   never drawn.
2. **Pack and write.** The packer (`src/pkjs/pack.js`) tries every card in every form at every
   size and spot, and keeps the arrangement where the most useful words read.
   - The forms are a card's full body, its one-row `line`, its value with its label, and its
     body with trailing parts left off.
   - The AI composer (`src/pkjs/composer.js`) writes those forms within budgets of characters.
     The budgets are measured from the fonts for the wearer's watch (`pack.budgets`).
   - The composer never picks pixel sizes.
3. **Check.** These tools run the pipeline on many made-up moments and draw the screens with
   the real watch code:
   - `scenarios.js` makes the moments;
   - `lint.js` is the critic;
   - `sim.js` runs everything;
   - the emulator draws the screens: `render.py` drives it, `build-render.sh` builds the face
     it runs, and `sheet.py` makes a contact sheet of the results.

## Running it

```bash
node lab/sim.js gabbro 3000          # 3000 screens through the pipeline, defects counted (~2 s)
node lab/sim.js emery 3000
```

```bash
lab/build-render.sh                  # once: the face with drawing traces and a stub phone side
lab/up.sh gabbro                     # boots the emulator and its phone simulator, detached
node lab/sim.js gabbro 3000 --render 9   # also draws the 9 worst and 9 random screens:
                                         # lab/out/sim-gabbro/sheet.png
node lab/check.js gabbro 40          # measure.js against what the watch really drew (must match)
```

`render.py` runs with the pebble tool's Python
(`~/.local/share/uv/tools/pebble-tool/bin/python`). It needs `PEBBLE_QEMU_PATH`, which it sets
itself to the SDK's `qemu-pebble`.

## What the critic flags

| Flag | What it means |
| --- | --- |
| `unreadable` | A card shows less than `pack.READABLE` of itself where it is. |
| `lost` | A card's body, value or label is cut off, glides by, or is never drawn. |
| `cramped` | A sentence sits in a column only a word or two wide. |
| `gap` | An empty row between cards, or empty cells while a card was left off. |
| `dup` | Two cards show the same value or the same words. |
| `untitled` | A card has a header with nothing in it. |
| `sendsoff` | A card sends you off to find something out. |
| `dropped` | A card the composer planned was left off while a less useful one is on. |

These are measured, so each one is a real defect on the screen.
