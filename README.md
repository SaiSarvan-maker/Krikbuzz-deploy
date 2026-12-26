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

### Local test accounts

For a fresh local run using the committed `.env.example`, the development admin is `admin@krikbuzz.live` / `pitch-admin-9`. These are public demo credentials for local development only; change or remove them before exposing an instance. Fans do not have a shared password: use **Sign up** in the app to create a fan account. The deployed service does not seed this admin unless `ADMIN_EMAIL` and `ADMIN_PASSWORD` are configured there.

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

## Feature status

| Feature | Status |
| --- | --- |
| Demo match, scorecard and sequenced ball feed | Implemented; demo simulator runs when `SIMULATOR=1` |
| Match HTTP API and native WebSocket replay | Implemented; source coverage and delivery depend on the configured cricket feed |
| Signup/login and fan/admin roles | Implemented; admin seeding is environment controlled |
| Predictions, leaderboard, chat and Ask the match | Implemented for stored matches; availability depends on database and feed state |
| AI commentary, grounded answers, highlight selection and moderation | Optional provider integration with deterministic fallback / refusal behavior; requires a working provider key for model-backed output |
| PostgreSQL and optional Redis fan-out | Implemented; Redis is for cross-instance delivery, not required for a single instance |
| Offline shell and wicket push | Implemented with browser support and push configuration requirements |
| Live real-world fixtures and 50-client / 100,000-client guarantees | Not guaranteed by this repository; requires licensed feed coverage and deployment load testing at the target scale |

## AI usage log

AI calls are made server-side only. Provider selection is Gemini, then Groq, then OpenRouter, using the environment variables documented in `.env.example`; provider keys are never sent to the browser. Commentary receives a single delivery payload and falls back to scorebook-generated text if the provider fails or the response fails the numeric audit. Ask the match first derives an answer or refusal from stored scorecard facts; the model may only rephrase an answer and numeric checks reject changed or added numbers. Highlight selection can choose among precomputed facts. Chat moderation uses a local blocked-term check and, when a provider is configured, a model verdict; provider failure blocks the message. Model calls have a six-second timeout. These are application safeguards, not a guarantee that every natural-language claim is semantically correct. The app does not persist a per-request AI prompt/completion audit log; `AI_DIAGNOSTICS=1` emits limited provider failure diagnostics without logging prompts or keys.

For a production-style local run, build the frontend and start the backend with `npm run start --workspace @krikbuzz/backend`. The backend serves the built frontend. Set a strong unique `JWT_SECRET`, remove development admin defaults and restrict access before exposing any instance publicly.

## Project guide

- [Architecture overview](ARCHITECTURE.md)
- [Architecture and data flow](docs/architecture.md)
- [Walkthrough preparation](docs/walkthrough.md)
- [Image and audio credits](docs/media-credits.md)
- [Live feed design and limitations](docs/live-feed.md)
- [PostgreSQL setup and migration](docs/postgresql.md)
- [Measured WebSocket capacity](docs/capacity.md)
- [Cricket data licensing](docs/data-licensing.md)

PostgreSQL is used whenever `DATABASE_URL` is set. `DATABASE_PATH` controls the SQLite fallback. Redis pub/sub is optional for local development and needed for cross-instance fan-out.
