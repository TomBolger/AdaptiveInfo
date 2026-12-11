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

## Endpoints

| | |
|---|---|
| `POST /mcp/<id>.<secret>` | MCP (Streamable HTTP, JSON responses). Tools: `get_knowledge`, `upsert_items`, `remember`, `forget`, `get_screen`. |
| `POST /v1/sync` | Phone: `{since, screen, share, snapshot}` → `{rev, items, notes}` or `{same: true}`. |
| `POST /v1/connector` | Phone: new connector link; the old one stops working. |
| `POST /v1/forget`, `/v1/retire`, `/v1/wipe` | Phone: remove a note, retire an item, delete everything. |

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
