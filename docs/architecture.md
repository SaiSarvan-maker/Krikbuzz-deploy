# Architecture

Krikbuzz is a modular monolith. The React application runs in the browser and the Fastify process owns HTTP, WebSocket connections and the demo simulator.

## Responsibilities

- `apps/frontend/src/main.tsx` owns the simulated studio. `LiveCentre.tsx` and `FanTools.tsx` implement provider-backed matches, fan actions, voice input and push opt-in. The production service worker caches the app shell and public scorecards.
- `apps/frontend/src/Moment.tsx`, `retro.css` and `crowd.ts` implement the animated broadcast scenes and Web Audio cues.
- `apps/frontend/src/teams.tsx` contains original demo crests and the team register.
- `services/backend/src/engine.ts` applies delivery rules and projects scorecards.
- `services/backend/src/book.ts` persists demo balls, users, predictions, chat and summaries through the async database layer. It serializes score updates and settles demo predictions.
- `services/backend/src/cricbuzz.ts` provides the fallback live-page adapter, stable local sequences, replay, scorecards and source prediction logic.
- `services/backend/src/sportradar.ts` ingests Cricket v2 schedules, delivery timelines and scorecards, normalizes and deduplicates events, settles live predictions, and queues grounded commentary and innings highlights.
- `services/backend/src/push.ts` manages opt-in VAPID wicket notifications. Push keys are server-only.
- `services/backend/src/hub.ts` distributes ordered messages and fills sequence gaps from storage. `redis.ts` bridges instances through Redis when configured.
- `services/backend/src/app.ts` exposes the HTTP and WebSocket routes. `auth.ts` handles password hashing and signed bearer tokens.
- `services/backend/src/facts.ts` answers supported questions from the scorecard. `ai.ts` optionally rephrases facts, generates commentary and moderates chat.
- `packages/` contains shared types, validation, cricket rules and event contract workspace boundaries. The current live scoring engine also has backend-local rules in `engine.ts`.

## Delivery flow

The simulator applies a delivery, updates the scorecard and stores its sequence number. The hub sends the committed ball to each match socket. Commentary is generated separately so model latency cannot hold up the ball. The client reacts to the live outcome using locally stored graphics and audio.

On reconnect, the client supplies its last sequence in `/ws?matchId=demo&since=N`. The server reads later balls in sequence order before releasing queued live messages. The hub checks for gaps and can replay from the scorebook. Slow sockets are closed for catch-up.

## AI and storage

Questions are answered by deterministic scorebook queries first. Unsupported questions receive a refusal. An optional model can rephrase an answer, and numeric checks reject new numbers. These checks do not prove every natural-language claim, so stronger semantic validation remains future work. Commentary uses delivery data and has a deterministic fallback. Chat has a local block list and optional model moderation.

PostgreSQL is selected through `DATABASE_URL`. The asynchronous database layer uses a connection pool and transactions with advisory locks for score updates and per-user chat limits. SQLite in WAL mode remains available as a local fallback. Redis distributes events and can coordinate a simulator leader. Each instance still polls the external feed, so deploy a single ingester until provider polling leadership is added. Multi-instance ingestion and durable event streams still require additional production testing.

The common match endpoints include live-provider matches. Provider WebSocket deliveries use the evaluator's `type: "ball"` message and carry `source: "live"`. Each has a local monotonically increasing `seq`. The stream guarantees ordering for events observed and persisted by this app, not events omitted by provider coverage or source revisions.
