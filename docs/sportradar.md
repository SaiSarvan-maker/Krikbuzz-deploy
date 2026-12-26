# Sportradar Cricket v2

The server reads the key from `SPORTRADAR_API_KEY` or the existing
`SPORT_TRADER_CRICKETER_API` environment variable. Put it in the root
`.env` and restart `npm run dev`. Never put the key in a `VITE_` variable
or commit it. The browser talks only to the Krikbuzz API and WebSocket.

Set `SPORTRADAR_ACCESS_LEVEL=t` for a trial key (the default), or `p`
for a production key issued for Cricket v2. Access and coverage depend
on the account. A trial key does not grant public redistribution rights.
See [data licensing](data-licensing.md).

The server polls the official live schedule and each live match timeline
every 10 seconds, with up to four concurrent match requests. It stores
provider delivery IDs and assigns local increasing sequence numbers.
Reconnects replay stored deliveries before live messages. Scorecards
come from provider statistics and period scores. Commentary is persisted
with a scorebook fallback, then optionally rephrased asynchronously by
the configured model. Completed-innings highlights are selected only
from stored scorecard facts. Revisions update the stored ball at its original
sequence and broadcast a correction. Late arrivals receive the next local
sequence, preserving reconnect ordering. Settled prediction buckets are
recalculated after corrections. Provider deletions are not inferred from a
missing delivery in a response.

Live match IDs are included in the shared `/api/matches` list and support
`/api/matches/:id`, `/balls?since=N`, predictions, leaderboard, chat,
Ask and the shared WebSocket `ball` contract. A live over prediction
opens for the next over and is settled only after six clearly observed,
legal ball positions.

The provider's response cache and account limits can delay updates.
The one-second WebSocket fan-out target starts when Krikbuzz receives a
delivery, and does not guarantee one-second ground-to-screen latency.
Only matches marked live and covered by the account appear. A schedule
may contain upcoming matches without any live matches.

Run `node --import tsx scripts/verify-sportradar.mjs` for an authenticated
historical timeline and replay check. To select another covered match, pass its `sr:match:...` ID as
the first argument. This makes real provider requests and uses quota.

For PostgreSQL set `DATABASE_URL` to the local database connection
string. Without it the development SQLite fallback is used. Each backend
instance currently polls independently; use a single ingestion instance
until a leader is deployed to avoid consuming duplicate provider quota.

The frontend's offline shell can cache previously visited public match
data. Confirm that a provider agreement permits this local browser cache
for your intended audience and region.
