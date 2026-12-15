# AdaptiveInfo — Plan

> Working document. Update the **Status**, **Decision log** and **Open questions** sections as we go.
> Last updated: 2026-12-09

## 0. Status (2026-12-09)

**v0.1 "one shot" build is in `watchface/`.** Builds a PBW for gabbro + emery; 15 JS unit tests pass;
all 8 demo scenes checked in the emulator on both platforms. CI (`.github/workflows/build.yml`) builds the PBW on every push.

Working: minute heartbeat → context engine (desk/run/walk/drive/ski/venue/sleep/home/idle, with
hysteresis) → card composer + 2×4 packer → diffed, animated layout on the watch (stretch-in, spring
move, zip-out with speed lines); vector maps from OSM (roads, pistes/lifts) in a 256² virtual square;
Open-Meteo weather; built-in calendar source; Overpass venues + opening hours; Gemini cards (BYO key,
daily budget, cache); GraphHopper run loops (BYO key); shake menu (refresh / dismiss·restore /
different cards → picker, with remembered corrections); settings page; demo mode.

Not yet: Tesla/Smartcar, Google OAuth (Gmail/Places), our own plugins, PebbleMaps raster maps, Liftie,
HR on Emery. Unverified on hardware: iOS heartbeat waking PKJS, calendar plugin in the real app,
config page messaging, accel tap sensitivity.

## 1. Vision

A PebbleOS watchface that looks like it shipped with the OS (Timeline + Weather app visual language, TimeStyle-level
customization) and **changes what it shows based on what you're doing**: meetings at your desk, live stats and a route
on a run, a map while driving, trail map + conditions on the mountain, hours + what to order at a restaurant.

An AI agent on the phone decides *what* matters; the watch decides *how* it looks and animates.

## 2. Principles

1. **BYO-API.** Built for one person, usable by anyone: every paid/keyed service uses the user's own key or account.
   Open source, free. (A hosted "no setup" subscription may come later — keep a clean *key provider* seam so a proxy
   can be swapped in without touching integrations.)
2. **No native phone app.** Everything phone-side runs as JavaScript inside the Pebble mobile app (PKJS + plugins).
   This is what makes iOS possible.
3. **No server we operate.** The only allowed exception is an optional, stateless, *user-deployed* relay for APIs the
   Pebble app can't call directly (pattern already used in `tesla-remote/relay/worker.js`).
4. **Rules detect, AI composes.** Context detection is deterministic and cheap (every heartbeat). The LLM is called on
   context change / stale content and picks cards + writes their content. It never does geometry.
5. **Always a watchface.** Time is always visible. The right rail/wheel is always visible.
6. **Pebble-native look and motion.** Timeline/Weather app layout, PDC icons, Leco time, moook-style animation.
7. **Gabbro (Pebble Round 2) first**, Emery (Pebble Time 2) second. Design both from the start.
8. **Steal, don't depend.** Copy code from Billy, PebbleMaps, tesla-remote and PebbleOS — with provenance and
   licenses recorded in `docs/THIRD_PARTY.md`. No cross-repo runtime dependencies.
   **TimeStyle is a design reference only** — we take its look and ideas, not its code.

## 3. Platform facts & hard limits

### What we have
| Thing | Fact |
|---|---|
| Gabbro | Pebble Round 2, 260×260 round, 64 colors, touch (watchapps only), mic, **no heart-rate sensor** |
| Emery | Pebble Time 2, 200×228 rect, 64 colors, touch (watchapps only), HRM, speaker, mic |
| App memory | 64 KiB RAM; binary up to 128 KiB on emery/gabbro (SDK 4.33+) |
| PKJS | Phone-side JS; runs while the face is active. Android = hidden WebView. iOS = JavaScriptCore: XHR, WebSocket, timers, localStorage, geolocation only — **no fetch, no Blob** |
| iOS suspension | Pebble app is suspended when backgrounded with no Bluetooth activity pending; timers don't fire |
| Plugins | Headless phone JS bundled in a .pbw; *sources* (data) + *actions*; `Pebble.oauth`, `secureStorage`, `fetch` to declared hosts, `fileSystem`; built-in sources `calendar/event`, `weather/location` (+ Android-only music, notifications). Run only when subscribed/invoked; no schedules or triggers. SDK 4.44+, Pebble app 2.0+ |
| Permissions | Declared in `package.json` `pebble.usesPermissions` (Location, Internet w/ domains, Calendar, Health, …) |
| AppMessage | Flat keys only (no nested objects); byte arrays OK; inbox size via `app_message_inbox_size_maximum()` |

### Hard limits (cannot do, design around)
| # | Cannot | Consequence / workaround |
|---|---|---|
| L1 | Buttons or touch on a watchface | Shake menu (§8) + settings page |
| L2 | Phone wakes itself (geofence, push, timers on iOS) | **Watch-driven heartbeat every minute** wakes PKJS; reaction latency ≤ ~60 s + GPS fix |
| L3 | Phone activity recognition (driving/walking) | GPS speed + watch Health/motion; vehicle APIs confirm driving |
| L4 | Wi-Fi SSID, car Bluetooth, CarPlay/Android Auto, phone sensors | Saved places by GPS; speed |
| L5 | Run while another watchapp is open / watch disconnected | Resume when the face returns; show cached layout |
| L6 | Heart rate on Gabbro (no sensor); BLE accessories from JS | HR cards are Emery-only; pace/effort from motion on Gabbro |
| L7 | Apple Health, Health Connect, Reminders, Find My, Wallet, iMessage | Cloud services only (see §7) |
| L8 | Notification contents on iOS | Android-only enrichments (delivery ETAs, Maps nav notification) |
| L9 | Driving destination without a vehicle API | Tesla gives it; otherwise infer from calendar locations/habits; Android: Maps nav notification |
| L10 | On-device or Pebble-provided LLM | BYO cloud LLM key; **no signal ⇒ no AI**, cached + rule-built layouts only |
| L11 | Receive streams/webhooks (e.g. Tesla Fleet Telemetry) | Poll on heartbeat, per-integration rate limits |
| L12 | Background compute outside the heartbeat wake window | All work fits in a wake; length of iOS window is spike S1 |

## 4. Architecture

```
┌─ WATCH  (C watchface) ─────────────────────────────────────────────────────────────┐
│ tick (1/min) → HEARTBEAT {seq, steps Δ, active min, HealthActivity bits,            │
│                motion level, battery, pending user events, layout hash}             │
│ Layout engine: rail/wheel + stage grid + card renderers + map renderer              │
│ Animator: diff old→new layout → move (stretch/snap), enter, exit (zip), refresh     │
│ Shake menu state machine (accel tap service)                                        │
└───────────────────────────────▲───────────────────────────────┬─────────────────────┘
                   AppMessage    │ LAYOUT / CARD_DATA / MAP / MENU │ HEARTBEAT / EVENTS
┌───────────────────────────────┴───────────────────────────────▼─────────────────────┐
│ PKJS ORCHESTRATOR                                                                    │
│  signals/   GPS fix (every beat when moving, sparse when still), speed/heading from │
│             fix deltas, watch health/motion, time, calendar, weather                 │
│  context/   rules state machine: confidence, hysteresis, top-3 alternatives          │
│  agent/     on context change / stale / user refresh: LLM → card list (JSON schema)  │
│  compose/   deterministic packer: card list → stage grid placements                  │
│  protocol/  pack, diff, chunk, retry (port Billy message_queue / PebbleMaps comm)    │
│  memory/    corrections + preferences (localStorage), daily LLM budget (Billy quota) │
├──────────────────────────────────────────────────────────────────────────────────────┤
│ PLUGINS (bundled in the face .pbw; also publishable standalone)                      │
│  built-in: calendar/event, weather/location                                          │
│  ours:     places · maps · vehicle(tesla, smartcar) · ski · route · google · …       │
└──────────────────────────────────────────────────────────────────────────────────────┘
  Settings: bundled config page (Clay, like Billy/PebbleMaps) + per-plugin settings pages
  Optional: user-deployed stateless relay (CORS) — only for APIs that need it
```

### Heartbeat
- Watch sends one every minute (tick handler). It doubles as the phone's scheduler and as the watch→phone health feed.
- PKJS on each beat: update signals → run context rules → maybe call agent → send diffs. Cheap path must finish fast.
- GPS policy: fix every beat when watch motion/speed says moving or a moving context is active; every ~10 min when
  still; none during sleep.

### Context engine (rules)
Contexts (v1): `home` (default), `desk`, `commute`, `driving`, `run`, `walk`, `ski`, `venue` (restaurant/bar/shop),
`travel` (airport), `sleep`.
Each context = entry conditions + exit conditions + min dwell (hysteresis) + confidence. Engine outputs
`{context, confidence, alternatives[3], place_candidates[]}`. Alternatives power "Get different cards?" (§8).

### Agent
- Provider adapter; **Gemini first** (port `Billy/app/src/pkjs/agent/gemini.js`, companionless path). Others later.
- Input: a compact *context packet* (context + alternatives, place candidates, time, next calendar items, weather,
  health, vehicle, user memory/corrections, enabled card types).
- Output: strict JSON (structured output): `{context, cards: [{type, size_pref, priority, ttl, data}], notes}`.
  Validated against the card catalog; invalid ⇒ rule-built fallback layout.
- Web grounding (mountain news, menus, venue tips) via the provider's search tool.
- Called on: context change, card TTL expiry, user "refresh". Hard daily budget in settings.
- Never chooses positions — `compose/` packs cards into the grid.

### Message protocol (draft, versioned)
| Dir | Message | Contents |
|---|---|---|
| W→P | `HB` | seq, health deltas, activity bits, motion bucket, battery, layout hash |
| W→P | `EVT` | menu result: refresh / dismiss_all / restore / wrong_context(choice) |
| P→W | `LAYOUT` | ver, context id, context icon, cards[]: id, type, size, col, row, icon (byte array) |
| P→W | `CARD` | card id + typed TLV fields |
| P→W | `MAP` | card id, chunk idx/total, raster tile *or* polyline payload |
| P→W | `MENU` | picker candidates (label + icon) for "different cards" |
| P→W | `CFG` | theme/settings |
Only changed cards are sent; the watch animates the diff.

## 5. Visual design

**References:** PebbleOS Timeline (middle page), Weather app, Health cards, TimeStyle. In the PebbleOS source:
`applib/ui/animation_interpolate.c` (moook curves), `apps/system/weather/*`, `apps/system/timeline/animations.c`,
`popups/timeline/peek.c`, `apps/system/health/card_view.c`.

### Anatomy
- **Rail (right, always visible).**
  - Emery: shaded vertical band (~36 px), theme color, like the Timeline icon column.
  - Gabbro: **orbital wheel** — an arc band hugging the right edge; icons sit on the orbit.
  - Holds: context icon + one PDC icon per visible card (ordered like the cards). Idle: user-chosen complications
    (battery, weather glyph, steps ring, next-event dot).
  - In fullscreen mode the time moves *into* the rail (small Leco).
- **Stage (left of the rail).**
  - Idle: big **Leco** time left of the rail, date beneath (TimeStyle/Timeline feel).
  - With cards: time compacts into a header band; cards fill the grid below.
  - Fullscreen: one card owns the stage; time lives in the rail.
- **Icons:** PDC vector icons (Pebble timeline/weather style) — crisp at both resolutions, and animatable.
- **Fonts:** system Leco for time (check the largest size available on gabbro/emery), Gothic for text.

### Stage grid & card sizes
Card area = **2 columns × 4 rows** (below the compact-time header). Round: each row's usable width comes from the
circle chord; renderers get a per-card safe rect.

| Size | Units (c×r) | Use |
|---|---|---|
| `S` row | 2×1 | single line: next meeting, hours, ETA |
| `M` | 2×2 | two-line stats, forecast strip |
| `L` | 2×3 | agenda, run dashboard |
| `Q` quadrant | 1×2 | one metric with icon |
| `T` tile | 1×1 | tiny metric |
| `V3` / `V4` strip | 1×3 / 1×4 | vertical lists: lifts, departures |
| `FULL` | whole stage | map, trail map, big content — rail stays |

### Motion (the Pebble feel)
- **Move** (card stays, changes slot/size): stretch along the motion axis → snap → overshoot → settle (moook).
- **Enter:** slide in from the edge with overshoot.
- **Exit / dismiss:** zip off with speed lines (motion-blur streaks), ~150 ms.
- **Refresh in place:** content slides/flips to the new value; the frame stays put.
- **Rail:** icons orbit along the arc (gabbro) / slide in the column (emery) to match the cards.
- Durations ~150–350 ms; animate only on change; `reduced motion` setting.
- Use PebbleOS moook curves (`pebble/applib/ui/animation_interpolate.c`: `interpolate_moook_in/out/soft/custom`).
  Port them if the SDK doesn't expose them. PebbleOS is Apache-2.0: keep the SPDX header on ported files and list
  them in `docs/THIRD_PARTY.md`.

### Customization (settings, TimeStyle-style)
Theme (background, time, rail colors; presets), time size, 12/24 h, leading zero, date format, rail idle complications,
home cards (what shows with no context), enabled contexts, max cards on screen, animation level, quiet hours,
shake sensitivity, units, language. Integration setup lives in the plugins' own settings pages.

### Fullscreen maps
- Driving / place: reuse **PebbleMaps**' pipeline (Google Static Maps PNG → decode/dither in PKJS → chunked tiles;
  BYO Google Maps key).
- Ski / run / hike: OSM vectors (OpenSkiMap runs + lifts, trails) drawn on the watch — no key needed.
- Memory: fullscreen frees other cards; budget the map buffer within 64 KiB (spike S7).

## 6. Card catalog (draft)
| Card | Sizes | Data source |
|---|---|---|
| Next event | S, M | calendar/event |
| Agenda | L, V4 | calendar/event |
| Countdown | S, T | calendar / travel / boarding |
| Weather now | T, Q | weather/location |
| Hourly weather | S, M, L | Open-Meteo (PebbleOS-NS Weather app icons, moon phase) |
| Activity | T, Q, S, M | watch Health |
| Run dashboard | L, FULL | Health + GPS (+HR on Emery) |
| Route map | FULL | route plugin + maps |
| Drive map | FULL | maps plugin (PebbleMaps pipeline) |
| Vehicle | S, M | Tesla / Smartcar |
| Ski conditions | M | Open-Meteo snow, avalanche |
| Lift status | V3, V4, L | Liftie |
| Trail map | FULL | OpenSkiMap |
| Venue hours | S | Places / OSM opening_hours |
| Order ideas | M, L | Places reviews + LLM |
| Transit departures | M, V3 | GTFS-rt / Transitland |
| Text card | S, M, L | LLM (title + body + icon) |
| Alert | S | any (priority) |

## 7. Integrations

**Tiers:** (1) built-in plugin sources — zero setup; (2) OAuth plugins; (3) paste-your-key plugins;
(4) generic escape hatches. Each integration is its own plugin where it makes sense.

| Context | Integrations |
|---|---|
| Work | phone calendar (built-in), Microsoft Graph, Google Workspace, Slack, GitHub/Linear/Jira |
| Tasks | Todoist, TickTick, Notion, Google Tasks |
| Driving | Tesla Fleet API (port `tesla-remote`), Smartcar (~40 brands), Open Charge Map / NREL |
| Transit | Transitland / GTFS-rt, Google Routes (transit) |
| Fitness | watch Health; Oura, Whoop, Withings, Polar (Strava: AI-use terms forbid; Garmin: partner-only) |
| Run/hike | GraphHopper round-trip, OSM trails (Overpass) |
| Ski | OpenSkiMap, Liftie, avalanche.org, Open-Meteo snow |
| Golf | OSM golf features (distance to green) |
| Venues | Google Places (BYO key, port PebbleMaps), Foursquare, OSM `opening_hours` (free) |
| Travel | flight status (AeroAPI/AeroDataBox), email parsing |
| Packages | 17TRACK/AfterShip, email parsing |
| Home | Home Assistant, SmartThings, Hue, Nest |
| Environment | Open-Meteo, NWS alerts, OpenAQ/AirNow, pollen, NOAA tides, local sun/moon math |
| Sports/markets | TheSportsDB/API-Sports, Finnhub |
| Music | built-in now playing (Android), Last.fm |
| Generic | ICS URLs, RSS, custom JSON URL card, provider web search, (later) user MCP servers |

**Known gotchas**
- Pebble app blocks some direct API calls (CORS — seen with Tesla) ⇒ BYO stateless relay; check if plugin `fetch` avoids it (S2).
- Google OAuth without a native app: test `Pebble.oauth` in plugins (S2). Billy currently does OAuth in its Android companion.
- Google sensitive scopes (Gmail) need verification for strangers; testing-mode refresh tokens expire in 7 days.

v1 integration set: calendar + weather (built-in), watch Health, Open-Meteo, OSM/Overpass, OpenSkiMap + Liftie,
Google Places + Static Maps (BYO key), Tesla (BYO dev app), Gemini (BYO key).

## 8. Interaction: the shake menu

Only input = accelerometer tap/shake (to verify on gabbro: S5).

**Model:** a one-at-a-time prompt list. *Shake = yes. Wait = no (advance).* After the last prompt the menu closes.
Doing nothing is always safe.

```
IDLE --shake--> WAKE (backlight; "Shake for menu" small at the bottom, 4 s)  wait → IDLE
WAKE --shake--> cards up?  PROMPT "New cards?"    shake → refresh + new agent picks, close
                                                  wait  → PROMPT "Dismiss cards?"
                           PROMPT "Dismiss cards?" shake → clear until a new reason, close
                                                  wait  → close
                no cards?  PROMPT "Show cards?"    shake → show everything for now, close
                                                  wait  → close
(each prompt: 700 ms arming, then 3 s with the ring round the pop-up draining)
```
The pop-up is a big circle (round) or rounded rectangle (rect) over the middle of the face, its
timer ring round it; a band of the face stays visible round the edge.

**Accidental-shake protection**
- Taps within ~400 ms merge into one shake (brushing snow off = one event).
- Every prompt has an arming delay before a shake counts.
- The first shake only wakes the face (it's also the backlight gesture); the first prompt is harmless (new cards).
- Dismiss is reversible and auto-restores on the next context change.
- High-motion contexts (ski, run): opening the menu needs two shakes within ~1.5 s (setting).
- Short vibe on selection (OS now filters self-vibration from tap events).

**Feedback loop:** "Different cards?" picks are logged as corrections (e.g. "at this spot, not business X") and
fed into the agent's memory; dismissals adjust card ranking. Reviewable/clearable in settings.

## 9. Repo layout (proposed)
```
plan.md
watchface/            Pebble project: package.json, resources/, src/c/, src/pkjs/
  src/c/              main, rail, timeview, stage, cards/, anim/, shake_menu, comm
  src/pkjs/           signals/, context/, agent/, compose/, protocol/, memory/, settings/
plugins/<name>/       our plugins
relay/                optional BYO stateless CORS relay (Cloudflare Worker template)
tools/                trace replay harness (Node), mock servers, asset builders
docs/                 config/setup pages (GitHub Pages), THIRD_PARTY.md, design notes
```
Context engine, agent and composer are plain JS modules, testable in Node with recorded heartbeat traces
(PKJS keeps a ring buffer of beats that can be exported) — test a ski day without a mountain.

## 10. Spikes (de-risk before features)
- [ ] **S1 iOS heartbeat:** does a watch message reliably wake suspended PKJS every minute? Does `getCurrentPosition`
      work then? How long is the wake window? (Android too.)
- [ ] **S2 Plugins:** bundle a plugin with the face; subscribe from PKJS; `Pebble.oauth` with Google; does plugin
      `fetch` avoid the CORS block?
- [ ] **S3 LLM on iOS JSC:** Gemini via XHR, structured output, latency, behavior if suspended mid-request.
- [ ] **S4 AppMessage on gabbro:** inbox max, throughput for a layout + a fullscreen map.
- [ ] **S5 Shake:** accel tap service in a watchface on gabbro; false positives walking/typing/ski-like motion.
- [ ] **S6 Look:** moook curves in SDK vs port; largest Leco on gabbro/emery; PDC icon sources.
- [ ] **S7 Memory:** fullscreen map + rail + time within 64 KiB.

## 11. Milestones
- [ ] **M0** Spikes S1–S7.
- [ ] **M1** Static face: Leco time + rail/wheel + settings/themes (gabbro).
- [ ] **M2** Card system: grid, sizes, renderers for 6 cards, animator; phone sends mock layouts (scenario mode).
- [ ] **M3** Shake menu.
- [ ] **M4** Context engine (home, desk, run, driving) + calendar/weather/Health; trace replay harness.
- [ ] **M5** Agent (Gemini) + text cards + memory/corrections + budget.
- [ ] **M6** Maps: port PebbleMaps pipeline (drive), vector renderer (run route).
- [ ] **M7** Ski, venue, vehicle plugins.
- [ ] **M8** Emery layout.
- [ ] **M9** Publish face + plugins.

## 12. Open questions
- localStorage size limit; plugin `fileSystem` limits (for caching ski maps).
- Can a watchface read plugin data on the watch directly, or only via PKJS? (Plan assumes via PKJS.)
- Which LLM providers to support beyond Gemini, and when.

## 13. Reference code to steal from
| From | What |
|---|---|
| `TomBolger/Billy` `app/src/pkjs/` | companionless agent (gemini.js, prompt.js, watch_tools, osm_map_tool, weather_tool), message_queue, image_transfer, quota, Clay config |
| `TomBolger/PebbleMaps` | Static Maps decode/dither/tiles, tilestore, comm queue, Places/Routes clients, mock Google server, tests |
| `TomBolger/tesla-remote` | Fleet API + signing in PKJS, setup page flow, stateless relay, gabbro art |
| TimeStyle | *look and ideas only, no code*: settings model, sidebar widget ideas, round layout |
| PebbleOS (Apache-2.0) | moook curves, weather/timeline/health animations, icon style |

## 14. Decision log
| Date | Decision |
- 2026-12-10 — **Driving view = PebbleMaps' turn-by-turn, the driving parts only.** Ported: `nav.js` (buildRoute, Navigator: snap to the route, step, time left, "then" chip, buzz at 450 m and 80 m, reroute after 3 off-route fixes 15 s apart, arrival within 35 m), `brief.js` (short instructions), `format.js`, `geo.js`, the tile cut-and-rotate from `tiles.js`, and on the watch `maneuver_draw`, `draw_puck` and win_nav's banner/then-chip/bottom-bar layout. Dropped: transit, walking, voice, search, place pages, the watch-side map scrolling (`mapdata.c`). Instead the phone sends a heading-up 240×240 (Emery 200×228) 4-bit picture with you low in it, and each NAV message says where you are on the picture, so the watch slides it; a new picture goes when you've used up 40% of it, turned 25°, or the zoom changes with speed (16/15/14). The watch double-buffers it (~58 KB of the 128 KB heap on Gabbro; if that fails it drops the old one first). Without a key the map is OpenStreetMap roads turned heading-up (`maps.encode` with a heading), and OSRM's steps are converted to the Routes API's shape so the same navigator runs. The watchface's other drawing (rail, clock, cards) steps aside while the nav card shows; the clock is in the bottom bar.

- 2026-12-10 — **Can the watch follow Google Maps' own route? No.** Nothing exposes it: the Routes API is stateless; the Gemini web app can't see a navigation in progress; and the Pebble app's notification source drops ongoing notifications (libpebble3 `NotificationsPlugin`: `if (isOngoing || isGroupSummary) return null`), which is where Maps' turn-by-turn lives. So the face computes its own route to the destination it believes in. **Tesla:** the Fleet API's `vehicle_data` → `drive_state` carries `active_route_destination`, `active_route_latitude/longitude`, `active_route_minutes_to_arrival`, `active_route_miles_to_arrival`, `active_route_traffic_minutes_delay` while the car's own navigation runs (not turn steps). That is the one real "what route am I on" signal; planned: when linked, it becomes the drive's destination (and its ETA is shown), with our Routes/OSRM steps for the turns. Needs a Tesla developer app + OAuth, ported from tesla-remote.

- 2026-12-10 — **Picked for you (the feed).** Who decides what's on the face: rules pick the context (`context.js`), code picks cards per context (`compose.js`); before this, the only model calls were the desk planner (one trip + one insight), venues and skiing, on `gemini-3.1-flash-lite`, and idle/home/walk had nothing. Now `feed.js` asks the strongest brain available for 4 cards when nothing else needs the screen: the user's own Gemini account (signed in: saved info, past chats, Gmail, Keep, Maps places, web), else the API key with Google Search and *About you*. Every 50 min, 15 after a failure; 2 shown at a time, a different pair every 10 min; recently shown titles are passed back so it picks new things; cards carry an optional "until". An MCP server was considered and rejected: MCP is a way to hand tools to a model, not a smarter model, and it would need a server to host (against no-server). The win is giving the model better inputs (the Gemini account) and a contract that always yields something.

- 2026-12-10 — **No more cut-off cards.** After packing, cards whose text doesn't fit grow into empty cells next to them (S→M→L, T→Q/S, Q→M/V3, V3→L/V4), most cut-off first; cards that already fit don't grow. What still doesn't fit scrolls on the watch: a line every 2.2 s to the end, a pause, back to the top; one-line bodies a word at a time. A pass runs when the cards change and every other minute, not continuously (battery). Card bodies go from 127 to 255 characters.

- 2026-12-10 — **Clock like TimeStyle's:** the two lines are right-aligned against the rail (or centred), hours over minutes at ~86 px, with AM/PM small at the left on the gap; 12h, 24h or the watch's setting. Bitmap fonts can't go that big (512-byte glyph cap), so the digits are vector outlines (`tools/glyphs.py` → `resources/glyphs/*.bin`) filled with antialiased `gpath`. Rail widgets are fitted to the lens of the mandorla at their row, shrinking the face, then clipping off the glass edge rather than into the face.

- 2026-12-10 — **Shake menu:** a pop-up over everything (it ignores the card layout) in the face's opposite colour with a 5px accent border, 28px text and a 44px icon. The timer is the whole bezel: a 10px ring in a colour of its own (yellow, or blue on yellow faces), outlined, draining once round the circle over the prompt's 3 s at ~30 fps. Emery runs it round the screen edge.

- 2026-12-10 — **Trip map picture from PebbleMaps:** with a Maps key, the trip card shows a Google Maps Static API picture (PebbleMaps' light/dark styles) fitted to the route (PebbleMaps' `fitBounds`), the route drawn on it as one path per traffic stretch, small start/end markers (superseded 2026-12-11: fitted to the box the watch picks, the route drawn by the watch). The phone decodes the PNG (PebbleMaps' `decodePNG`, `tiny-inflate`) and maps it onto a fixed 16-colour palette per style (PebbleMaps' palettes, with traffic green and yellow added), packs it 4-bit and sends it in 1000-byte chunks (`CMD_IMG`); the watch builds a `GBitmapFormat4BitPalette` (about 9 KB on Gabbro at 208×88, 6.5 KB on Emery at 156×84), keeps the old picture until the new one is complete, and draws it under the card mask and pills. Fetched with each route refresh (every 5–15 min while a trip is up). Without a key, or if the Static API refuses, the drawn vector route stays.

- 2026-12-10 — **Your Gemini account, no companion:** Billy's `ask_my_gemini` ported to PKJS (`mygemini.js`). Billy drives gemini.google.com in a hidden signed-in WebView; PKJS can't host one, but the Core Pebble app runs PKJS's XMLHttpRequest in native code (libpebble3 `XMLHTTPRequestManager`, ktor/OkHttp on Android, Darwin on iOS): no CORS, request headers including `Cookie` sent as given, `Set-Cookie` readable. So the face makes the website's own requests directly: GET `/app` for `SNlM0e`/`cfb2h`/`FdrFJe`, `otAQ7b` to pick the Flash model, `StreamGenerate` with Billy's 81-slot payload, Billy's reply parser, `RotateCookies` every 10 min to keep `__Secure-1PSIDTS` fresh. What PKJS can't do is Google's sign-in, so the user pastes cookies from a desktop session (Application → Cookies values, or Copy as cURL in bash or cmd format, or a JSON export); a private window that is then closed keeps another browser from refreshing the session under the face, but a normal tab works. Kept from Billy: a new chat per question, "(Brief answer, it's for my smartwatch.)", "Use my Home and Work places saved in Google Maps" on trip questions, one retry with fresh tokens, three failures or a sign-out mark it *needs attention*, no silent fallback (a failure becomes the desk insight card), the last raw reply viewable in settings. The planner declares it as a tool and may call it once per plan. Pictures are parsed and ranked but not yet sent to the watch. Untested against the live site from here (no account); iOS untested.

- 2026-12-10 — **Desk planner:** the planner (your Gemini key) gets the time, rest-of-today and tomorrow's events (shift-long blocks dropped), saved places, work hours, weather and your "About you" text, and returns at most one trip (`to`, `leave`) and one insight. Code, not the model, geocodes the place (Google Geocoding with your Maps key, else Photon), fetches the route (Google Routes with traffic, else OSRM) and the hourly forecast. Cards: *No meetings left · clear until 5pm*, the route overview map (green/yellow/red by traffic, start dot, end target, ETA pill) and the weather for the hour you're out. Refreshed every 15 min, every 5 within 40 min of leaving; hidden once you're there or 20 min after leaving time. Honest limit: an API key carries none of the Gemini app's or Google's knowledge of you; a Google OAuth path (Gmail, Tasks) would need a companion, as Billy's Android app does.

- 2026-12-09 — **Main screen, TimeStyle's options:** with no cards the time is two lines (hours over minutes), in LECO 1976, Figtree (stand-in for Avenir, which is commercial) or EB Garamond, bold or light per line, any palette colour per line, on any background; the header line with cards uses the same face and colours. TimeStyle's sidebar becomes three rail widgets (weather, high/low, battery, date, steps, sleep, distance, week, world clock, sunrise/sunset, rain chance, UV). Kept: leading zero, colour presets, status icons, disconnect buzz, hourly/half-hourly chime, restful sleep. Dropped as redundant here: sidebar side/width, bottom bar, languages, seconds, beats, large-font mode. Settings stay on the bundled page rather than Clay, because the page talks to the phone JS live (Here buttons, key test, trace).

- 2026-12-09 — **Look, round:** the rail is PebbleOS-NS's round-timeline circle: R=130, hanging 60px into the glass on the midline (a mandorla), no arrow notch; pin icons orbit its centre 17px inside its edge. **Cards** take the Weather app's shapes: 2px outline over the background, outer side an arc concentric with the glass (4px in), rail side an arc concentric with the rail (4px gap), straight top and bottom, text fitted row by row; icon discs and the dotted rule from Weather. **Rect (Emery)** keeps a straight bar (the mandorla is a round-only shape) with Weather's 8px-corner rect cards. **Icons** are PebbleOS's 25×25 timeline icons as PDC, plus 9 drawn to the same rules.

|---|---|
| 2026-12-09 | New repo (not a fork). TimeStyle/PebbleOS are visual + code references only. |
| 2026-12-09 | No native companion app; PKJS + plugins only (iOS + Android). |
| 2026-12-09 | BYO-API everywhere; no operated server; optional user-deployed stateless relay. |
| 2026-12-09 | Gabbro first, then Emery. |
| 2026-12-09 | Watch-driven 1-minute heartbeat is the scheduler. |
| 2026-12-09 | Rules detect context; LLM composes cards; deterministic packer places them. |
| 2026-12-09 | Shake menu (shake = yes, wait = no) is the only interaction. |
| 2026-12-09 | Gabbro has no heart-rate sensor: HR cards are Emery-only. |
| 2026-12-09 | TimeStyle: copy the look, write our own code. PebbleOS code may be ported (Apache-2.0, keep headers). |
| 2026-12-10 | Gemini link: swap __Secure-1PSIDTS every 9 min from the beat; only a sign-out asks for fresh cookies (slow answers retry); recommend Firefox cookies because Chrome on Windows/Mac binds Google sign-ins to the device (DBSC); feed falls back to the API key while the link is broken. |
| 2026-12-10 | The agent checks in (hybrid): rules every minute, the agent at your interval (default 30 min) nudges the rules (±5 on the face's own card types, for up to 3 intervals) and builds generic cards from parts (title, body, icon, rows, optional place → Google Places photo/stars/distance; from/until/where). Fixed idea.* types removed; the agent names topics, and dismiss/hide counts per topic go back to it. Who: your Gemini account or an API key, model listed live. Watch: KIND_RICH with a second picture slot for the photo banner, drawn stars. |
| 2026-12-10 | Text glides (px scrolling with pauses at both ends, clipped via a frame-buffer copy); icons only on the rail, level with their cards; shake menu Refresh → Different cards → Dismiss as a centred pop-up; "None of these" dropped; no street addresses on cards; feed tuned to the person and the moment (news last), today only; bouncing dots while the agent works. |
| 2026-12-10 | Shake: the first only wakes (backlight); the menu is New cards? → Dismiss cards?, or Show cards? with none. Refresh and the context picker ("Different cards?") are gone. Dismissal is kept on the phone until a new kind of card or a new context. Rail icons sit on the line from the rail circle's centre to the middle of their card's right edge. |
| 2026-12-10 | Cards carry a usefulness score (0-10) instead of a fixed priority; the agent scores its own picks and gives each a type, and the face never shows two of a type. Weather scores 5 (up to 8 with rain coming, extreme temperatures, or in the morning). Main screen with nothing at 6 or more: the calm layout (one card at the bottom, a bigger one-line clock, rail widgets kept). |
| 2026-12-10 | Weather card is the PebbleOS-NS Weather app's hourly view: PebbleOS's weather icons on condition-coloured discs, the moon in its phase on clear nights (ported weather_moon.c), a temperature per hour; as many hours as fit. Gliding text gets the width of the narrowest row it actually crosses, drawn from each row's own left edge. |
| 2026-12-10 | Signals: the face proposes cards by itself (signals.js), each scored, from free no-key services fetched only when they could matter (fetchers.js) and from what the phone can compute (sky.js, countries.js). Personal ideas (packages, bills, games) stay with the agent. The list of ideas, built and not: docs/card-ideas.md. |
| 2026-12-10 | ChatGPT and Claude: the agent (agent.js) speaks three APIs with your own key: OpenAI Responses (`gpt-6.2-sol`, low reasoning effort, `web_search`, function calls), Anthropic Messages (`claude-opus-5-5`, low effort, `web_search_20260318`, tool use, server-side refusal fallbacks, a paused search turn sent back) and Gemini as before. The planner's conversation stays in Gemini's format; each provider's own reply rides along and goes back unchanged on the next turn (Claude's thinking blocks, OpenAI's reasoning items). *Which AI writes your cards* picks one; Automatic takes the first key added. Errors show the provider's own message. Why not the apps' plugins: ChatGPT apps/connectors and Claude connectors are MCP servers the app calls, which needs a hosted server, and ChatGPT's website is closed to scripts (proof-of-work checks, and against its terms), so there is no cookie link like Gemini's. Instead *About you* (now 4000 characters) has a ready prompt to paste into ChatGPT, whose answer brings over what it remembers. |
| 2026-12-10 | Driving is a full-screen card: drawn edge to edge, then trimmed to the card's shape (ui_card_frame: the background outside, the outline on top), so it has the cards' outline and margins and runs top to bottom. The rail is always the top layer. Any full-screen card's rail time is your typeface and weights (the vector digits), hours over minutes; driving puts it mid-rail with your first two widgets above and below, drawn as on the idle rail. Rect full cards keep the cards' margins and stop short of the bar. |
| 2026-12-10 | Rail widgets are laid out as units: each part (icon, calendar page, label) by the rows it actually inks (the icons' drawn extent, not their 25px boxes), glued 3px apart, and the whole widget centred once on the rail's room at the rows it spans. Driving places the two widgets by their real height, a clear gap from the time. |
| 2026-12-10 | Driving destinations (trips.js): never the place you set off from (the calendar event you're leaving included), direction only after 1.5 km and only toward a place you're closing on, two close candidates = no guess; a guess goes once you're 1.2 km past your closest approach or after 3 reroutes in 8 minutes, and isn't guessed again that trip. Where drives end is learnt (clusters of 200 m with the hours and days you arrive). No guess: map only. |
| 2026-12-10 | The agent you talk to (talk.js, chats.js, notes.js). Shake menu: *New cards?* stays first; *Chat with the agent?* next (first over driving, with *Stop directions?*). EVT_MENU on opening lets the phone ask a quick model (Claude `claude-haiku-5-5`, thinking disabled; OpenAI quick model optional; else the main model) for a whole yes/no tree in one call, ≤3 questions on any path, actions at the nodes (go, hide, less/more, remember, newCards); 9 s deadline then the rules' tree; CMD_ASK carries each question (qText/qId/qIcon) or the last word (qSay); EVT_ANSWER = qId·2+yes. Bouncing dots in the pop-up while waiting. Settings: a chat at the top (function tools: set_card_score, remember, forget, hide_card, set_destination, add_place, refresh_cards, set_setting on a whitelist), history of every conversation, the notes it keeps. Dictation is wired (PBL_MICROPHONE, opt-in) but the SDK may refuse it on a watchface. Fixed: the menu read the watch's millisecond clock stepping back as 49 days and skipped prompts. |
| 2026-12-11 | The trip card lays its words out around the route's shape (draw_trip in ui.c). The phone sends the route filling the 256 square; the watch tries the words as one-line pills (where/when on top, how long/traffic below) and as two-line boxes down the left, and for each searches boxes beside or between them (every 3 rows top and bottom, since on round a shorter box is often wider) for the one that draws the route biggest, its ends kept a marker's radius clear. East-west routes take the band between pills; north-south ones the tall space right of them; square ones usually the two-line boxes. The watch draws the route and its ends itself and tells the phone the box (EVT_AREA: the box in the card, and the card's size; kept in localStorage); the Google picture is the card's whole size, centred so the route's extent lands on that box, at a fractional zoom (the next whole zoom in, shrunk nearest-neighbour by 1-2x), with no path or markers. The watch shows it only when its id (a hash of the box and card size, computed on both sides) matches the box it drew. The leave time drops its am/pm on this card. Header: the date shows two-letter weekdays and tries a 15px page before dropping the weekday; the battery falls back to "87", then the bar alone, where "87%" doesn't fit (Time 2). |
| 2026-12-11 | At the desk your calendar is one card (calendarCard): the next event alone, or with more to come the next one's countdown over a list of them all (two in two rows, up to four in three), shown beside the trip card too; the separate "Later today" card is gone. Network: a request that gets no answer at all says how long it took and any status the phone saw, and is tried once more after 1.5 s (GETs, and the stateless AI and Routes POSTs). Settings has "Test connections": google.com, the OSRM router, each AI key's models list, Maps Static and Routes, each with its time and the service's own error, keys cut out. |
| 2026-12-11 | The calendar card leaves out the event the trip card is taking you to (compose.tripEvent): the one the planner names in its new `event` field (the rule-based trip names its own event), else one at the trip's place starting around your arrival, else the first event with a place starting between leaving and 30 min after arriving. Its last other event shows as one row; none, no calendar card. The same at home/idle and for a pinned next-event card. |

## Hosted service (tabled 2026-12-15: refine the face and its integrations first)

Goal: offer AdaptiveInfo, Billy, Pebble Maps and the Tesla app as one paid, hosted service (monthly), with a free
self-hosted option from the same code. Gemini stays the AI for now; other AIs later.

### What a customer does (about two minutes; Tesla optional)
1. On the website, **Continue with Google**: one consent screen for sign-in plus Calendar and Tasks (and Gmail, if included).
2. **Pay** with Stripe Checkout (free trial, Apple Pay and Google Pay).
3. **Install** the apps from links on the site: the face, Billy, Pebble Maps, the Tesla app.
4. **Link the watch**: the face shows a short code (like `ABC-123`) and the site's address; type it on the site. No keys, no pasting
   into Pebble settings, no "copy this link into Chrome". If all four apps are published under one Pebble developer account,
   `Pebble.getAccountToken()` may be the same across them, so linking one links all (test on Core's current Pebble app;
   otherwise each app shows its own code once).
5. **Tesla (optional)**: "Connect Tesla", sign in with Tesla, then next to the car tap "Add key" and approve it in the Tesla app.
   Two taps, down from today's four steps and ten minutes. This is the floor: Tesla requires the owner to approve a key at the car
   before an app can send commands or stream data.

### What the server does
- **Account = the customer's Google identity.** Holds their Google and Tesla sign-ins, subscription, and linked watches.
- **Gemini on your API key** replaces the face's keys, Billy's Gemini key and the Gemini cookie path. Gather runs on the server on a
  schedule, so the face stays current while the phone sleeps.
- **Google Maps on your Maps key**: Pebble Maps calls go through the server; no customer key.
- **Tesla**: one registered Tesla Fleet API app on your domain; the server signs car commands and receives the car's data as a
  stream (Fleet Telemetry) instead of polling.
- **Build**: Cloudflare Workers + Durable Objects (already one record per watch) plus a database for accounts and billing. The Tesla
  stream needs an always-on TLS server, which Workers can't be: a small container (Fly.io, Cloud Run).
- **Self-hosted**: same code with a setting switched, using today's bring-your-own-keys setup (own Google Cloud project, Gemini key,
  Tesla developer app, Maps key, Cloudflare). Only self-hosters keep the signed-in-Gemini route.

### What to know
1. **Gmail is the biggest gate.** `calendar.readonly` and `tasks.readonly` are *sensitive*: Google app review (verified domain,
   privacy policy, demo video), usually weeks. `gmail.readonly` is *restricted*: because the server handles Gmail data, Google also
   requires a paid security assessment (CASA) every year; price unconfirmed (a forum post says ~$540/yr, vendors claim far more).
   Before approval, up to 100 users can use the app past an "unverified app" warning: fine for a paid beta. Google's consent screen
   lets people untick individual permissions, so the service must cope with a missing one.
2. **Gemini**: paid tier only (free-tier data may be used to improve Google's products, which breaks Google's rules for Gmail data).
   The hosted version can't use customers' signed-in Gemini: that means storing their Google cookies (full account access, against
   Google's terms). Hosted customers lose what only the Gemini app sees (its memory of them, search history; no API). Ask Gemini only
   when new mail or events arrive, not on a timer. Check current Flash pricing before setting a price.
3. **Tesla charges you, per car.** Fleet API is pay-per-use; the $10 monthly credit is per developer account, not per customer.
   Late-2024 rates: $0.002/data request, $0.02/wake, $0.001/command, $0.0001/streamed signal. Tesla's example: streaming about
   $0.0067/hour per car vs $0.12/hour polling `vehicle_data`. Registration needs a domain, a public key hosted on it, and a card on
   file with Tesla. Consider Tesla as a paid add-on.
4. **You'd hold the keys to customers' cars.** Today each Tesla Remote user's car key stays on their phone. A hosted Tesla app has one
   signing key that works on every customer's car: a breach could unlock cars. Keep it in a small separate signing service, encrypt
   stored sign-ins, and write a breach plan. This replaces the "relay stores no sign-ins" rule; the hosted privacy policy must say so.
5. **Maps costs**: each Maps feature has a free monthly allowance, then per call; place photos and details are the expensive ones.
   Cap usage per customer.
6. **Business**: Stripe Checkout + Billing + customer portal; an LLC; terms of service and privacy policy; check the Pebble app
   store's rules on apps that need a subscription; rebrand the bundle (names using "Tesla", "Pebble", "Google Maps" are others'
   trademarks); pick a licence (MIT lets anyone resell the hosted service; AGPL makes hosted forks share changes; check Billy's,
   forked from Bobby). Make a new Google Cloud project named after the brand: its name is what customers see when signing in.

### Order
1. **Private beta (≤100 users, unverified app)**: website with Google sign-in, Stripe and watch codes; the face and Billy on
   server-side Gemini; Calendar and Tasks; Tesla through your registered Tesla app.
2. **Launch**: Google app review; Pebble Maps through the server; the Tesla streaming server; Gmail once the annual assessment is
   worth paying for.
3. **Later**: other AI providers.

Open decisions: brand and domain; price (base plan + Tesla add-on?); licence; Gmail at launch or later.

Sources: developer.tesla.com/docs/fleet-api/billing-and-limits, teslemetry.com/blog/tesla-fleet-api-pay-per-use,
support.google.com/cloud/answer/13465431, developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification,
ai.google.dev/gemini-api/docs/pricing
