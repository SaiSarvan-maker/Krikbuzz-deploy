# Live feed

When a Sportradar key is configured, the server uses the official Cricket v2
integration described in [Sportradar setup](sportradar.md). The public-page
bridge below is the fallback when no provider key is configured.

The home page lists matches whose state is In Progress on the public Cricbuzz live scores page. The server parses the structured Next.js page data without executing page scripts. This is a best-effort integration with a public website. It is not an official API, a license or a guarantee of coverage. Confirm data rights and obtain a supported feed before public or commercial use.

## Flow

1. The backend polls the listing and each in-progress match page. Polls run sequentially, with up to six detail requests in parallel.
2. Delivery metadata is normalized and stored in PostgreSQL when configured, or in the SQLite fallback, with a local increasing sequence. Existing source keys are deduplicated.
3. New deliveries are pushed through the WebSocket hub. The selected match subscribes using its last local sequence. Reconnects replay stored deliveries before live messages.
4. Scorecards refresh separately, at most every 15 seconds per match. Slow scorecards do not block delivery fan-out. The live score uses the match page's mini-score.
5. The browser updates its feed immediately and queues short visual and sound cues. Replayed deliveries do not trigger celebrations.

## Limits

- The public page is cached and may expose only a recent window of deliveries. Polling cannot promise sub-second updates from the ground or reconstruct missing balls after a long outage. The local sequence orders observed events, not every delivery ever bowled.
- Source corrections and events older than the last stored timestamp are not fully reconciled. A supported feed with stable delivery IDs and historical pagination is needed for exact catch-up.
- Prediction locking follows the observed source over. Source delay makes it unsuitable for fair real-money or competitive prediction without a trusted low-latency feed. An over with incomplete or ambiguous observed deliveries remains unscored.
- AI answers use stored scorecard fields and refuse unsupported questions. Live scorecard statistics can lag the mini-score.
- Local fan-out and SQLite are suitable for development. PostgreSQL and Redis support shared persistence and fan-out. The live bridge currently polls in each backend process, with database locking for deduplication. Production ingestion still needs a dedicated leader and an ordered durable stream.
- A match that disappears without a published result is marked unavailable. A result celebration is shown only when a winner can be identified from the source status.
