# AdaptiveInfo relay

The relay connects the AI that knows you (the **Collector**: ChatGPT, Claude, …) to the AdaptiveInfo watchface.

- The Collector runs on a schedule and reads your email, calendar and memory with its own access. It keeps a small
  **knowledge base** for your watch through this relay's MCP connector: deliveries, travel, things to bring, notes about you.
- The phone pulls the knowledge base on its normal beat and makes cards from it, along with everything the phone senses.

What the relay stores, per watch, in one Cloudflare Durable Object:

- **Knowledge items**: short summaries with an `about` key and a time window. Each expires at the end of its window,
  at most a week ahead.
- **Notes** about you, until you or the Collector removes them.
- **The current screen**: the titles and bodies of the cards on the watch, so the Collector can see what lands.
- **Your rough situation** (home, work, driving…) for an hour, only if you turn that on in settings.

It never stores API keys, sign-ins or email text.

## Deploy (Cloudflare, free plan)

```bash
cd relay
npx wrangler@4 login
npx wrangler@4 deploy
```

Wrangler prints the address, e.g. `https://adaptiveinfo-relay.<you>.workers.dev`. Put it in the watchface settings under
**Your assistant → Relay address**, tap **Make a connector link**, then:

1. Add the link as a custom connector:
   - **ChatGPT**: Settings → Apps & Connectors → Create. Custom connectors may need Developer mode, depending on your plan.
   - **Claude**: Settings → Connectors → Add custom connector.
2. Make a scheduled task there with the prompt shown in settings, every 30 minutes or as often as your plan allows.

## Google sign-in for the face (optional)

The face can sign in to Google itself (Settings → Your Google account) and read Gmail, Calendar and Tasks
read-only. The OAuth client belongs to whoever runs the relay. Its secret is kept as a Worker secret; tokens pass
through to the phone and are never stored here. One-time setup, in a Google Cloud project:

1. **APIs & Services → Library**: enable the **Gmail API**, **Google Calendar API** and **Google Tasks API**.
2. **Google Auth Platform → Data access**: add the scopes `gmail.readonly`, `calendar.readonly` and `tasks.readonly`
   (plus `openid` and `email`).
3. **Google Auth Platform → Clients → Create client**: type **Web application**, authorized redirect URI
   `https://<your relay>/google/callback`.
4. **Google Auth Platform → Audience**: add the Google accounts that will sign in as test users. Or publish the app:
   Gmail is a restricted scope, so an unverified published app shows a warning and is limited to 100 users. A
   project left in *Testing* may make people sign in again every 7 days.
5. Give the relay the client and deploy:

```bash
npx wrangler@4 secret put GOOGLE_CLIENT_ID
npx wrangler@4 secret put GOOGLE_CLIENT_SECRET
npx wrangler@4 deploy
```

`GET /google/config` then reports `configured: true`.

## Endpoints

| | |
|---|---|
| `POST /mcp/<id>.<secret>` | MCP (Streamable HTTP, JSON responses). Tools: `get_knowledge`, `upsert_items`, `remember`, `forget`, `get_screen`. |
| `POST /v1/sync` | Phone: `{since, screen, share, snapshot}` → `{rev, items, notes}` or `{same: true}`. |
| `POST /v1/connector` | Phone: new connector link; the old one stops working. |
| `POST /v1/forget`, `/v1/retire`, `/v1/wipe` | Phone: remove a note, retire an item, delete everything. |
| `GET /google/config`, `GET /google/callback` | Google sign-in: the client id for the phone's link; where Google sends the browser (holds the one-time code for ten minutes). |
| `POST /google/claim`, `/google/refresh` | Phone: trade the code (with its PKCE verifier) for tokens; refresh. Passed through, never stored. |

The phone authenticates with `Authorization: Bearer <phone key>`. That key is a random 256-bit value made on the phone
and never shown. The watch's id is a hash of it.

## Test

```bash
npm test
```

```bash
npm run dev
```

`npm run dev` starts a local relay on :8787. Try it with
`npx @modelcontextprotocol/inspector --cli <connector url> --transport http --method tools/list`.
