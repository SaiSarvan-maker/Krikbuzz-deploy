# PostgreSQL

## Local setup

Start the Compose database with `docker compose up -d postgres`. Add this development connection string to the root `.env` and restart `npm run dev`.

```dotenv
DATABASE_URL=postgresql://krikbuzz:krikbuzz_dev@127.0.0.1:5432/krikbuzz
```

Use a strong unique password and your hosting provider's TLS connection string in production. The application creates its tables on startup. It uses a pool of up to 10 PostgreSQL connections per process. With no URL it uses the SQLite file selected by `DATABASE_PATH`.

For multiple instances, configure the same PostgreSQL database and `REDIS_URL` on each instance. Use one simulator leader. The Cricbuzz bridge still polls independently on each instance, and its public-page limitations remain.

## Copy existing SQLite data

Stop application writers and back up the SQLite file. Point `DATABASE_URL` at a fresh PostgreSQL database, then set `SQLITE_PATH` to the existing file and run the command below.

```powershell
$env:SQLITE_PATH = 'C:\\projects\\Krikbuzz\\data\\krikbuzz.db'
node --import tsx scripts/migrate-sqlite-to-postgres.mjs --confirm-empty-target
```

The script opens SQLite read-only, checks the target is empty apart from the seeded demo match, and copies records in one PostgreSQL transaction. It refuses a populated target and does not delete the source. Verify the counts and application login before retiring the backup. Existing SQLite data is never migrated automatically.

## Validation

For isolated integration tests, set `PG_TEST_URL` to a disposable PostgreSQL database with permission to create and drop schemas, then run `npm test`. The tests create unique schemas and remove them afterward. Never point load tests at a production database.
