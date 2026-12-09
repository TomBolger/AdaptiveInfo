# AdaptiveInfo

A PebbleOS watchface that changes what it shows based on what you're doing — meetings at your
desk, live stats and a loop on a run, a map while driving, the trail map and mountain news when
you're skiing, hours and what to order at a restaurant. It looks like part of PebbleOS: big Leco
time on two lines (LECO, sans or serif, your colours), a Timeline-style rail (a mandorla on Pebble Round
2) with TimeStyle-like widgets, and bouncy, stretchy motion.

Everything runs on the watch and inside the Pebble phone app (PebbleKit JS) — no companion app, no
server. Bring your own API keys.

![Pebble Round 2 demo](docs/screenshots/gabbro-demo.png)
![Pebble Time 2 demo](docs/screenshots/emery-demo.png)

## Install

1. Get `adaptiveinfo.pbw` from the latest **Build PBW** run in the Actions tab (or build it yourself, below).
2. Open it with the Pebble app on your phone and allow the permissions (Location, Health; Calendar optional).
3. Open the watchface's settings in the Pebble app:
   - Turn on **Demo mode** to see every context with made-up data.
   - Set **Home** and **Work** (stand there and tap *Here*) and your work hours.
   - Optional keys: **Gemini** (smart cards) and **GraphHopper** (running loops).

## How it works

- The watch sends a heartbeat every minute (steps, Pebble Health activity, battery). That wakes the
  phone-side JavaScript, which gets a location fix when useful, refreshes what's stale, and runs a
  rules engine to pick a context (desk, run, walk, drive, ski, venue, sleep, home, idle).
- Cards for that context are composed and packed into a 2×4 grid (sizes T, Q, S, M, L, V3, V4, FULL).
  The watch animates the difference: cards stretch out of the rail, move with a spring, and zip away
  with speed lines.
- Gemini (your key) writes card content when the context changes — what to order, today's mountain
  news, meeting prep — with a daily call limit.
- **Shake** opens a one-at-a-time menu: *Refresh info?* → *Dismiss all cards?* (or *Bring cards
  back?*) → *Different cards?*. Shake again to say yes; wait to say no. "Different cards" lets you
  pick the right place or context, and the face remembers the correction.

See [plan.md](plan.md) for the architecture, limits and roadmap.

## Data sources

| Context | Source | Key |
|---|---|---|
| Weather, snow | Open-Meteo | none |
| Meetings | Pebble app's built-in calendar source (your phone calendars) | none |
| Maps, ski runs & lifts, venues & opening hours | OpenStreetMap (Overpass API) | none |
| Run, walk, sleep | Pebble Health on the watch | none |
| Smart cards | Gemini | yours |
| Running loops | GraphHopper | yours |

## Build

```
cd watchface
uv tool install pebble-tool --python 3.13
pebble sdk install 4.44
npm test
pebble build          # -> build/watchface.pbw
pebble install --emulator gabbro
```
