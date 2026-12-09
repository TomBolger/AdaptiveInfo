# Third-party code and data

| What | Where | License | Notes |
|---|---|---|---|
| OpenStreetMap data via Overpass API | `watchface/src/pkjs/osm.js` | ODbL | Fetched at runtime, not bundled. © OpenStreetMap contributors. |
| Open-Meteo forecast API | `watchface/src/pkjs/weather.js` | CC BY 4.0 (data) | Fetched at runtime. |
| Gemini API (user's own key) | `watchface/src/pkjs/agent.js` | Google terms | Request shape modelled on Billy's companionless client; no code copied. |
| PebbleOS timeline icons (16 × 25×25 SVG → PDC) | `watchface/icons/svg/Pebble_25x25_*.svg`, `watchface/resources/icons/` | Apache-2.0 (`watchface/icons/PebbleOS-LICENSE`) | Copied unchanged from PebbleOS `resources/normal/base/images/`, converted with PebbleOS's `tools/generate_pdcs`. |
| GraphHopper Routing API (user's own key) | `watchface/src/pkjs/route.js` | GraphHopper terms | Fetched at runtime. |

No code is copied from TimeStyle (design reference only). The rail and card shapes follow PebbleOS-NS's round timeline list and Weather app (the author's own firmware); the drawing code here is written fresh. The spring curve in `anim.c` is our own
(an exponentially damped cosine), written to feel like PebbleOS's "moook" motion; no PebbleOS code
is ported yet. If any is, keep its `SPDX` Apache-2.0 header and add it here.
