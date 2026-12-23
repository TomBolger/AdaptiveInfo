# Hosted service: working notes (read this first after any break)

Started 2026-12-17. Owner: Tom (single user today). This file is the source of truth for the hosted
project across AdaptiveInfo, Billy, Pebble Maps (and later Tesla Remote). Update the **Status log** at
the bottom after every meaningful step.

## Mission

Let people use AdaptiveInfo, Billy and Pebble Maps **without making or maintaining API keys**: they sign
in to one hosted service, prepay credits, and the service holds the developer keys (Gemini API, Google
Maps Platform, TTS...). It must be:

- **Private:** email, calendar and other personal data never touch our servers. They go
  Google → the user's own signed-in Gemini (gemini.google.com) → Billy Companion on the phone →
  Bluetooth → the watch → the face's phone code. Our server sees only: device tokens, usage counts for
  billing, maps requests (locations: forwarded, never logged), and AI requests whose content is public
  (weather, places) or **labels only** for private items ("email item, importance 4, due 3pm").
- **Free of Google certification:** no Gmail/Drive API data ever goes through our servers. Hosted users
  get Gmail/Drive/Photos/Keep through their own Gemini account (Billy's GeminiAccountBridge), calendar
  from the phone (Pebble phone-calendar plugin / Android calendar), not through our Google OAuth client.
- **Not for profit:** prepaid, pay-what-you-want credits charged at provider cost; credits never expire;
  optional auto top-up of X when low, never more than Y per calendar month; unused balance refundable
  on request.
- **Easy:** Billy Companion (Android) does all sign-ins on the phone: our service (Sign in with Google,
  basic scopes only) and the user's Gemini account (existing in-app web sign-in). Companion hands device
  tokens to the face and Pebble Maps over Bluetooth. No pasting.
- **Never degrade what works:** bring-your-own-key (BYOK) and the face's existing cookie Gemini path keep
  working. Hosted mode is opt-in. Every step keeps tests green and the user's installed builds working.

## Decisions already made (do not relitigate)

1. Private path = Gemini account via Billy Companion over Bluetooth (not via relay, not via our server).
2. The user's Gemini writes private card text itself (several lengths); hosted AI sees labels only.
   (Rejected: all AI on their Gemini account – slower and riskier for their Google account.)
3. Billy hosted mode: Billy's own agent runs on the hosted Gemini API key; personal questions go to
   `ask_my_gemini` and its answer goes **straight to the watch** (no hosted rewrite) in hosted mode.
4. Billy's own Google OAuth tools (Calendar, Tasks, Gmail, Drive, Contacts) stay for Tom/BYOK. In hosted
   mode they are off unless Google verification is done (Gmail/Drive restricted = verification + CASA).
5. Tesla: keep the user's own Tesla setup (commands need their own key). Hosted Tesla data later, maybe.
6. Android only for hosted (Billy Companion is Android-only). iPhone users stay on BYOK.
7. Free public data (Open-Meteo, OSRM, Overpass, Photon...) stays direct from the phone for now. Flag:
   Open-Meteo free tier is non-commercial; may need a paid plan/proxy as subscribers grow.
8. Website + service live in `AdaptiveInfo/service/` (Cloudflare Worker `watch-hub`, D1). Working name
   "Watch Hub" — one constant, rename later. The existing relay (`relay/`, adaptiveinfo-relay) is untouched.

## Restore points (how to get back to 2026-12-17 state)

| Repo | Live branch before this work | Backup branch (same commit) | Commit |
|---|---|---|---|
| TomBolger/AdaptiveInfo | main | backup/pre-hosted-2026-12-17 | 82e1b82 |
| TomBolger/Billy | adaptiveinfo-0.8 | backup/pre-hosted-2026-12-17 | 82e229e |
| TomBolger/PebbleMaps | mirror | backup/pre-hosted-2026-12-17 | c9d9c93 |
| TomBolger/tesla-remote | billy-plugin | backup/pre-hosted-2026-12-17 | 1a52f3f |

Relay worker live version before this work: `4c6376ec-886f-4ccf-bcea-6adb39817553`
(`wrangler rollback 4c6376ec-...` from `relay/`). Billy `main` is STALE (July) — never base work on it.

Work branches: Billy `hosted` (from adaptiveinfo-0.8), Pebble Maps `hosted` (from mirror), AdaptiveInfo
`main` (changes behind settings / auto-detection, so nothing changes unless Companion answers or hosted
mode is chosen). Only push NEW branches to Billy / Pebble Maps / Tesla Remote, never their main.

## Architecture

```
            ┌──────────── phone ───────────────────────────────────────────┐
 Google ◄──►│ Billy Companion (Android)                                     │
 (their     │   GeminiAccountBridge (their gemini.google.com sign-in)       │
 Gemini)    │   HubAccount (Sign in with Google → hub session)              │
            │   FaceLink (PebbleKit, face UUID c145e3ed-…)  ──Bluetooth──┐  │
            │                                                           ▼  │
            │ Pebble app JS: AdaptiveInfo phone code ◄── watch forwards ─ watch
            │   gemini via Companion (transport) / cookies (old) / none    │
            │   hosted AI (labels only) + maps ──► Watch Hub proxy         │
            └──────────────────────────────────────────────────────────────┘
 Watch Hub (Cloudflare Worker + D1): accounts, device tokens, proxy (Gemini API, Routes, Places,
 Static Maps, Geocoding, TTS), at-cost ledger, Stripe prepaid + auto top-up, website.
```

### Face ↔ Companion protocol (over the watch; like Pebble Maps cmd 32/33/34)

Face messageKeys are numbered from 10000 in `watchface/package.json` order; **append** new keys at the
end only (never reorder). New keys: `cxKind`, `cxId`, `cxPart`, `cxOf`, `cxText` (numbers recorded in
the Status log once added). Commands:

- `CMD_CX_OUT` (phone JS → watch): watch re-sends the same dict to the phone as `CMD_CX_UP`.
  Companion (PebbleKit listener for the face UUID) hears `CMD_CX_UP`; the face's own phone JS ignores it.
- `CMD_CX_DOWN` (Companion → watch): watch forwards to phone JS as `CMD_CX_IN`. Companion ignores
  `CMD_CX_IN` (it also hears watch → phone traffic).
- Kinds: 1 HELLO (face → Companion, "who's there"), 2 HELLO_BACK (caps JSON: version, gemini state,
  hub token for the face if linked), 3 ASK (face → Companion: question text, chunked), 4 ANSWER
  (Companion → face: answer text chunked, or `{"error":...}`), 5 ACK (got your question, working).
- Chunks: `cxText` ≤ 400 bytes UTF-8-safe; `cxPart` 0..cxOf-1; reassemble by `cxId`; drop after 120 s.
- The face only talks to Companion while the face is running (its phone JS only runs then anyway).

### Private items and hosted AI

- Every knowledge item carries `src` (mail/calendar/life/relay/...) → **private** unless it is public
  data (weather, sky, places, traffic, news).
- With hosted AI (no own key), the gather prompt asks Gemini for the final item JSON including
  `lines`: card text at several lengths (≈16, 30, 60, 120 chars). Plan/fit prompts get private items as
  labels (`about`, kind, importance, window, length options) and never the text; the face fills private
  cards from `lines` using measure.js to pick the longest that fits.
- With BYOK, behaviour is exactly as today (provider sees it directly; that's the user's own account).

## Hub service spec (service/)

- Cloudflare Worker `watch-hub` + D1 `watch-hub`. Static website from the same Worker (assets).
- Auth: `POST /v1/auth/google {id_token}` (verify RS256 against Google JWKS; `aud` ∈ env
  `GOOGLE_CLIENT_IDS`; basic scopes only) → account (by Google `sub`) + session token. Sessions and
  device tokens are random 32-byte, stored **hashed** (SHA-256). `POST /v1/devices {app: face|billy|maps}`
  (session) → device token. `GET /v1/me`, `DELETE /v1/devices/:id`, `POST /v1/web-link` → one-time URL
  that logs the website in. Website can also log in with Google Identity Services when configured.
- Proxy (device token in `Authorization: Bearer`): `/p/gemini/*` → generativelanguage.googleapis.com,
  `/p/routes/*` → routes.googleapis.com, `/p/places/*` → places.googleapis.com, `/p/maps/*` →
  maps.googleapis.com (staticmap, geocode), `/p/tts/*` → texttospeech.googleapis.com. Strict path
  allowlist; strips client keys; injects server keys (Worker secrets); never logs bodies; returns the
  upstream response untouched plus `x-hub-cost` and `x-hub-balance`. Out of credit → 402 in Google's
  error shape `{error:{code:402,status:"CREDITS",message}}`. Per-account daily spend guard (env).
- Pricing: `prices.js` with provider unit prices and the source URL + date for each; Gemini cost from
  `usageMetadata` (incl. streaming), grounding per request; Maps by SKU chosen from the field mask
  (charge the highest SKU the mask could trigger). Ledger in integer micro-dollars.
- Billing: Stripe via fetch (no SDK). Pay-what-you-want top-up (min $5) through Checkout with
  `setup_future_usage=off_session`; credit = amount − Stripe fee (shown). Auto top-up: when balance <
  threshold, off-session PaymentIntent for X if this month's auto top-ups + X ≤ Y; claimed atomically so
  it runs once. Webhooks verified (HMAC) and idempotent. Refund request button (manual handling v1).
  Delete account. Credits never expire.
- Website: home (what it is, three apps, the privacy path), pricing (live from prices.js), privacy and
  terms drafts (marked "draft – needs review"), account (balance, top-up, auto top-up X/threshold/Y,
  30-day usage by app and service, devices + revoke, refund request, delete), login, admin (env
  `ADMIN_SUBS`). Dark look like the face's settings page.
- Secrets (Tom sets with `wrangler secret put`, never in chat): GEMINI_API_KEY, MAPS_API_KEY,
  TTS_API_KEY (may equal MAPS), STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET. Vars: GOOGLE_CLIENT_IDS,
  ADMIN_SUBS, PUBLIC_URL.

## Phases and checklist

- [x] P0 Restore points; this file.
- [x] P1 Hub service + website: built (agent), reviewed, deployed to https://watch-hub.tombolger.workers.dev
      (D1 watch-hub cfccf513-a562-48d9-94a1-d0e817374306, migrated). Inert until Tom sets secrets + GOOGLE_CLIENT_IDS.
- [x] P2 Gemini over Bluetooth: Billy `FaceLink` + runner; face watch C forwarding; face phone JS
      transport (`companion.js`), auto-detected, falls back to cookies. Tests. Billy debug build compiles.
      (Needs on-watch check by Tom: install face pbw + Billy `dev-hosted` APK, turn on Share with the watchface.)
- [x] P3 Private-safe AI: Gemini returns final items with `lines`; plan/fit see labels only in hosted
      mode; face fills private cards from `lines`. Tests (no private text in hosted prompts).
- [~] P4 Hosted clients (done: Billy, Pebble Maps, face AI; left: face maps calls through hub): face (AI + maps through hub), Billy (Gemini API through hub; ask_my_gemini
      answers go straight to watch in hosted mode; Google OAuth tools off in hosted mode), Pebble Maps
      (Google calls through hub). Tokens from Companion over Bluetooth. Settings UI in each.
- [x] P5 Companion "Watch Hub" section (Billy `hosted`): sign in, balance, manage account (web link), link apps.
- [x] P6 AI usage setting (Less/Normal/More, stored as gatherPace): paces Gather, screen plans (60/30/20 min) and wording catch-up (60/30/15 min).
- [ ] P7 End-to-end on Tom's phone; docs; ask Tom for: web client ID, Stripe account, keys as secrets.

## Things Tom must do (collect; ask at the right time, never ask for secret values in chat)

- Google Cloud: create a **Web application** OAuth client ID in Billy's project (for Sign in with
  Google); tell us the client ID (not secret).
- Stripe account (test mode first); set STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET as Worker secrets.
- Set GEMINI_API_KEY / MAPS_API_KEY as Worker secrets (a separate, budget-capped Google Cloud project).
- Legal: privacy policy/terms review; sales tax/VAT; stored-balance rules.

## Status log

- 2026-12-17 21:35Z: restore branches pushed in all four repos; relay version recorded; notes written.
  Usage check of the 82e1b82 build scheduled 23:22Z (then P6).
- 2026-12-17 ~21:45Z: P2 done. Face 9ddf920 + 54e4036 (keys cxKind=10100 cxId=10101 cxPart=10102
  cxOf=10103 cxText=10104; cmd=10000; CMD_CX_OUT 40 / DOWN 41 / UP 42 / IN 43; watch outbox 560).
  Billy `hosted` 7c9dacf: FaceLink.kt, GeminiAccountBridge.ask(timeout, forget) deletes face chats
  (GzXR5e), Share-with-watchface switch (off by default). Billy builds locally:
  `cd companion-android && ANDROID_HOME=/opt/android-sdk bash ./gradlew -q :app:testDebugUnitTest`.
  Billy CI publishes `dev-hosted` prerelease with BillyCompanion-dev.apk on push.
  Hub agent running (service/, not yet committed).
- 2026-12-17 ~21:52Z: Pebble Maps `hosted` c99aef9 (from `mirror`): hub link arrives as CMD_MIRROR
  num 3, text `url\x1ftoken` (empty = unlink), stored in localStorage `hubLink`. With no own key,
  google.js sends to `<hub>/p/{places,routes,maps,tts}/...` with `Authorization: Bearer <token>`, no
  key anywhere; own key wins. 402 CREDITS → "Credits ran out". tests/hub.test.js; npm test 55/55.
  Billy still has to send the HUB link (P4–P5).
- 2026-12-17 ~21:58Z: Billy `hosted` 0e8e5da: `hub/Hub.kt` (prefs `billy_hub`; default URL
  https://watch-hub.tombolger.workers.dev; device tokens for billy/face/maps; signIn via ID token from
  Credential Manager with the web client ID read from GET /v1/config; refreshBalance with the billy
  device token on GET /v1/me; accountLink → POST /v1/web-link; signOut revokes devices). Watch Hub card in
  MainActivity. FaceLink HELLO_BACK adds `hub:{url,token}` (absent = signed out/off → face should
  unlink). PebbleMapsLink.sendHub on each Pebble Maps RELAY_PREFS until delivered (signature in prefs
  `billy_hub_maps`). GeminiClient.gateway → `<hub>/p/gemini/v1beta/models/M:generateContent` with Bearer
  when no own key; PlacesLookup likewise. Hosted privacy in CompanionAgent: hides Calendar/Tasks/
  Workspace tools + get_notifications, reply_to_notification, get_billy_user_profile, find_photo; no
  profile context; ask_my_gemini / open_google_photos_search answers returned directly
  (Passed.private, history placeholder). Known gap: conversation history from before switching to
  hosted could hold private text (short-lived store) — consider clearing history on sign-in.
  Sign-in needs Tom's Web client ID in GOOGLE_CLIENT_IDS (same Google Cloud project as Billy's Android
  client, so Credential Manager can issue it).
  Follow-up a78dab4: hub sign-in clears Billy's chat history (closes the gap above). Face agent told
  the final HELLO_BACK hub format and unlink rules.
- 2026-12-17 ~22:05Z: P1 deployed (version d195154a; Workers Assets upload is blocked by the deploy
  proxy's header swap, so public/ is bundled into src/site.js: `npm run site`, test keeps it current;
  `npm run deploy` builds then deploys). Smoke test: pages 200, /v1/config google_client_id null,
  billing false, proxy 401/404 shapes OK. Hub agent notes: Interactions API allowed only with
  store:false; models list filtered to priced models; streams metered after the fact (x-hub-cost
  pending); observability off (URLs carry locations); Stripe webhook = <hub>/stripe/webhook.
  P3 merged (face 5aa8d87): privacy.js, labels-only composer/fit/talk when hosted, structuring by the
  user's Gemini account with `lines`, Google API reads off when hosted, hub link from HELLO_BACK in
  localStorage `ai.hub` (absent hub unlinks), 402 CREDITS pause. Face uses
  `:streamGenerateContent?alt=sse` (allowed). npm test 278/278. Lab build hook loosened (59bd4a2).
  Remaining: face maps (Routes/Places/Static) through the hub; Tom's setup list; on-watch test.
- 2026-12-17 ~23:35Z: Usage check of 82e1b82: ~9 key calls/hour (list 4, fit 3, screen 2) vs ~23 before;
  gather rounds every ~30 min; cards rotate. ≈10.5k in / 8k out tokens per hour ≈ $0.04/hour at
  3.8 Flash paid rates (doubles 2027-01-01). P6 built: AI usage setting.
- 2026-12-18: Google projects (Tom): **Billy** = OAuth (Android client "Billy" + Web client "Watch Hub",
  1045220937559-7orkfjhab0agvi3skljv1b73a0j2om1c, origin watch-hub.tombolger.workers.dev);
  **Bobby Fork** = Tom's own Gemini key + Billy's APIs (his personal spend); **Watch Hub** = new project
  for the hub's Maps/Gemini keys. GOOGLE_CLIENT_IDS set in wrangler.toml, deployed (bb3bf7ee).
- 2026-12-18: Hub secrets set (names only): GEMINI_API_KEY, MAPS_API_KEY (Watch Hub project),
  STRIPE_SECRET_KEY (Stripe Sandbox, sk_test), STRIPE_WEBHOOK_SECRET. Webhook endpoint
  we_1UnpOyPCsgVUGD0ExofKuXOq (test mode) → /stripe/webhook with the 5 README events; signing secret piped
  straight into wrangler, never printed. /v1/config billing:true; unsigned webhook POST → 400.
  Before launch: live-mode key + a second (live) webhook endpoint + its secret.
  Next: Tom installs Billy dev-hosted APK, signs in, test top-up (4242…), ADMIN_SUBS = his sub.
- 2026-12-18 ~04:40Z: First test top-ups ($20, $10) credited once each ($19.12 + $9.41 after fees), but up to
  ~1 min late: Stripe sends "paid" before the fee (balance transaction) exists → hub 500 → Stripe retry
  backoff. Fix (c0c3f58a): webhook waits up to 2×1.5 s for the fee, and `charge.updated` (added to the
  endpoint) credits when the fee lands. Failed deliveries now say why in Stripe's log. Tests 56/56.
- 2026-12-18 ~05:50Z: ADMIN_SUBS moved to a secret (Tom's sub). **Private testing** (e77b7e5b): while Stripe uses
  a test key, only ADMIN_SUBS/TESTER_SUBS can sign in, use devices or web sessions (test credit buys real
  Google usage). Live key opens sign-up. Billy uses the hub only with no Gemini key of its own: Tom's Billy
  still has his key, so his request went direct (no hub charge). Balance $47.35 from 4 test top-ups.
  BEFORE LAUNCH: delete test-mode payments/credit (ledger, payments, balance) when switching to live keys.
- 2026-12-18 06:22Z: **First hosted usage works end to end.** Billy (no own key) → hub → Gemini 3.8 Flash: one
  question = 2 calls, 7,268 + 6,569 tokens (mostly Billy's prompt + tools in), charged $0.0078 + $0.0050 =
  $0.0127, consistent with $0.75/$3.75 per M. Balance 47.35 → 47.337264; spend_day tracked. P7 item done.
- 2026-12-18 ~06:40Z: **One build, choose per app** (P4 done):
  - Face (97fdc54): settings → AI and models → *Google services*: Auto / Watch Hub / My own keys
    (`apiSource`). gmaps.js routes Routes, Places (search + photo), Geocoding and Static maps (trip
    picture + drive tiles) via `/p/<service>/` with the device token; your key never goes to the hub.
    The AI provider follows it (a Claude/ChatGPT picked by name still wins). Tests 283/283.
  - Pebble Maps `hosted` (2c70062): same 3-way select in the key section (messageKey `apiSource`,
    appended); status says "Using Watch Hub" / "not linked yet". Tests 56/56.
  - Billy `hosted` (1111a76): checkbox "Use Watch Hub for Billy even with my own keys" (clears chat
    history when turned on). Compiles, unit tests pass; CI builds dev-hosted APK.
  The face/Maps only get the hub link if Billy's "Use with …" boxes are ticked (sent on the next open).
- 2026-12-18 Pebble Maps settings rework (`hosted` 9c17e40). Top card: "Bring Your Own APIs" /
  "Use Watch Hub with Billy Companion" (pmsource, apiSource own|hub; old 'auto' resolves to hub when
  linked with no key, else own). Hub mode hides the key card (body.pm-hubmode .pm-api) and shows
  "Disable Watch Hub to view API settings". Key status + guide + key box + check share one card;
  simplified Google Cloud pictures in steps 2-5; settings split into smaller cards; help folded.
  Render tool: scratchpad pm_render.js (openAll option). Tests 56/56, pbw built.
- 2026-12-18 Mirror from phone (Billy `hosted` 52b33e0, Pebble Maps b5ae593). Fixed: 90 s "ours" window
  blocked the next phone trip; first guidance lost while Pebble Maps opened. Destination for phone-started
  trips: Billy reads the user's Google My Activity (Maps) in a hidden WebView with the Gemini web sign-in.
  RULE CHANGE (user-approved): the Google web sign-in may now also go to myactivity.google.com (still
  Google only; data stays on the phone; WebView limited to myactivity + accounts; cache/storage wiped after
  each look; log keeps counts + chosen place only). Optional accessibility reader (Google Maps only) kept.
  Pebble Maps: early guidance buffered; "Home"/"Work" follow trips use the favorite of that name.

### Billy Companion as the hub for every watch app (settings overhaul)
- Billy Companion now has bottom tabs: **Setup** (Watch Hub with a per-app choice, your own keys, phone access, Google, your Gemini account, links to the apps), **Billy**, **Maps**, **AdaptiveInfo**.
- Each app tab shows that app's own settings, kept in step both ways through the watch. Protocol: `docs/SETTINGS-SYNC.md` (app-owned schema, values, `hi`/`get`/`set`; no secrets ever; the app refuses keys outside its schema; changes wait in Billy until the app is open).
  - Face: CX kind 6 (`watchface/src/pkjs/remotesettings.js`, 9 sections, 36 keys); the page's save path is now `saveSettings(patch)`, shared with Billy's changes.
  - Pebble Maps (`hosted`): relay num 4 in 110-byte parts (`src/pkjs/remotesettings.js`); `applySettings()` is the old webviewclosed body, shared with Billy's changes.
  - Billy watch app: the watch reports all its settings after any change (settings.c), Billy's phone code and Billy Companion record them; Companion sends changes as plain settings keys.
- Ticking Pebble Maps or the watchface under Watch Hub in Setup also sets that app's own `apiSource` (hub/own).
- Every app still works alone: no Billy means no new messages (face) or one tiny `hi` (Pebble Maps).
- Wording: the "about 10 minutes" setup estimates are gone (Billy, Pebble Maps); Watch Hub is described as the easy, premium way.

### Face: your Gemini account first for the background writing (cost)
- Tom: the face was costing $20+/month in API calls. The face's background writing (screen plan, card wording, Gather's lists) is plain text in, JSON out, so it now goes to your own Gemini account first (Billy's sign-in, or pasted cookies), free per call; your key or Watch Hub is the fallback (account fails, answers without JSON, rests 10 min after a failure, or after 200 in a day). Setting `aiAccountFirst` (on by default), in config.html and Billy's AdaptiveInfo tab.
- The chat and the shake menu stay on the API (they need function calling and speed).
- Privacy: the account is the person's own Google, so it gets the full prompt; on Watch Hub the fallback sends only the labels version (`opts.private` + `opts.onHub` in agent.ask), and with no labels version nothing goes to the hub. Tested in tests/aiweb.test.js.
- Risk noted to Tom: unofficial use of the consumer Gemini site; the daily cap keeps it gentle.

### Pebble Maps: map places from OpenStreetMap (cost)
- Why: one day of Watch Hub use cost $2.43 at list price, almost all of it map dots. Each map view made a Nearby Pro + Text Pro call per kind (≈$0.26), and the dots were never kept between app opens.
- New `src/pkjs/osm.js` (PebbleMaps `hosted`, 9e0d8aa + 7025036):
  - One Overpass query per map area, stored on the phone for 3 days.
  - Opening hours parsed for "Open now".
  - Backoff from 2 to 32 min, one request at a time.
  - Mirror switch after a server fails (overpass-api.de, then private.coffee, then kumi.systems).
- Setting `poiSource` (Automatic / OpenStreetMap / Google), synced to Billy. Automatic means OSM with Watch Hub and Google with your own key.
- Tapping an OSM dot runs one Google Text Search by name nearby (≤250 m) for details, and falls back to the OSM tags. OSM attribution is in the footer and help.
- **Replaced (b03853c): Overpass gave no dots on the phone.** overpass-api.de refuses unnamed clients (406 since June 2026; a phone web view can't set User-Agent) and blocks cloud IPs, Cloudflare included (521). The mirrors (private.coffee, kumi) had lost their databases.
  - Dots now come from OpenFreeMap vector tiles (tiles.openfreemap.org: free, no key, no limits, CORS, CDN-cached): the "poi" layer of z14 tiles, read by the new `src/pkjs/mvt.js`.
  - The tile address comes from the TileJSON at /planet, kept for a day; a 404 looks it up again.
  - Checked live from the sandbox: Capitol Hill gave 100 restaurants, 71 coffee, 69 bars and 50 other places (68 KB stored).
  - Tiles carry no opening hours, so "Open now" keeps OSM dots. MAX_RADIUS is 1.5 km (at most 3x3 tiles); no download below zoom 14.
  - Watch Hub has no OSM route; one was tried and reverted.

### Billy never heard the face (fixed 0b523a0 + Billy e49fa83)
- The Core app (libpebble3 `PebbleKit2.kt`) passes a watch app's AppMessages only to the Android packages listed in its appinfo `companionApp.android.apps`. Pebble Maps listed Billy; the face didn't. So no HELLO ever reached Billy: no settings tab, and no Gemini through Billy (web-first AI never ran).
  - The face's package.json now names Billy, and both apps set `"required": false`, which avoids the "needs a companion app" error for people without Billy (the default is true).
- Billy now Acks every message from the face UUID. It used to Nack non-CX messages, and the Core app forwards that reply to the watch as a failed send.
- After installing: the Core app may ask once to allow Billy Companion to talk to AdaptiveInfo (it asks per package).
- Icons: the face's menu icon is a real Round 2 render (two tall cards over two wide, cards blank) shrunk to 25x25. Billy's tabs use each app's own icon as is: Billy's goat and cog, Pebble Maps' menu icon, the face's. (The first, hand-drawn set was dropped at Tom's request.)
- Still silent after that, with the Core app's permission ("Exchange messages with" Billy Companion, which is needed) already given. **The cause: Billy looked for the face's `cmd` under key 10000; it is 10003.** The SDK's `process_message_keys.py` numbers array keys first (`widget[3]` takes 10000-10002), then the rest in package.json order. So Billy ignored every message from the face since the link was written, and sent its own under a wrong key. Fixed in Billy ddb692c.
  - Guarded by `tests/companionkeys.test.js` (face) and `FaceLinkTest.kt` (Billy). New message keys go at the end of the list and never as an array.
  - Diagnostic, times and counts only: `companion.check()` (settings, Your Gemini account, "Billy Companion connection check") and Billy's AdaptiveInfo tab ("Connection check"). Steps: face says hello, watch takes it, watch passes it on (CX_UP, which PKJS hears too), Billy answers.
  - Parts of a long message go one at a time: the next once the watch is heard passing this one on, else after 250 ms. The watch also carries on after a failed send (comm.c).
  - Confirmed on Tom's phone 2026-12-23: the face shows in Billy. (Gemini writing the screen through it: not yet confirmed.)

### Ski: the whole trail map in the card
- Was: a map centred on you, 1.1 km across, cropped to whatever card it landed in; and no map at all while standing still if the agent had cards.
- Now: map value -4 (an area map). The phone fits every run and lift of the ski area (its landuse=winter_sports outline, else 2.5 km around; nothing over 6 km away) into the 256 square, you as one MS_HERE point first, and loosens detail until it all fits in 4 KB (`maps.area`). The watch fits that square into the card clear of its words, as the trip card does (`draw_trip`), so nothing is cropped.
- The ski screen: the map, three rows on top, always. The row left is a lift on hold or a road closed, else the weather and new snow.
- Gather's mountain pass (`knowledge.js`), only while you're at a named ski area: a web search for today's lift holds, closures, avalanche control, roads and resort news there, every 45 min. Items are `mountain:*`; importance 5 outranks the weather. They only show at the ski area, and their title says the news in one row (`headline`, `pack.js`).

### Is a card still true, does it matter here, does it say anything? (`relevance.js`)
- Tom: "Manito Park / Manito Park neighborhood" as a card; and "your car, a mile away" while home with the car in the driveway. The cause was general: nothing knew how old a fact was or whether anything since had overtaken it.
- Every card, whoever made it, is weighed in `compose.build`, and the AI's own cards again in `arrange`:
  - *Age.* `seen` (last checked), `asof` (the date of the email it's from), `when` (a set time holds until it passes). Each kind has how long it's good for and when it's gone (HOLDS). In between, `cap` limits its usefulness, whatever the AI scored it.
  - *Unconfirmed.* Gather asks each question again and names what it listed before. An item left out of an answer that found other things counts as `missed`: once halves it, twice drops it (a set time ahead: fades slower). The same answer again counts as checked (`stillSo`).
  - *Moot.* A place you're at; a place you know well (near home or work, or a regular stop) unless its words have a time or number.
  - *Says too little.* A suggestion needs 3 telling words beyond its title, or a number (a number counts 2). "Neighborhood", "park", "nearby", "lovely" don't count.
- Where the car is (`whereCar`): the newest word wins, the car's own reading or where a drive ended; void once you've ridden faster than feet go, or are far off without the steps to have walked. Nothing about walking back to it at home or work. An asleep car counts as looked at (`tesla.whereabouts`).
- Two rows for words: a card an AI wrote, with nothing on it but words, never gets one row (unless you pinned or liked that shape). A live value ("No meetings left / Clear until 5pm") keeps one row only where all of it fits.
- The screen AI is told each fact's age and to score doubtful, overtaken or pointless ones low; the ideas question no longer asks what the area is known for.
- What was left out, and why, is in the phone log ("left out: ...").
- Sim, 3000 screens without a defect: gabbro 2973 (was 2969), emery 2951 (was 2957).

### Watch Hub usage, checked 2026-12-23
- About $2.16 on 12-18, then $0.44, $0, $0.54 and $0.19 a day: OSM dots ended the Nearby Pro calls. What's left is Billy's place searches and static maps. Hub AI: 2 calls, ever.
- The face has never used the hub (it runs on Tom's own keys), and couldn't use Gemini through Billy until the key fix above.

### No holes beside a half-width card; long questions to Billy
- Tom saw a big gap at the top right. Reproduced with a card pinned to a half-width shape and only word cards to go with it; the two-row rule made that more common. `closeHoles` (pack.js) runs after packing: the card takes the full width, or one above or below the hole grows into it. A pinned shape gives way only then; a shape rated -10 is never used. Random pins and dislikes, 2500 screens each: half-empty rows gabbro 61 -> 0, emery 75 -> 0.
- The screen prompt is 16+ parts over Bluetooth. The 20 s wait for Billy's "working on it" now starts when the last part has gone, and the account gets 150 s in all (was 90) before the API answers instead.

### Stars and miles on a hobby card; the menu icon
- Tom saw "Pebble card pipeline · 4.2 stars (733) 6.87 mi": an idea to do at home. Every idea's "place" (here almost certainly "home") was searched in Google Maps and the first result taken as is.
- Now (gplaces.js): only a particular place's name is looked up (`named`); the result must have that name (`sameName`, for kept results too); and the card must say the name (`mentions`), or it gets no stars.
- "Work on <the project> at home" no longer counts as saying something, and the ideas question asks for the actual next step.
- Menu icon redrawn at Tom's request: bold black lines, three cards and the lens, drawn by `watchface/icons/menu_icon.py`; Billy's AdaptiveInfo tab uses the same file.

### Side-by-side cards, a trip's name, and two off switches
- Tom: weather and an event side by side show an icon each; stacked, the same room holds the forecast and a sentence. pack.js `halfOk`: a card is as wide as the screen unless a half-width shape is pinned or rated above all its wide ones, or the card is only a value and its label (one cell). Lab, 2,000 screens: with half-width cards 435 -> 0 (gabbro), 128 -> 0 (emery); cards a screen 2.39 -> 2.25 and 2.26 -> 2.22; no half-empty rows.
- "Work ends / he" on the trip card was "Work ends / head home" cut at 14 characters. `text.shorten` cuts at a separator or a word; a trip that ends within 200 m of Home is called Home.
- `shakeMenu` and `driveMode` settings (settings page, Billy's tab, the assistant). Menu off: message key `menuOn` 0, the watch ignores shakes but for the light and scrolling. Driving off: never the driving view; `ride()` still notes where the car is parked and records the trip. The old "Driving (map)" situation became `driveMode` (store.js moves a saved off).

