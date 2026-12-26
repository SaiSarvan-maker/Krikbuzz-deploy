# Cricket data licensing

For a public cricket product, ask a provider for written rights covering your intended use. A trial API key alone does not establish redistribution rights.

## Sportradar

Start at the [developer portal](https://developer.sportradar.com/getting-started/docs/get-started) and read the [Cricket API overview](https://developer.sportradar.com/cricket/reference/cricket-overview). Sportradar describes Cricket v2 as official for ICC, ECB and Caribbean Premier League. Contact sales through its [sports data page](https://sportradar.com/media-tech/data-content/sports-data-api/) for a production quote and coverage agreement.

Ask for live ball-by-ball, delivery IDs, historical recovery, latency and coverage commitments, web and mobile display rights, storage, AI-derived commentary, fan predictions and geographic restrictions. Confirm rights for each competition and for logos and photos separately.

## Sportmonks

The [Cricket API](https://www.sportmonks.com/cricket-api/) offers token-based access and ball data. Review [pricing](https://www.sportmonks.com/cricket-api/plans-pricing/) and [coverage](https://www.sportmonks.com/cricket-api/coverage/). Create an account in My Sportmonks and create a token in settings for evaluation.

Its [terms](https://www.sportmonks.com/terms-of-service/) restrict commercial use and redistribution without prior written consent. Obtain that consent before exposing data to fans. Confirm polling limits and whether your use case needs a separate agreement.

## Cricbuzz

The Sportradar integration takes precedence when its key is configured.
See [Sportradar setup](sportradar.md) for access levels and limitations.

The current bridge reads the public [Cricbuzz live scores page](https://www.cricbuzz.com/cricket-match/live-scores). No official Cricbuzz developer key is configured. For permission to use Cricbuzz data, contact Cricbuzz through its [terms page](https://www.cricbuzz.com/info/terms?locale=en_us) and request a commercial data agreement. The public page bridge is best effort and should be disabled with `CRICBUZZ_LIVE=0` until rights are established.
