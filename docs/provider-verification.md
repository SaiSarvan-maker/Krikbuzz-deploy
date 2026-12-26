# Provider verification

The tests use deterministic provider doubles, so they run without API credit,
a live match, or network access to either provider.

## OpenRouter

The adapter test confirms that the backend sends the configured bearer
credential, model, URL and prompt, then reads a valid chat completion. Other
tests cover a successful completion, a 429 response, and an absent key.
Commentary and factual answers fall back to scorebook text. Highlights use
stored facts. Moderation blocks uncertain responses when the model is
unavailable and still applies the local block list with no key configured.

The endpoint and model must return the OpenAI-compatible chat completion
shape. A real request needs provider quota. HTTP 429 during the live check
proves the account or model could not serve that request at that time. It
does not test or disprove the successful response path covered by the mock.

## Sportradar

Tests cover normalized extras, ordered ingest, deduplication, revisions,
sequence-preserving corrections, a successful empty live schedule, a
throttled schedule, and a recorded completed timeline. An empty schedule
with HTTP 200 reports zero live matches. A completed replay remains available
for scorecards and ball replay and is excluded from the live-match list.
No historical delivery is presented as an active live match.

HTTP 429 is recorded as a provider error. It is not interpreted as a
successful empty schedule. Sportradar documents 429 as either QPS throttling
or an exceeded request quota. Check the response error type or body and the
account usage log to distinguish them. See [Sportradar rate limits and
quotas](https://developer.sportradar.com/getting-started/docs/bp-rate-limits-and-quotas)
and [response codes](https://developer.sportradar.com/getting-started/docs/response-codes).

## Run locally

```powershell
npm run typecheck
npm test
```

The backend provider tests run with the full backend suite. Live provider
checks are separate and require usable credentials. They are unnecessary to
validate the deterministic code paths above.
