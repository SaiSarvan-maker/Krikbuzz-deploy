# Krikbuzz Live

A cricket match centre with a retro broadcast scorebook, live matches, live fan participation and an optional AI voice. The interface uses original SVG scenes for boundaries, wickets and match results.

## Run locally

Use Node.js 24 and npm 11 or newer. PostgreSQL 17 is recommended.

```sh
npm install
docker compose up -d postgres
npm run dev
```

Open http://localhost:5173. The backend listens on http://localhost:3001. Vite proxies API and WebSocket requests to it.

The backend reads the root `.env` if present. Copy `.env.example` to `.env` for a new checkout. For an existing checkout, add `DATABASE_URL=postgresql://krikbuzz:krikbuzz_dev@127.0.0.1:5432/krikbuzz` to use the local Compose database. Keep your existing keys and never commit secrets. Without `DATABASE_URL`, the backend uses local SQLite. Adjust the URL if the Compose port or credentials differ.

The demo runs without a model key. To enable a provider, set one of `GEMINI_API_KEY`, `GROQ_API_KEY` or `OPENROUTER_API_KEY` and restart the backend. Provider selection follows that order. Set the matching model variable if your account requires a different model.

Set `SPORTRADAR_API_KEY` in the root `.env` to use Sportradar Cricket v2. The existing `SPORT_TRADER_CRICKETER_API` name is also supported. Set `SPORTRADAR_ACCESS_LEVEL=t` for trial or `p` for production access, then restart the backend. See [Sportradar setup](docs/sportradar.md) for coverage, rights and latency limits.

The production frontend registers an offline shell and caches public scorecards you have opened. Voice questions use the browser speech-recognition feature when available. To enable wicket push alerts, generate VAPID keys with `npx web-push generate-vapid-keys` and set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and a real `VAPID_SUBJECT` in the root `.env`. Push needs HTTPS (localhost is accepted by browsers) and fan sign-in. Keep the private key secret.

Select a live match to open its scorebook, then choose a side and enable sound. Browsers require a user gesture before playing audio. The simulated studio remains available from the home page.

When no Sportradar key is configured, the optional Cricbuzz bridge reads publicly served page data. It is not an official or licensed Cricbuzz API. Set `CRICBUZZ_LIVE=0` to disable that fallback. Site changes, access restrictions and caching can interrupt it.

## Checks

```sh
npm run typecheck
npm test
npm run build
```

With network access, `node --import tsx scripts/check-cricbuzz.mjs --watch` checks source access, scorecards, ordered replay and observes two sockets for new deliveries. `node --import tsx scripts/check-live-browser.mjs` checks the live home and match view in headless Edge.

For a production-style local run, build the frontend and start the backend with `npm run start --workspace @krikbuzz/backend`. The backend serves the built frontend. Set a strong unique `JWT_SECRET`, remove development admin defaults and restrict access before exposing any instance publicly.

## Project guide

- [Architecture and data flow](docs/architecture.md)
- [Walkthrough preparation](docs/walkthrough.md)
- [Image and audio credits](docs/media-credits.md)
- [Live feed design and limitations](docs/live-feed.md)
- [PostgreSQL setup and migration](docs/postgresql.md)
- [Measured WebSocket capacity](docs/capacity.md)
- [Cricket data licensing](docs/data-licensing.md)

PostgreSQL is used whenever `DATABASE_URL` is set. `DATABASE_PATH` controls the SQLite fallback. Redis pub/sub is optional for local development and needed for cross-instance fan-out.
