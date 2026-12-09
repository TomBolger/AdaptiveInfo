# Pin icons

`svg/` holds the source of every icon the face draws, all on the PebbleOS 25×25 timeline grid:

- `Pebble_25x25_*.svg`: PebbleOS's own timeline icons, copied unchanged from
  `resources/normal/base/images/` of PebbleOS (Apache-2.0).
- `AI_25x25_*.svg`: icons PebbleOS has no glyph for (mountain, briefcase, home, refresh, lift,
  spark, battery, wind, bolt), written by `derive.py` to the same rules: 2px black stroke over
  white fill, round joins and caps, circles as octagons, 1:1 and 1:2 slopes.

`../resources/icons/*.pdc` are generated from them with PebbleOS's own converter, and committed
so the build needs nothing extra. To regenerate, with a PebbleOS checkout and `svg.path` installed:

```
python3 icons/derive.py
icons/build.sh /path/to/PebbleOS
```
