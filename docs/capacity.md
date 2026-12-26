# WebSocket capacity measurement

The local PostgreSQL-backed test used one Node server and a separate Node load-generator process on the same Windows machine. Node 24.18.0, PostgreSQL 17, 16 available logical processors, 16 GiB installed RAM. The database was a temporary local cluster. AI, Redis, simulator timers and external polling were disabled. Three synthetic deliveries were emitted through the scorebook and normal WebSocket hub per connection level.

Latency is measured in the load generator from sending the emit command until receipt of each ball. It includes IPC, database writes and local client processing. Every client received every tested ball through 15,000 connections.

| Fans | p95 ms | p99 ms | Max ms | Server RSS MiB |
| ---: | ---: | ---: | ---: | ---: |
| 50 | 7.7 | 7.7 | 7.8 | 105 |
| 250 | 18.7 | 19.3 | 19.4 | 91 |
| 500 | 28.9 | 30.7 | 31.1 | 99 |
| 1,000 | 47.3 | 48.7 | 49.2 | 108 |
| 2,000 | 96.2 | 104.1 | 105.3 | 114 |
| 4,000 | 178.6 | 191.2 | 194.3 | 158 |
| 6,000 | 266.0 | 285.2 | 289.0 | 166 |
| 8,000 | 368.7 | 388.4 | 395.2 | 174 |
| 10,000 | 438.4 | 459.7 | 466.9 | 248 |
| 12,000 | 560.5 | 577.8 | 588.0 | 256 |
| 14,000 | 641.5 | 666.6 | 675.0 | 265 |
| 15,000 | 710.6 | 762.9 | 773.7 | 269 |

At 16,000 connections the local generator hit `connect ENOBUFS`. The server's actual ceiling remains unknown. The highest completed level was 15,000 with all three rounds under one second. This is a short loopback test, not a production capacity guarantee. It excludes TLS, WAN latency, mobile networks, sustained load, chat, slow clients and multiple matches.

Run `node scripts/load-fans.mjs` for the SQLite-memory baseline. Set `PG_TEST_URL` to a disposable PostgreSQL database for the PostgreSQL test. The script creates and drops a unique schema. Set `LOAD_LEVELS` to a comma-separated list and `LOAD_ROUNDS` to the number of deliveries. Use separate machines for a realistic load generator and server.

## Sustained and hosted checks

The local SQLite baseline delivered all 6,000 messages to 50 clients
over 120 rounds at 250 ms intervals. Maximum latency was 14.3 ms and p95 was
3.2 ms. This is loopback delivery including the local write.

With the configured hosted PostgreSQL database, 50 clients received all 300
messages over six rounds after the atomic write optimization. End-to-end
p95 was 3,643.5 ms and maximum was 3,644 ms. The one-second end-to-end target
failed. This includes remote database round trips and serialized writes.
The run does not isolate WebSocket fanout after a committed ball. A previous
40-round hosted run also exceeded the target. Use
`node --import tsx scripts/verify-postgres.mjs --load-only` to repeat the
hosted check. This creates and drops a temporary schema on the configured
database. Set `VERIFY_LOAD_ROUNDS` to change its length.

For production, colocate ingestion and the database, measure commit and
fanout latency separately, and repeat with realistic TLS, network paths,
slow clients and traffic. A 100,000-fan deployment has not been verified.
