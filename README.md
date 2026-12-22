# Krikbuzz Live

Phase 0.2 engineering foundation for a React/Vite frontend and Fastify backend in an npm workspaces modular monolith.

## Requirements

- Node.js 24 and npm 11
- Docker with Docker Compose

## Local setup

1. Copy `.env.example` to `.env` and adjust local values if needed. It contains development placeholders only.
2. Run `docker compose up -d` to start PostgreSQL and Redis.
3. Run `npm install` at the repository root.
4. In separate terminals run `npm run dev:backend` and `npm run dev:frontend`.
5. Open the Vite URL printed by the frontend; the API health route is `http://localhost:3001/api/health`.

Useful checks: `npm run typecheck`, `npm run build`, and `docker compose config`.

## Workspace map

- `apps/frontend`: React + Vite UI shell.
- `services/backend`: Fastify modular monolith API and native WebSocket integration boundary.
- `packages/shared-types`: cross-boundary TypeScript types.
- `packages/validation`: validation result contracts and future shared schemas.
- `packages/cricket-rules`: cricket domain rules boundary; no gameplay is implemented yet.
- `packages/event-contracts`: event message boundary for future realtime transport.

See [docs/architecture.md](docs/architecture.md) for boundaries and data flow.
