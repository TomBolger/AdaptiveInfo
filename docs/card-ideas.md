# Card ideas

Things the face could show without being asked, each with **when** it is worth a card and **where the
data comes from**. Each one is scored for usefulness (0-10, see `compose.js`), so it shows only when it
beats whatever else is on the face.

Status:
- **Built**: in this build, as a *signal* (`signals.js`, with free services in `fetchers.js`) or as a card in `compose.js`.
- **Agent**: personal, so it's left to your Gemini account or key (`feed.js`), which is told to look for this kind of thing.
- **Key**: needs a service with an API key or an account link we don't have yet.
- **Later**: possible with what we have, not built yet.

## Weather and the sky

| Idea | When it's worth a card | Data | Status |
|---|---|---|---|
| Hour-by-hour forecast with the Weather app's icons and the moon at night | always a candidate; more useful in the morning and when it changes your plans | Open-Meteo | Built |
| Rain in 20 minutes | it's dry now and rain starts within 2 h (most useful when you're out) | Open-Meteo 15-minute | Built |
| Rain starts / stops at a time | on the weather card when it has room | Open-Meteo | Built |
| Frost tonight (scrape the car, bring plants in) | evening, low at or below 0 °C | Open-Meteo | Built |
| Snow tomorrow | afternoon/evening, 5 cm or 2 in or more | Open-Meteo | Built |
| Strong gusts today | gusts of 60 km/h or 37 mph or more | Open-Meteo | Built |
| UV high: sunscreen | 9am-4pm, UV 6+, more useful when you're out | Open-Meteo | Built |
| Air quality unhealthy | AQI over 100, now or later today | Open-Meteo air quality | Built |
| Pollen high | the season's pollen above "high" (Europe) | Open-Meteo air quality | Built |
| Golden hour and sunset | in the two hours before, if the sky is clear-ish | computed (sunrise equation) | Built |
| Shortest / longest day; daylight gained since yesterday | the solstice; any morning (filler) | computed | Built |
| Full moon tonight / new moon dark skies | afternoon on, if clear tonight | computed (Meeus) | Built |
| Meteor shower peak tonight | the big showers' peak nights, cloud and moonlight counted | built-in table | Built |
| Eclipse in N days / today | within 2 weeks, where it's total or annular (lunar: anywhere) | built-in table 2026-2029 | Built |
| Aurora possible tonight | Kp forecast high enough for your latitude, dark and clear | NOAA SWPC | Built |
| Severe weather alert | US: NWS alerts for your point (warnings outrank everything) | api.weather.gov | Built |
| Warmer / colder than yesterday | morning, 6 °C or 10 °F or more difference | Open-Meteo past days | Later |
| Good drying day (laundry) | sunny, breezy, dry | Open-Meteo | Later |
| No rain for a week: water the garden | you garden (About you), 6+ dry days | Open-Meteo past days | Later |
| Pressure falling fast (migraines, storms) | you get migraines (About you) | Open-Meteo | Later |
| Best time to run today | runners, mornings: cool, dry, clean air | Open-Meteo | Later |
| Fog this morning on your commute | foggy at commute time | Open-Meteo | Later |
| Heat: drink water, shade | feels-like 32 °C / 90 °F and up | Open-Meteo | Built (raises the weather card) |
| Ski: new snow, lifts | at a ski area | Open-Meteo, OSM | Built (ski context) |
| Avalanche danger | backcountry | regional services | Key |

## Sea, lakes and the outdoors

| Idea | When | Data | Status |
|---|---|---|---|
| Next high / low tide | near the coast, daytime, most when you're out | Open-Meteo marine (sea level) | Built |
| Water temperature, waves | on the tide card | Open-Meteo marine | Built |
| Surf report (swell, period, wind direction) | surfers (About you) at a beach | Open-Meteo marine | Later |
| Sunset in 45 min, 3 km back to the car | walking away from your car in the late afternoon | computed + parked car | Later |
| Trail closing / park hours | at a park | OSM opening hours | Built (venue card) |
| Elevation where you are | hiking | Open-Meteo elevation | Later |
| Lightning nearby | outdoors | (no free source) | Key |

## Travel and abroad

| Idea | When | Data | Status |
|---|---|---|---|
| In another country: home time, emergency number, plugs, tipping, driving side, "thank you" | the first day in a new country (then rarely) | built-in table (50 countries) | Built |
| Exchange rate: what a round local amount costs at home | abroad, where the money differs | open.er-api.com | Built |
| Public holiday today / tomorrow: shops may be closed | in any country | Nager.Date | Built |
| Long weekend coming | a Friday or Monday holiday this week | Nager.Date | Built |
| Notable place near you (with a line about it) | walking somewhere new, abroad or far from home | Wikipedia geosearch | Built |
| Flight in N days / check in now | a flight in your calendar | calendar | Built |
| Weather where you're flying | the day before a trip | geocode + Open-Meteo | Later |
| Gate, delays | at the airport | airline / flight APIs | Key (or Agent from email) |
| Jet lag: when to sleep | after a long flight | computed | Later |
| Transit: next departures from the stop you're at | at a stop | GTFS-rt / Transitland | Key |
| Local phrase of the day | abroad, quiet moments | built-in table | Later |
| Visa / passport expiring | from email | Agent | Agent |
| Roaming data reminder | arriving abroad | phone settings (not readable) | Later |

## Getting around

| Idea | When | Data | Status |
|---|---|---|---|
| Leave now for your next event (with traffic) | before a trip | Google Routes / OSRM | Built |
| Turn-by-turn while driving | driving | PebbleMaps port | Built |
| Where you parked | walking, 100 m to 3 km from where the last drive ended | the drive's end | Built |
| Car charge / fuel low | Tesla / Smartcar linked | Tesla API | Key |
| Speed camera / speed limit | driving | OSM maxspeed | Later |
| Bike share docks near you | city bike users | GBFS feeds (free, per city) | Later |
| Rideshare arriving | from notifications | (not readable from PKJS) | Later |

## Your day

| Idea | When | Data | Status |
|---|---|---|---|
| Next meeting / now in a meeting | workdays | calendar | Built |
| Rest of today's agenda | at your desk | calendar | Built |
| No meetings left | at your desk | calendar | Built |
| A friend's birthday today | a birthday event today | calendar | Built |
| Bed by... for 8 hours | evening, an early start tomorrow | calendar | Built |
| Clocks change this weekend | the week before a daylight saving change | the phone's time zone | Built |
| Watch battery: charge tonight | evening at 25% or less (10% any time) | watch | Built |
| Steps to your goal | evening, under 80% of your goal | Pebble Health | Built |
| Free time block before your next meeting | at your desk | calendar | Later |
| Back-to-back meetings: grab lunch now | at your desk around noon | calendar | Later |
| Package arriving today | from your email | Agent | Agent |
| Bill due / return window closing | from your email | Agent | Agent |
| Library books due | from your email | Agent | Agent |
| Trash / recycling night | About you or your notes | Agent | Agent |
| Kid's school event / pickup time | calendar, About you | planner | Built (trip) |
| Prescription refill | from your email | Agent | Agent |
| Habit nudges (water, stand, stretch) | you ask for them | (setting) | Later |
| Sleep last night | morning | Pebble Health | Later |
| Heart rate zone during a run | Emery | Pebble Health | Later |

## Things you like

| Idea | When | Data | Status |
|---|---|---|---|
| A recipe for tonight | late afternoon | Agent (your tastes, what you bought) | Agent |
| A drink to make | evening | Agent | Agent |
| Something to watch / read / play / listen to | evening, weekends | Agent (your tastes) | Agent |
| A next step on your project | quiet moments | Agent (your recent chats and notes) | Agent |
| Your team plays tonight / the score | game days | Agent with search | Agent |
| Something on near you tonight | evenings, weekends | Agent with search | Agent |
| A deal on something you've been looking at | from your email | Agent | Agent |
| Learn something: a word, a fact | filler | Agent | Agent |
| On this day in history | filler | Wikipedia | Later |
| Stocks / crypto you follow | market hours | brokerage / exchange APIs | Key |
| News on topics you follow | last resort | Agent with search | Agent |

## Places

| Idea | When | Data | Status |
|---|---|---|---|
| The place you're in: hours, what to order | at a venue | OSM + Agent | Built |
| Closing soon | at a venue, in its last half hour | OSM opening hours | Later |
| Happy hour / specials | at a bar | Agent with search | Agent |
| Museum: highlights / what's on | at a museum | Wikipedia + Agent | Later |
| Gym: how busy it is | at the gym | (no free source) | Key |

## Safety

| Idea | When | Data | Status |
|---|---|---|---|
| Earthquake you may have felt | M3+ close enough to feel, in the last hour | USGS | Built |
| Severe weather / flood / tsunami warnings | US | NWS | Built |
| Emergency number abroad | arriving in another country | built-in table | Built |
| Wildfire smoke | AQI from PM2.5 | Open-Meteo air quality | Built (air card) |
| Other countries' weather warnings | abroad | MeteoAlarm (Europe) | Later |

## How a new idea gets in

1. Write a function in `signals.js` that returns `{ title, body, icon, type, score }` or `null`. The
   `score` is how useful it is right now (see the scale in `compose.js`); the `type` keeps the face to
   one card of a kind.
2. If it needs data from the web, add a fetcher in `fetchers.js`: `when` (could it matter here?),
   `every` (minutes) and `moved` (metres) so it asks only when the answer could have changed, and a
   pure parser with a test against a saved real answer in `tests/fixtures/`.
3. Add its key to `KEYS` (the end of the list: ids must not move) and a test in
   `tests/signals.test.js`.
