# Walkthrough preparation

## Show the experience

Open the demo, choose a favorite side and enable sound. A boundary, wicket or result triggers a scene and a crowd cue. The crowd meter decays between events. The winning crest receives confetti and the losing side gets a quieter musical phrase. The team register shows the available marks. The live teams are fictional.

## Explain reconnects

Each delivery has a monotonically increasing sequence. The browser remembers the last ball received and sends it when reconnecting. The server replays the stored gap in order, then resumes live delivery. Replayed balls update the score without replaying old celebrations.

## Explain AI grounding

The scorebook computes the answer before any model call. Unsupported questions are refused. A model may rephrase the result, and numeric checks reject numbers absent from the source. This is a useful guardrail, with remaining risk from unsupported nonnumeric claims. Commentary is asynchronous and falls back to a scorebook line.

## Explain scale

The in-process hub fans out to connected sockets. Optional Redis distributes messages between instances and coordinates the simulator. At 100,000 fans, socket memory, network egress and slow clients become pressure points. SQLite write contention and shared storage also limit scale. Move durable writes to PostgreSQL, use a durable ordered stream, partition rooms across gateways, add backpressure and load test before claiming the one-second target at that scale.

## Where to look

Start with `services/backend/src/book.ts`, `hub.ts`, `facts.ts` and `ai.ts`. Then open `apps/frontend/src/main.tsx`, `Moment.tsx`, `retro.css` and `crowd.ts`.

## Demonstrate the verification

- Run `npm test` and `npm run typecheck` for deterministic rules and contracts.
- Run `node --import tsx scripts/verify-postgres.mjs` for persistence and
  migration against an isolated schema on the configured PostgreSQL server.
- Run `node --import tsx scripts/verify-distributed.mjs` for two backend
  processes sharing PostgreSQL and Redis, including reconnect and chat.
- Run `node --import tsx scripts/verify-ai-safety.mjs` for actual provider
  moderation, grounded answers and highlights. Provider calls may incur cost.
- Run `node --import tsx scripts/verify-local-browser.mjs --mobile --pwa --push`
  for an isolated browser test. Browser push requires a supported browser,
  VAPID configuration and outbound network access.

## Explain the measured limit

The two-instance integration test passed. The local sustained 50-client
baseline delivered all 6,000 messages with a 14.3 ms maximum. With the
configured hosted PostgreSQL connection, all 300 messages arrived in a
six-round run, but end-to-end maximum latency reached 3,644 ms. The test
includes database writes and failed its one-second target. See
[capacity measurements](capacity.md) for scope and next steps.

For a live feed, provider publication and polling add delay before the
WebSocket stage. Corrections retain their original sequence and late balls
receive a new one. Missing provider records are not treated as deletions.
