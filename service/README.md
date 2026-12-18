# Watch Hub (working name)

One sign-in and prepaid, at-cost credit for the AdaptiveInfo watchface, Billy and Pebble Maps. The service
holds the developer keys (Gemini API, Google Maps Platform, Text-to-Speech); the apps call Google through its
proxy with a per-app device token. Personal data (email, calendar…) never comes here: see
[`docs/HOSTED.md`](../docs/HOSTED.md).

The name lives in one place: `SERVICE_NAME` in `src/util.js` (the website reads it from `/v1/config`).

```
service/
  wrangler.toml          Worker "watch-hub", D1 binding DB, static assets from public/
  migrations/0001_init.sql
  src/worker.js          router
  src/proxy.js           /p/<service>/... allowlist, key swap, metering
  src/cost.js            request -> micro-dollars (Gemini tokens, Maps SKU from field mask, TTS characters)
  src/prices.js          provider prices with source URL and date read
  src/auth.js            Google ID-token check, sessions, device tokens, one-time web links
  src/ledger.js          debits, usage
  src/billing.js         Stripe (fetch, no SDK): checkout, auto top-up, webhooks, refunds
  src/api.js             /v1 account API and admin
  src/util.js            helpers, SERVICE_NAME
  public/                website: home, pricing, privacy, terms, login, account, admin
  test/                  node:test, offline (D1 on node:sqlite, fetch mocked)
```

## Tests

```bash
cd service
npm test            # Node 22.13+ (uses node:sqlite); no network, no install needed
```

## Set up and deploy (owner)

Nothing below has been run yet. Do it in this order, test mode first.

1. **Database**

   ```bash
   cd service
   npx wrangler@4 login
   npx wrangler@4 d1 create watch-hub
   ```

   Put the printed `database_id` in `wrangler.toml` (replace the `00000000-…` placeholder), then:

   ```bash
   npx wrangler@4 d1 migrations apply watch-hub --remote
   ```

2. **Google sign-in.** In Billy's Google Cloud project: Google Auth Platform → Clients → Create client →
   **Web application**. Authorized JavaScript origin: your `PUBLIC_URL` (needed for the website button).
   Basic scopes only (`openid`, `email`); no Gmail/Drive scopes, so no verification. Billy Companion should request
   its ID token with this web client ID as the server client ID, so one ID is enough. If you also accept other
   client IDs, list them after the web one (the website uses the first).

3. **Vars** in `wrangler.toml` (not secret):
   - `GOOGLE_CLIENT_IDS` – comma list, web client first
   - `ADMIN_SUBS` (a **secret**, kept out of this repo) – comma list of Google `sub` values allowed on `/admin` (sign in once, then read your `sub`
     from the `accounts` table: `npx wrangler@4 d1 execute watch-hub --remote --command "SELECT id, google_sub, email FROM accounts"`)
   - `TESTER_SUBS` (secret, optional) – more Google `sub`s allowed during private testing.
   - **Private testing:** while `STRIPE_SECRET_KEY` is a test key (`sk_test_`/`rk_test_`) or missing, only
     `ADMIN_SUBS` + `TESTER_SUBS` can sign in or use the proxy (test-card credit would buy real Google usage).
     A live key opens it; `OPEN_SIGNUP = "no"` keeps it closed. `/v1/config` shows `private_testing`.
   - `PUBLIC_URL` – e.g. `https://watch-hub.<you>.workers.dev`, no trailing slash
   - `DAILY_LIMIT_USD` (default 5), `DEVICE_RATE_PER_MIN` (120), `MIN_TOPUP_CENTS` (500), `MAX_TOPUP_CENTS` (50000)

4. **Secrets** (never in files or chat). Use a separate, budget-capped Google Cloud project for the keys, and
   restrict each key to the APIs it needs.

   ```bash
   npx wrangler@4 secret put GEMINI_API_KEY      # Gemini API
   npx wrangler@4 secret put MAPS_API_KEY        # Routes, Places (New), Static Maps, Geocoding, Time Zone
   npx wrangler@4 secret put TTS_API_KEY         # Cloud Text-to-Speech (optional: falls back to MAPS_API_KEY)
   npx wrangler@4 secret put STRIPE_SECRET_KEY   # sk_test_… first, sk_live_… at launch
   npx wrangler@4 secret put STRIPE_WEBHOOK_SECRET
   ```

5. **Deploy**: `npx wrangler@4 deploy`.

6. **Stripe webhook**: Dashboard → Developers → Webhooks → Add endpoint
   `https://<PUBLIC_URL>/stripe/webhook`, events:
   `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `payment_intent.succeeded`,
   `payment_intent.payment_failed`, `charge.refunded`, `charge.updated` (sent when the fee lands). Copy its signing secret into `STRIPE_WEBHOOK_SECRET`.
   The account's API version must be 2022-11-15 or later (the code reads `latest_charge`).

7. **Smoke test**: open `/`, `/pricing`; sign in on `/login`; top up $5 with a Stripe test card; check
   `/account` shows the credit and the fee; link a device and call the proxy (below).

Rollback: `npx wrangler@4 rollback` from `service/` (the relay is a separate Worker and is not touched).

Observability (request logs) is off in `wrangler.toml` on purpose: request URLs carry locations (map centers,
geocoding coordinates). Turning it on would log them.

## Client API

All JSON. Our own errors are `{"error": {"code": <http status>, "message": "…"}}`; the proxy's errors are in
Google's shape `{"error": {"code", "status", "message"}}` so the apps' existing Google error handling shows them.
Money is integer **micro-dollars** (1,000,000 = $1) unless a field says `_cents`.

### Sign in (Billy Companion)

`POST /v1/auth/google` `{"id_token": "<Google ID token>"}` → `{"session": "hs_…", "account": {…}}`

The ID token's `aud` must be in `GOOGLE_CLIENT_IDS`. Keep the session token on the phone (it lasts 180 days;
sign in again to get a new one). Send it as `Authorization: Bearer hs_…`.

The website uses the same call with `"web": true` (from its own origin); that sets an HttpOnly cookie instead.

### Session endpoints (`Authorization: Bearer hs_…` or the website cookie)

| | |
|---|---|
| `GET /v1/me` | account (balance, auto top-up, flag), devices, last payments, refund requests |
| `GET /v1/usage?days=30` | `{total_micros, requests, by_app, by_service}` |
| `GET /v1/devices` | linked apps |
| `POST /v1/devices` `{"app": "face"\|"billy"\|"maps", "label"?}` | → `{"id", "app", "token": "hd_…"}`; the token is shown once |
| `DELETE /v1/devices/<id>` | revoke at once |
| `POST /v1/web-link` | → `{"url", "expires_in": 300}`: opens the website signed in, once (Companion's "Manage account") |
| `POST /v1/billing/checkout` `{"amount_cents"}` | → `{"url"}` of Stripe Checkout (min `MIN_TOPUP_CENTS`) |
| `POST /v1/billing/auto` `{"on", "amount_cents", "threshold_cents", "cap_cents"}` | auto top-up X / below / Y per month |
| `POST /v1/refund-request` `{"note"?}` | one open request at a time |
| `DELETE /v1/me` (or `POST /v1/account/delete`) | delete the account |
| `POST /v1/auth/signout` | end this session |

Website (cookie) calls that change things must carry our `Origin`.

Public: `GET /v1/config` (name, web client ID, top-up limits), `GET /v1/prices` (everything on the pricing page).

### Device token (`Authorization: Bearer hd_…`)

`GET /v1/me` → `{"device": {"id", "app"}, "balance_micros", "balance"}`

**Proxy**: replace Google's host with `<PUBLIC_URL>/p/<service>` and the API key with the device token:

| Service | Google host | Allowed |
|---|---|---|
| `gemini` | generativelanguage.googleapis.com | `GET v1beta/models` (free, listed models cut to those we price) · `POST v1beta/models/<model>:generateContent` · `POST …:streamGenerateContent` (`?alt=sse` or array) · `POST v1beta/interactions` (needs `"store": false`; no `previous_interaction_id`, agents, background or stream) |
| `routes` | routes.googleapis.com | `POST directions/v2:computeRoutes` |
| `places` | places.googleapis.com | `POST v1/places:searchText` · `:searchNearby` · `:autocomplete` · `GET v1/places/<id>` · `GET v1/places/<id>/photos/<ref>/media` |
| `maps` | maps.googleapis.com | `GET maps/api/staticmap` · `GET maps/api/geocode/json` · `GET maps/api/timezone/json` |
| `tts` | texttospeech.googleapis.com | `POST v1/text:synthesize` (Gemini-TTS and custom voices are refused) |

Example: `POST <PUBLIC_URL>/p/gemini/v1beta/models/gemini-3.8-flash:generateContent?alt=sse`.

- Any `key=` query parameter or `x-goog-api-key` header the app sends is dropped; ours goes in. Only
  `content-type`, `accept`, `accept-language` and `x-goog-fieldmask` are passed on.
- The body goes through byte for byte; the response comes back as Google sent it, plus
  `x-hub-cost` (micro-dollars; `pending` for a stream, charged when it ends) and `x-hub-balance`.
- Only Gemini models listed in `src/prices.js` are accepted (400 otherwise).
- Errors: `401 UNAUTHENTICATED` (token unknown or revoked), `402 CREDITS` (balance ≤ 0), `429 RESOURCE_EXHAUSTED`
  (more than `DEVICE_RATE_PER_MIN` a minute), `429 DAILY_LIMIT` (spent `DAILY_LIMIT_USD` today, UTC),
  `404 NOT_FOUND` (path not offered), `503 UNAVAILABLE` (no server key set). Google's own errors pass through and
  are not charged.
- CORS: `*` without credentials, so in-browser callers (settings pages) work with the Bearer token.

## How prices are computed

- **Gemini**: from `usageMetadata` (for streams: the last one seen while the stream passes through unchanged) or
  the interaction's `usage`: (prompt − cached − audio) × input + audio × audio price + cached × cache price +
  tool-use prompt × input + (output + thinking) × output; plus one Google Search charge per grounded request.
  Dated prices (e.g. a change on 2027-01-01) switch on the UTC date.
- **Maps**: one SKU per request, the highest the request could trigger. Places from the field mask (fields per
  tier from Google's data-fields page; `*` or unknown fields = top tier). Routes: Enterprise if the mask can return
  speed-reading intervals or toll info, or the body asks for `TRAFFIC_ON_POLYLINE`/`TOLLS`/two-wheeler; Pro for
  `TRAFFIC_AWARE(_OPTIMAL)`, waypoint optimization, more than 10 intermediates or location modifiers; else
  Essentials. Autocomplete is charged per request. Geocoding/Time Zone only when Google answers `OK` or `ZERO_RESULTS`.
- **Text-to-Speech**: characters (SSML tags count, `<mark>` doesn't) × the voice type's price; a request that names
  no voice is charged at the Chirp 3: HD price.
- Prices are the first paid tier. Google's free monthly allowances apply to the whole service, not per person.
- Everything rounds **up** to a whole micro-dollar. A request is checked against the balance before it goes out
  and charged after, so a balance can end slightly below zero; the next request then gets 402.

To update a price: edit `src/prices.js` (number, `READ` date), run `npm test`, deploy.

## Billing

- Top-up: Checkout Session, `mode=payment`, the typed amount, `payment_intent_data.setup_future_usage=off_session`,
  Stripe customer created once per account. On `checkout.session.completed` / `payment_intent.succeeded` the
  PaymentIntent is fetched with `latest_charge.balance_transaction` and the account gets amount − actual fee.
  If the fee isn't settled yet the webhook answers 500 and Stripe retries. One credit per PaymentIntent.
- Auto top-up: after a charge leaves the balance below the threshold, one `UPDATE … WHERE` claims X when this
  UTC calendar month's auto top-ups + X ≤ Y (and none is in flight), then an off-session, confirmed PaymentIntent
  with idempotency key `auto-<account>-<month>-<month total>`. A decline (or `payment_intent.payment_failed`) turns
  auto top-up off, flags the account and releases the claim.
- Refunds (v1, by hand): users press "Ask for a refund"; `/admin` lists requests. Refund in the Stripe dashboard;
  `charge.refunded` takes the refunded amount (never more than that payment's credit) off the balance and closes
  the request.
- Delete account: Google ID, email, Stripe IDs, sessions, devices and links go; the Stripe customer is deleted
  (removes the saved card); ledger and payment rows stay without a name.
- Credits never expire.
