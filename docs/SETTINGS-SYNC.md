# Watch settings channel (v1)

Billy Companion (Android) shows the settings of Pebble Maps and the AdaptiveInfo watchface in its
own tabs and keeps them in step with each app's own settings page. Each app stays the **owner** of
its settings: it describes them (a schema), stores them, checks every change and applies it exactly
as its own settings page would. Every app keeps working with no Billy and no Watch Hub.

Billy never sees secrets: no API keys, tokens, sign-ins, cookies or connector links are ever in a
schema or in values. The app refuses any key that is not in its schema.

## Messages

All messages are JSON objects with a type `t`.

From the app to Billy:

| `t` | When | Body |
|---|---|---|
| `hi` | The app's phone code starts (the watchface waits for Billy's first HELLO_BACK, so a face without Billy sends nothing new) | `{"t":"hi","sv":"<schema version>","vh":"<values hash>"}` |
| `settings` | In reply to `get` or `set`, and after the person saves the app's own settings page | `{"t":"settings","sv":..,"vh":..,"values":{..}, "schema":{..} (only when asked: get.have != sv), "ok":[keys] and "bad":[keys] (only in reply to set)}` |

From Billy to the app:

| `t` | Body | The app answers |
|---|---|---|
| `get` | `{"t":"get","have":"<sv Billy has cached, or ''>"}` | `settings`, with `schema` when `have` differs from its `sv` |
| `set` | `{"t":"set","values":{"key":value,...}}` | Applies each valid key, then `settings` with `ok` and `bad` |

- `sv`: a short string that changes whenever the schema changes (for example the app version plus a schema number).
- `vh`: a short hash (8 hex digits, any stable hash) of the current values; it changes whenever a value changes.
- Billy, on `hi`: sends its pending `set` if it has one; otherwise sends `get` when `sv` or `vh` differs from what it has cached.
- The `values` in a `settings` message are the truth: `ok` means a key was accepted, and the app may store something slightly different (Pebble Maps forces the button layout while touch is off). Choice values are sent back as the app stores them (Pebble Maps stores strings such as `'10'`).
- Billy keeps a change pending until a `settings` reply lists the key in `ok` (or `bad`), and resends it on the next `hi`.

## Schema

```json
{"title":"Pebble Maps","sections":[
  {"title":"Getting around","help":"optional line under the title","items":[
    {"key":"defaultMode","type":"choice","label":"Travel mode","options":[["drive","Drive"],["walk","Walk"]]},
    {"key":"avoidTolls","type":"toggle","label":"Avoid tolls","help":"optional"},
    {"key":"hideAfter","type":"number","label":"Hide after","min":2,"max":30,"step":1,"unit":"s",
     "if":{"key":"autoHide","eq":true}},
    {"key":"homeName","type":"text","label":"Name","max":40},
    {"type":"note","text":"A line of text, no setting."}
  ]}
]}
```

- Types: `toggle` (boolean), `choice` (one of `options`, each `[value,label]`; values are strings or numbers, as the app stores them), `number` (min, max, step, optional unit), `text` (max length), `note`.
- `if`: show the item only while another value equals `eq` (or is one of `in: [..]`).
- `values` holds exactly the schema's keys.
- Keep labels short; help is optional. Leave out anything that needs the app's own page (pictures, key tests, favorites lists) and every secret.

## Transport

**AdaptiveInfo watchface**: the existing CX channel (`watchface/src/pkjs/companion.js`, Billy's `FaceLink.kt`), new kind `SETTINGS = 6` in both directions (face to Billy as CX_OUT/CX_UP, Billy to face as CX_DOWN/CX_IN), JSON in parts of at most 400 bytes as for the other kinds.

**Pebble Maps**: through the watch's relay (src/c/comm.c, unchanged C):
- Billy to app: `CMD_MIRROR` (32), `num` = 4 (SETTINGS).
- App to Billy: `CMD_RELAY` (33, the watch sends it on as CMD_RELAY_OUT 34), `num` = 4 (SETTINGS).
- Each part: `text` = at most 110 UTF-8 bytes of the JSON (never cut inside a character), `mode` = part index from 0, `flags` = id * 256 + part count (id 1..8000000, count 1..255). The watch carries `flags` in `idx` on the way through (Billy reads key 10002; the app's JS reads `p.idx`).
- Senders wait about 200 ms between parts (the watch's queue is 4 to 6 messages). Receivers put parts back together by id and forget unfinished ones after 60 s.
