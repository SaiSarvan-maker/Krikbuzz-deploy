# Krikbuzz Live architecture

## System diagram

```mermaid
flowchart LR
  Browser[React + Vite client] <-->|HTTP API / native WebSocket| API[Fastify modular monolith]
  API --> Auth[Auth and roles]
  API --> Match[Match, scorebook and rules]
  API --> Fan[Predictions, leaderboard and chat]
  API --> AI[AI adapter: Gemini / Groq / OpenRouter]
  API --> Feed[Licensed Sportradar adapter / optional public-page fallback]
  API --> PG[(PostgreSQL)]
  API --> Local[(SQLite local fallback)]
  API -. optional pub/sub .-> Redis[(Redis)]
  Simulator[Demo simulator] --> Match
  Feed --> Match
  Match --> PG
  Match --> Hub[Ordered event hub + replay]
  Hub --> Browser
```

The backend is one deployable Fastify process, organized by feature modules. PostgreSQL is the production database. SQLite is the local fallback when `DATABASE_URL` is absent. Redis is optional and bridges WebSocket events across backend instances; it does not replace durable event storage.

## Data model

- `users`: unique email, display name, password hash, role (`fan` or `admin`) and creation time.
- `matches`: match identifier, name, venue, status and serialized score state.
- `balls`: `(match_id, seq)` primary key, source cycle, innings, over and serialized delivery. The monotonically increasing `seq` drives HTTP replay and WebSocket ordering.
- `predictions`: match/cycle/innings/over/user, bucket and settled points; a unique key prevents duplicate predictions for one user and over.
- `chat`: match, user identity, message and creation time. `chat_attempts` supports the per-user/match rate limit.
- `summaries`: match/cycle/innings and selected scorebook-derived highlights.
- `push_subscriptions`: user, match and browser push subscription (VAPID private key remains server-side).

## Event and reconnect flow

1. The simulator or feed adapter normalizes a delivery and allocates its local sequence.
2. The scorebook stores the event and updates the scorecard before publication.
3. The hub emits the exact WebSocket envelope with `type: "ball"` and increasing integer `seq` to subscribers. Redis can relay the event to other instances.
4. A reconnecting client opens `/ws?matchId=<id>&since=<seq>`. The server replays stored later events in sequence order while queuing concurrent live events, then drains the queue. A slow socket is closed and must reconnect from its last sequence.
5. `GET /api/matches/:id/balls?since=<seq>` is the HTTP catch-up path.

Ordering and replay cover events observed and persisted by this service. They cannot recover deliveries omitted or revised by an upstream provider.

## API contract

These required paths and names are kept as written:

- `GET /api/health` → `{"status":"ok"}`
- `POST /api/auth/signup` with `{email,password,name}`; `POST /api/auth/login` with `{email,password}` → `{token,user}`
- `GET /api/matches`; `GET /api/matches/:id/balls?since=<seq>` → `{balls:[...]}`
- WebSocket `/ws?matchId=<id>&since=<seq>`; each delivery message has `type: "ball"` and an increasing integer `seq`
- `POST /api/matches/:id/predictions` with `{innings,over,bucket}`; bucket is `0-5`, `6-10`, or `11+`
- `GET /api/matches/:id/leaderboard`; `POST /api/matches/:id/chat` with `{text}`; `POST /api/matches/:id/ask` with `{question}` → `{answer}`
- `POST /api/matches/:id/simulate` requires an authenticated admin bearer token

Additional paths (live-provider matches, chat history and push setup) are listed in `services/backend/src/app.ts`.

## Trade-offs and limits

- The modular monolith keeps scoring, persistence and fan routes in one process and makes local operation straightforward. It is not independently scalable by feature.
- PostgreSQL transactions and advisory locks protect shared score writes. SQLite is convenient for development but is not a multi-instance production store.
- Redis pub/sub enables cross-instance fan-out, but each process still polls the external feed. Use a single ingestion leader until distributed polling ownership and provider deduplication are production-tested.
- Replay reads durable events from the database. At very high fan counts, database replay, connection memory, egress and a single hub's socket limits will become bottlenecks; no 100,000-client guarantee is claimed. Load testing and likely a managed WebSocket tier or sharded hub are required before that target.
- AI is optional and non-authoritative. Scorebook calculations produce facts; model output is bounded and checked, with deterministic fallback or refusal. Numeric checks do not prove all semantic claims.
- The public-page Cricbuzz bridge is an optional, unofficial fallback, not a licensed or guaranteed source. Production live coverage requires a data contract with the provider.
