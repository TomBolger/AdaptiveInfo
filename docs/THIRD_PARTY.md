# Third-party code and data

| What | Where | License | Notes |
|---|---|---|---|
| OpenStreetMap data via Overpass API | `watchface/src/pkjs/osm.js` | ODbL | Fetched at runtime, not bundled. © OpenStreetMap contributors. |
| Open-Meteo forecast API | `watchface/src/pkjs/weather.js` | CC BY 4.0 (data) | Fetched at runtime. |
| Gemini API (user's own key) | `watchface/src/pkjs/agent.js` | Google terms | Request shape modelled on Billy's companionless client; no code copied. |
| PebbleOS timeline icons (24 × 25×25 SVG → PDC, including all nine weather conditions, tide, stocks, flight, birthday) | `watchface/icons/svg/Pebble_25x25_*.svg`, `watchface/resources/icons/` | Apache-2.0 (`watchface/icons/PebbleOS-LICENSE`) | Copied unchanged from PebbleOS `resources/normal/base/images/`, converted with PebbleOS's `tools/generate_pdcs`. |
| Clock fonts: Figtree, EB Garamond (digits only) | `watchface/tools/fontsrc/`, flattened into `watchface/resources/glyphs/` | SIL OFL 1.1 (licence files alongside) | From google/fonts. Shipped as vector outlines. |
| Clock font: LECO 1976 (digits only) | `watchface/tools/fontsrc/leco-*.ttf` (shipped as `resources/glyphs/leco-*.bin`) | **Unclear**: Pebble's system face, taken from TimeStyle's repo, which has no licence for it | Fine for personal use; resolve before an app store release. |
| TimeStyle sidebar icons (20 × 25×25 PDC: weather, sunrise/sunset, calendar page, battery, steps, sleep, distance) | `watchface/resources/timestyle/` | MIT (`watchface/resources/timestyle/LICENSE`) | Copied unchanged from TimeStyle's `resources/data/`. The rail widgets draw them recoloured, as TimeStyle does; the battery's level bar uses TimeStyle's proportions. |
| Moon drawing and phase (PebbleOS-NS `apps/system/weather/weather_moon.c`, from the Halcylune watchface) | `watchface/src/c/wx.c` (`moon_draw`), `watchface/src/pkjs/weather.js` (`moonElongation`) | Apache-2.0 | The author's own firmware. Ported: the drawing redone in integer maths, the phase (Meeus' main terms) moved to the phone. The night icons (the moon, or the moon behind the cloud icon) follow its Weather app's hourly dial. |
| Open-Meteo marine and air-quality APIs | `watchface/src/pkjs/fetchers.js` | CC BY 4.0 (data) | Fetched at runtime. |
| open.er-api.com exchange rates | `watchface/src/pkjs/fetchers.js` | ExchangeRate-API free terms (attribution) | Fetched at runtime, twice a day at most. |
| Nager.Date public holidays | `watchface/src/pkjs/fetchers.js` | MIT (service) | Fetched at runtime, once a day per country. |
| NOAA SWPC Kp forecast, USGS earthquakes, NWS alerts | `watchface/src/pkjs/fetchers.js` | US government, public domain | Fetched at runtime. |
| Wikipedia geosearch extracts | `watchface/src/pkjs/fetchers.js` | CC BY-SA 4.0 (text) | Fetched at runtime; one sentence shown with the article's title. |
| Sun position (sunrise equation), sun longitude (Meeus, *Astronomical Algorithms* ch. 25) | `watchface/src/pkjs/sky.js` | public formulas | Written here. |
| GraphHopper Routing API (user's own key) | `watchface/src/pkjs/route.js` | GraphHopper terms | Fetched at runtime. |

No code is copied from TimeStyle (its sidebar icons are, above): its settings (clock typeface and per-line weight, colours and presets, leading zero, sidebar widgets, status icons, disconnect and hourly buzzes, restful sleep) were reimplemented here. The rail and card shapes follow PebbleOS-NS's round timeline list and Weather app (the author's own firmware); the drawing code here is written fresh. The spring curve in `anim.c` is our own
(an exponentially damped cosine), written to feel like PebbleOS's "moook" motion; no PebbleOS code
is ported except the moon (above). If more is, keep its `SPDX` Apache-2.0 header and add it here.

## Gemini account link

`watchface/src/pkjs/mygemini.js` is ported from the author's own Billy (`GeminiAccountBridge.kt`,
`GeminiWebResponse.kt`, `MyGeminiCompanionTool.kt`). The request and reply layouts follow what
github.com/HanaokaYuzu/Gemini-API documents; no code from that project (AGPL-3.0) is copied.

## Map pictures

`watchface/src/pkjs/mapimage.js` and `staticmap.js` are ported from the author's own PebbleMaps
(`image.js`, `geo.js`, `google.js`). PNG inflate uses the npm package `tiny-inflate` (MIT), bundled
into the PBW. The pictures come from Google's Maps Static API with the user's own key.

## Turn-by-turn

`watchface/src/pkjs/nav.js`, `brief.js`, `navfmt.js`, `mgeo.js` and `navmap.js`, and in
`watchface/src/c/nav.c` the maneuver arrows (`maneuver_draw`), the position arrow (`draw_puck`) and
the navigation layout, are ported from the author's own PebbleMaps (`nav.js`, `brief.js`,
`format.js`, `geo.js`, `tiles.js`, `ui.c`, `win_nav.c`). Routes come from Google's Routes API (the
user's key) or the public OSRM demo server (router.project-osrm.org, OpenStreetMap data, ODbL).
`watchface/tests/fixtures/osrm-sf.json` is one OSRM answer, kept for tests.
