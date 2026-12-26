# Historical match replay

The replay server fetches a covered Sportradar match once and plays its
deliveries through the normal scorebook and WebSocket routes. It uses an
isolated in-memory database and listens on localhost. Your running app and
PostgreSQL data are unaffected.

## Watch a replay

Build the frontend with `npm run build`, then run

```powershell
node --import tsx scripts/replay-sportradar.mjs
```

Open the local URL printed in the terminal. The default interval is 2.5
seconds per delivery. Press Ctrl+C to stop. Choose a different covered
match using `--match=sr:match:ID`. The configured Sportradar key is
read from the root .env.

Use `--interval=100` for faster play. Use `--pause-at=40 --pause-ms=5000`
to pause before delivery 41, simulating a feed delay. The pause affects
the replay only. The source timestamps remain historical.

## Verify

```powershell
node --import tsx scripts/replay-sportradar.mjs --verify
```

This runs 50 local WebSocket clients, disconnects one and reconnects it
with its last sequence, checks score totals against the provider, and
exercises chat, Ask and predictions. It reports the maximum observed
local fanout time for connected clients. The check uses scorebook
commentary by default. Passing `--ai` enables model requests, which may
incur provider charges. Use `--ai-check` for one model commentary request
instead of enabling model calls for every delivery.

The replay generates intermediate scorecards from delivery data. It
cannot measure the provider's actual live publication delay. It also
does not test PostgreSQL or Redis because the replay uses isolated
storage and a local hub.
