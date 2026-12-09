# Third-party code and data

| What | Where | License | Notes |
|---|---|---|---|
| OpenStreetMap data via Overpass API | `watchface/src/pkjs/osm.js` | ODbL | Fetched at runtime, not bundled. © OpenStreetMap contributors. |
| Open-Meteo forecast API | `watchface/src/pkjs/weather.js` | CC BY 4.0 (data) | Fetched at runtime. |
| Gemini API (user's own key) | `watchface/src/pkjs/agent.js` | Google terms | Request shape modelled on Billy's companionless client; no code copied. |
| GraphHopper Routing API (user's own key) | `watchface/src/pkjs/route.js` | GraphHopper terms | Fetched at runtime. |

No code is copied from TimeStyle (design reference only). The spring curve in `anim.c` is our own
(an exponentially damped cosine), written to feel like PebbleOS's "moook" motion; no PebbleOS code
is ported yet. If any is, keep its `SPDX` Apache-2.0 header and add it here.
