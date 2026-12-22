# Architecture

Krikbuzz Live is a modular monolith: one frontend application and one Fastify backend application, with domain and contract code in internal npm workspace packages. The backend is not split into separately deployed services.

## Boundaries

- `apps/frontend` owns browser rendering and UI composition.
- `services/backend` owns HTTP routing, configuration, and future native WebSocket transport. Feature modules belong under its `src/features` directory.
- `packages/shared-types` carries simple types shared across app boundaries.
- `packages/validation` owns reusable validation contracts and schemas.
- `packages/cricket-rules` is the isolated domain rules boundary.
- `packages/event-contracts` defines typed messages independent of transport.

## Data flow

The browser calls the backend HTTP API. Future realtime messages use the backend's native WebSocket boundary and event contracts. Backend modules may depend on shared packages; packages must not import application code. PostgreSQL is the durable local database and Redis is available for future ephemeral/cache needs. Connection settings come from environment variables. An OpenRouter URL/key template is reserved for a future adapter; no AI behavior is included now.

Local PostgreSQL and Redis are defined in the root Docker Compose file with health checks and a persistent PostgreSQL volume. Deployment is outside this phase.
