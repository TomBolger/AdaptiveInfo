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

| Driving | Arrived | No destination | Picked for you |
|---|---|---|---|
| ![](docs/screenshots/drive-turn.png) | ![](docs/screenshots/drive-arrived.png) | ![](docs/screenshots/drive-free.png) | ![](docs/screenshots/picked-for-you.png) |

(Emulator, simulated drive. The map in these shots is OpenStreetMap tiles with the route drawn on, standing in for Google's picture, which needs a key.)

## Install

1. Get `adaptiveinfo.pbw` from the latest **Build PBW** run in the Actions tab (or build it yourself, below).
2. Open it with the Pebble app on your phone and allow the permissions (Location, Health; Calendar optional).
3. Open the watchface's settings in the Pebble app:
   - Turn on **Demo mode** to see every context with made-up data.
   - Set **Home** and **Work** (stand there and tap *Here*) and your work hours.
   - Under **Your places**, add the places you drive to (`School: 1200 Oak St, Springfield`), and
     under **About you**, describe your routine the way you'd brief an assistant.
   - Optional keys: an AI key, **ChatGPT (OpenAI)**, **Claude (Anthropic)** or **Gemini** (the planner
     and smart cards; pick which under *Which AI writes your cards*), **Google Maps Platform** (live traffic
     on trip cards, the driving map) and **GraphHopper** (running loops). Linking your **Gemini
     account** makes the cards picked for you personal.

## How it works

- The watch sends a heartbeat every minute (steps, Pebble Health activity, battery). That wakes the
  phone-side JavaScript, which gets a location fix when useful, refreshes what's stale, and runs a
  rules engine to pick a context (desk, run, walk, drive, ski, venue, sleep, home, idle).
- The face's sources offer **candidate cards**: your calendar, the trip to your next place, the
  weather, alerts, what your assistant learned (the relay, below), ideas from check-ins.
- With an AI key, **your AI lays out the screen** (the composer): which cards, in what order, how big,
  sometimes better words, and a card or two of its own from the facts it was given. Nothing is fixed:
  two cards, five, or one across the whole screen, as the moment calls for, and it names the situation
  itself ("Ski day at Crystal") instead of picking from a list. It plans again when what's on offer
  changes, when you dismiss a card (keeping the spirit of the rest), when you ask for new cards, or
  after an hour; in between, the plan holds while countdowns, traffic and temperatures update every
  minute. Without a key (or with *Your AI lays out the screen* off), the face's rules rank the cards.
- **One card per thing.** Cards know what they're about (this meeting, this package), so the calendar
  and an idea about the same meeting are one card, not two.
- The **packer** tries every arrangement of the 2×4 grid (sizes T, Q, S, M, L, V3, V4, FULL) and keeps
  the one that shows the most of the most useful cards, most useful first, with no empty row while a
  card has more to say, and cards staying where they were when nothing better comes up.
  The watch animates the difference: cards stretch out of the rail, move with a spring, and zip away
  with speed lines.
- Your AI key writes card content when the context changes (what to order, today's mountain news),
  with a daily call limit. Use ChatGPT (OpenAI Responses API, default `gpt-6.2-sol`), Claude (Anthropic
  Messages API, default `claude-opus-5-5` at low effort) or Gemini; each can search the web. These are
  plain API calls from your phone with your key: they don't appear in your ChatGPT, Claude or Gemini
  chats, and they don't use your subscription (API use is billed separately by each company).
- **What ChatGPT knows about you.** An API key doesn't carry the app's memory. Under *About you*,
  *Bring over what ChatGPT already knows about you* gives a prompt to paste into the ChatGPT app; paste
  its answer back into *About you* (up to 4000 characters) and every AI the face uses gets it.
  For more than a one-off copy, connect your assistant to the relay (*Your assistant* in settings):
  it keeps what it knows about your day up to date on a schedule.
  *Use the connector* turns it off without losing the link or what it stored. While it's off (or
  never set up), your signed-in Gemini account is the one that keeps the face informed: the phone asks
  it what matters in the next 48 hours (Gmail, Calendar, Keep, Tasks, saved info) every check-in
  interval, sooner when you go somewhere else, and right away when you shake for new cards. Its
  answers stay on the phone, apart from the relay's.
- At your desk or at home, a **planner** works out what's next from your calendar, your places and
  your "About you" text: e.g. *leave at 2:50 for school*. The face then shows the route on a little
  Google map (with your Maps key; a drawn route without one) coloured by traffic, the drive time, and the weather for the hour you'll be out. The model only
  proposes the trip; the route, traffic and weather come from real APIs. An API key does not carry
  what the ChatGPT, Claude or Gemini app knows about you (no saved memories, Gmail or Maps history):
  the planner sees only what's listed here. Without an AI key, the next calendar event with a location
  becomes the trip.
- **Your Gemini account (optional, unofficial).** Turn on *Let the planner ask my Gemini account* and
  paste your gemini.google.com session cookies. The planner can then ask your own Gemini (saved info,
  past chats, Gmail, Keep, Drive, your Home and Work places in Google Maps) once per plan, like Billy's
  `ask_my_gemini`, with no companion app: the Pebble app makes PebbleKit JS requests natively, so they
  can carry the cookies. It can break whenever Google changes the website and may be against Google's
  terms. The cookies are your sign-in: they stay on the phone and go only to Google.
  Each question starts a chat in your Gemini history; by default the face deletes it once the answer
  is in (or, in settings, uses temporary chats, which leave out your saved info, or keeps them).
- **Driving** is a full-screen card (the cards' outline and margins, top to bottom, under the rail,
  which keeps the time in your typeface with your first two widgets above and below it; for
  edge-to-edge navigation, open PebbleMaps). It turns the face into turn-by-turn navigation, ported
  from PebbleMaps: the next turn
  with its arrow and distance, a "then" chip when two turns come close together, time and distance
  left, your arrival time, a buzz before each turn and at it, rerouting when you leave
  the route, and *You've arrived*. The map is heading-up with you on it: Google's (your Maps key; one
  640×640 picture is fetched, then cut and turned on the phone for each view, as PebbleMaps does)
  or, without a key, OpenStreetMap roads. Google Maps' own route can't be read (see plan.md), so it's
  our route, from Google's Routes API or OSRM.
- **Where you're driving** is a guess unless you said (trips.js): your planned trip, else the next
  event with a place, else a place the way you've been going since you set off (Home, Work, or a stop
  you often drive to around this time; the face learns these from where your drives end). It never
  guesses the place you just left, it waits until you've gone 1.5 km to judge the direction, and two
  equally likely places is no guess. A guess is dropped once you keep driving away from it (1.2 km
  past your closest) or it reroutes three times in eight minutes, and isn't guessed again that trip.
  No good guess: a moving map with the road name and your speed, no route. Say where in the shake
  menu or the settings chat and the route holds through detours.
- **The agent checks in:** the face's rules pick cards every minute on their own. With an AI, an
  agent also checks in at an interval you choose (every 30 minutes by default; sooner when you move
  somewhere new; *New cards* in the shake menu or *Check in now* in settings forces one). It sees
  your day (time, place, weather, calendar, what the face would show, your notes and *About you*),
  then does two things until the next check-in: it **tells the rules what matters** (raises or
  lowers the face's own cards, -5 to +5) and **builds cards of its own** from generic parts: a
  title, a body, an icon, rows of label and value, and optionally a place, which the face looks up
  in Google Maps (with your Maps key) for its **photo, stars, review count and distance**. Nothing
  is a fixed card type: the agent names a topic for each card ("maps-review", "cooking", "flight"),
  says when and where it belongs (from, until, which contexts), and how useful it is. You choose
  who checks in: your own Gemini account (signed in; it knows your saved info, past chats, Gmail and
  Maps), or ChatGPT, Claude or Gemini with your API key, and which model (listed live from each
  company). With a key, your Gemini account's own read on your day is still added every 3 hours.
  Without either, the rules run the face alone.
- **It learns what you wave away:** each topic it invents shows up under *Card types* with how
  often it was shown, or marked irrelevant (*Was it irrelevant to you?* after you dismiss it in the
  shake menu) or hidden. The agent sees those
  counts at every check-in and builds fewer of what you dismiss; -10 on a topic, or telling it in
  the settings chat ("stop showing Google Maps reviews"), and it stops.
- **Usefulness:** every card has a score from 0 to 10, and the most useful get placed first and
  given the most room: what you're doing (10), a meeting within the hour (9), a trip to leave for or
  rain on its way (7-8), the weather (5, more in the morning or when it changes your plans), the
  agent's cards (its own score; news never above 3), then the agent's nudges for now.
- **Your score for each card type** (settings, *Card types*, most recently shown first): from -10 to
  +10, added to the card's usefulness. +10 pins a type: on screen whenever there's one to show, in
  every context but sleep and the full-screen driving view (3 at most; with more pinned, the 3 most
  useful). -10 never shows it again. Scores for picked-for-you types are passed on to the AI.
- **Calm main screen:** at home or idle, when nothing scores 6 or more, the face shows just the most
  useful card, near the bottom at the size it needs, under a bigger clock, and the rail keeps its
  widgets.
- **Signals:** the face thinks of things by itself, each scored like any card, so it shows only when
  it matters: rain in 20 minutes, the next tide and the water temperature near the sea, an exchange
  rate and what to know on arrival abroad (home time, emergency number, plugs, tipping), public
  holidays, unhealthy air or high pollen, frost tonight, strong gusts, snow tomorrow, UV, golden
  hour, meteor showers, eclipses, the aurora, full and new moons, clock changes, an earthquake you
  may have felt, US weather alerts, a notable place near you, where you parked, a flight to check in
  for, a birthday, when to go to bed for an early start, a low watch battery, steps to your goal.
  All from free services with no keys. The full list of ideas, built and not yet, is in
  [docs/card-ideas.md](docs/card-ideas.md).
- **Hourly weather:** the weather card shows the next hours as your PebbleOS-NS Weather app does:
  each hour's time, its condition on a coloured disc with PebbleOS's weather icons, and its
  temperature. On a clear night it's the moon in its phase (behind the cloud when partly cloudy). It
  shows as many hours as fit, and says when rain starts or stops when there's room.
- Cards that have more to say than fits **grow into empty space** next to them, and text that still
  doesn't fit **glides** up (sideways on one-line cards) at reading speed, pausing at the start and
  end, when the cards change and every minute. On the round face each line uses the full width of
  its own row, set in along the curve. No street addresses: a place's name is enough.
- Card icons live on the rail, each level with the middle of its card; cards carry just a title.
- With no cards, the rail shows up to three widgets with TimeStyle's own icons (its calendar page,
  battery, weather). With cards up, the first two ride beside the clock in the top bar.
- Bouncing dots at the bottom while the agent is working on cards.
- **Long text scrolls when you look**: whenever the backlight comes on (the back button, a flick
  of the wrist, the first shake), text too long for its card scrolls through once, as well as every
  few minutes on its own.
- **Shake**: the first only turns the backlight on and shows *Shake for menu*. A second opens a
  pop-up over the middle of the face: *Dismiss a card?* → *Chat with the agent?* with cards up,
  *Show cards?* → *Chat with the agent?* with none, and over driving *Exit driving mode?* → *Chat
  with the agent?* → *Stop directions?*. *Shake: yes*, *Wait: skip*. Waiting never changes
  anything: it only moves on to the next question, or closes the menu.
- **Dismiss a card?** opens its own list: *Fetch new cards?* first, then *Dismiss Weather?*,
  *Dismiss Design review?*… for each card on screen, then *Clear the screen?*. A dismissed card
  slides away and the rest are laid out again; it stays away until its event ends (or a few hours).
  Then one more question: *Was it irrelevant to you?* Shake and that kind of card shows up less;
  wait if you just had what you needed from it. See [the diagram](docs/shake-menu.md).
- **Chat with the agent** from the shake menu: it asks up to three yes/no questions about what's on
  screen. A yes acts; a no (or waiting) never does, it only leads to the next question. *Going out
  for lunch?* → *To Burger Barn?* → a route there, and a note that weekday lunch is often Burger
  Barn. Whether a card is useful is left to *Dismiss a card?*. The agent writes the whole tree of
  questions in one call when the menu opens, while the first question is still showing, with a quick
  model (Claude: `claude-haiku-5-5` with thinking off; ChatGPT: your choice); the pop-up shows
  bouncing dots if it isn't ready yet, and after 9 seconds the face asks its own questions instead.
  *Speak to the agent?* (off by default) tries the watch's dictation, which may not be allowed on a
  watchface.
- **Talk to the agent** at the top of settings, in plain English: *fewer recipe ideas on weekdays*,
  *why is that card there?*, *lunch is usually at Burger Barn*. It answers with its tools: a card
  type's score, hiding a card for a while, notes about you (which every prompt that picks or writes
  cards then reads), the driving destination, saved places, and a few settings. Every conversation is
  kept on the phone, the shake-menu ones and what the face did on its own (like dropping a driving
  guess) included, under *Recent conversations*.

![The shake menu's agent questions](docs/screenshots/shake-agent.png)
![Talking to the agent in settings](docs/screenshots/settings-chat.png)

A card the agent built from parts (a place it named, with its Google Maps photo, stars and distance),
on Pebble Round 2 and Pebble Time 2, and where you choose who checks in:

![A place card the agent built](docs/screenshots/place-card.png)
![The agent's check-in settings](docs/screenshots/settings-agent.png)

**Which model does what.** Code decides the context (rules on motion, place and calendar), gives
every card its usefulness score and lays out the screen; nothing positions cards but the packer.
Models write: the planner's trip, the picked-for-you cards with their types and scores, the agent's
cards (what to order, mountain news, meeting prep), and the shake menu's questions. That's whichever
AI you chose under *Which AI writes your cards* (Automatic: the first key you added), or your linked
Gemini account for picked-for-you. The agent steers the code through its tools (scores, notes,
hidden cards, destinations), and every model call reads the notes it keeps.

See [plan.md](plan.md) for the architecture, limits and roadmap.

## Data sources

| Context | Source | Key |
|---|---|---|
| Weather, snow | Open-Meteo | none |
| Meetings | Pebble app's built-in calendar source (your phone calendars) | none |
| Maps, ski runs & lifts, venues & opening hours | OpenStreetMap (Overpass API) | none |
| Run, walk, sleep | Pebble Health on the watch | none |
| Smart cards, planner | ChatGPT (OpenAI), Claude (Anthropic) or Gemini | yours |
| Running loops | GraphHopper | yours |
| Trip routes | Google Routes API (traffic), else the public OSRM router (no traffic) | yours, optional |
| Trip map picture, driving map | Google Maps Static API, as in PebbleMaps | yours, optional |
| Turn-by-turn | Google Routes API steps, else OSRM steps (converted) | yours, optional |
| The agent's check-ins | your Gemini account, or ChatGPT, Claude or Gemini with your key and web search | yours, optional |
| Place photos, stars, reviews | Google Places API (New): text search and place photos, resized to PNG by Google | yours, optional |
| Addresses | Google Geocoding, else Photon (OpenStreetMap) | yours, optional |
| Your Gemini account | gemini.google.com (unofficial, session cookies) | your sign-in, optional |
| Tides, sea temperature, waves | Open-Meteo marine | none |
| Air quality, pollen | Open-Meteo air quality | none |
| Exchange rates | open.er-api.com | none |
| Public holidays | Nager.Date | none |
| Aurora forecast | NOAA SWPC | none |
| Earthquakes | USGS | none |
| Weather alerts (US) | api.weather.gov | none |
| Places near you | Wikipedia | none |
| Which country you're in | Photon (OpenStreetMap) | none |

## Build

```
cd watchface
uv tool install pebble-tool --python 3.13
pebble sdk install 4.44
npm test
pebble build          # -> build/watchface.pbw
pebble install --emulator gabbro
```
