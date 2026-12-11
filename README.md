# Uptime Monitor

A small backend service that watches a set of URLs, polls them on a schedule, records every check as time-series data, opens and resolves incidents automatically, and exposes a public status document.

**Live deployment:** [Uptime Monitor](https://uptime-monitor-palvett.onrender.com/) (API docs at `/docs`)

## Overview

- Register URLs to monitor, each with a polling interval and an expected status code.
- An in-process scheduler checks every active monitor when it is due, using `fetch` with `AbortSignal.timeout`.
- Each check is stored as `ok` / `status_code` / `latency_ms` / `error`. A wrong-status reply and a total failure (timeout, network error) are told apart.
- An up-to-down transition opens an incident, and recovery resolves it. Duplicate incidents are impossible.
- Reporting: keyset-paginated history, streamed CSV export, uptime % with average and p95 latency, incident history, and a public `/status` document.

## Tech stack

Node.js 24 (ES modules), Express 5, PostgreSQL, `pg`, Zod 4, `node:test`, Swagger UI (`swagger-ui-express`), ESLint and Prettier.

## Quick start

Requirements: Node 24 or newer, PostgreSQL 14 or newer.

```bash
git clone https://github.com/Palvett/Uptime-monitor.git
cd Uptime-monitor
npm install
cp .env.example .env        # then edit the database URLs
```

Create the databases (one for development, one for tests):

```sql
CREATE USER uptime WITH PASSWORD 'here enter your password';
CREATE DATABASE uptime_dev OWNER uptime;
CREATE DATABASE uptime_test OWNER uptime;
```

Apply the schema (and optionally the seed data), then start the app:

```bash
set -a; source .env; set +a
psql "$DATABASE_URL" -f src/db/schema.sql
psql "$DATABASE_URL" -f src/db/seed.sql     # optional demo data
npm run dev                                 # or: npm start
```

The server listens on `PORT` (8000 in the example file). Open `http://localhost:8000/docs` for the interactive API documentation.

## Configuration

All configuration comes from environment variables (see `.env.example`). They are validated with Zod at startup, and the app refuses to start if `DATABASE_URL` is missing.

| Variable | Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `production` or `test`. Stack traces appear in error responses only in development. |
| `PORT` | `3000` | HTTP port |
| `CORS_ORIGIN` | `http://localhost:3000` | Allowed CORS origin |
| `LOG_LEVEL` | `info` | Logger level |
| `DATABASE_URL` | required | PostgreSQL connection string |
| `TEST_DATABASE_URL` | none | Disposable database used when `NODE_ENV=test` |
| `CHECK_TIMEOUT_MS` | `5000` | How long a check waits for a reply before giving up |
| `SCHEDULER_TICK_MS` | `2000` | How often the scheduler looks for monitors that are due |

## Database

The schema is in `src/db/schema.sql`: `monitors`, `checks` (time series, indexed on `(monitor_id, checked_at)`) and `incidents`. Constraints enforce the rules: `NOT NULL` columns, `CHECK` on `interval_seconds` (10 to 3600) and `expected_status` (100 to 599), `UNIQUE` on `monitors.url`, foreign keys with `ON DELETE CASCADE`, and a partial unique index that allows at most one open incident per monitor.

`src/db/seed.sql` inserts two example monitors, one healthy and one deliberately failing.

## Running the tests

```bash
npm test
```

The suite uses `node:test` and runs against `TEST_DATABASE_URL` only. The test helpers refuse to run unless `NODE_ENV=test` and the database name contains `test`, because they drop and recreate the tables. A local mock HTTP server (answers 200, answers 500, or never answers) makes failures reproducible. The suite covers:

- the API contract (status codes 200, 201, 204, 400, 404, 409, keyset pagination, `/status`)
- failure handling: a non-2xx reply, a timeout and a refused connection each record `ok = false`, open exactly one incident, and leave the scheduler running
- incident recovery, and concurrent failures that cannot create duplicate incidents
- a SQL injection regression: hostile input is stored as plain text and the tables survive
- the OpenAPI document and Swagger UI being served

The pool is closed in teardown, so the process exits by itself. CI (`.github/workflows/ci.yml`) runs format check, lint and tests against a Postgres service container.

## API

Interactive documentation: `/docs` (raw spec at `/openapi.json`, source in `openapi.yaml`).

| Method and path | Purpose | Codes |
| --- | --- | --- |
| `POST /monitors` | Register a monitor | 201, 400, 409 |
| `GET /monitors` | List monitors (keyset paginated) | 200, 400 |
| `GET /monitors/:id` | One monitor | 200, 400, 404 |
| `PATCH /monitors/:id` | Toggle active, change interval or name | 204, 400, 404 |
| `DELETE /monitors/:id` | Remove a monitor | 204, 400, 404 |
| `GET /monitors/:id/checks?after=&limit=` | Check history, newest first | 200, 400, 404 |
| `GET /monitors/:id/checks.csv` | Streamed CSV export | 200, 400, 404 |
| `GET /monitors/:id/uptime?window=24h` | Uptime %, average and p95 latency | 200, 400, 404 |
| `GET /incidents` | Incident history (optional `status=open\|resolved`) | 200, 400 |
| `GET /monitors/:id/incidents` | Incidents of one monitor | 200, 400, 404 |
| `GET /status` | Public status of all active monitors plus open incidents | 200 |
| `GET /health` | Liveness and database check | 200, 503 |

Every collection endpoint is keyset paginated. The response contains `data` and `next_cursor`; pass `next_cursor` back as `?after=` to get the next page (`null` means there are no more pages).

## How the scheduler works

The scheduler lives in `src/modules/checks/scheduler.js` and runs inside the API process.

1. **Loop.** A chained `setTimeout` (not `setInterval`) runs a tick every `SCHEDULER_TICK_MS`. A slow tick can never overlap the next one.
2. **Which monitors are due.** One SQL query selects active monitors that have never been checked, or whose latest check is older than `interval_seconds`. Up to 50 are started per tick.
3. **The check.** `performCheck` calls `fetch` with `AbortSignal.timeout(CHECK_TIMEOUT_MS)`. It never throws; every outcome becomes data:
   - the expected status: `ok = true`
   - a reply with the wrong status: `ok = false`, `status_code` set
   - no reply at all (timeout, DNS failure, connection refused): `ok = false`, `status_code = NULL`, with the reason in `error`
4. **Isolation.** Every check runs in its own `try/catch`, the tick itself is wrapped, and an in-flight set stops a slow monitor from being checked twice at once. A failing check cannot crash the scheduler.
5. **Incidents.** Recording a check and opening or resolving an incident happen in one transaction on a pooled client released in `finally`. The monitor row is locked with `SELECT ... FOR UPDATE`, and an incident is opened with `INSERT ... ON CONFLICT DO NOTHING` against the partial unique index, so even simultaneous failures produce a single open incident. Recovery sets `resolved_at`. The state lives in the database, so restarting the server cannot cause a duplicate or a missed incident.
6. **Shutdown.** On `SIGINT` or `SIGTERM` the server stops accepting requests, the scheduler stops and waits for running checks, and the pool is closed.

## Design decisions

- **Cursor = row id.** Pagination uses `WHERE id > $1` (or `id < $1` for newest-first lists), never `OFFSET`. Ids are used rather than timestamps because JavaScript dates keep milliseconds while PostgreSQL keeps microseconds, which could skip or repeat rows between pages.
- **Validation at the boundary.** Every route validates `body`, `query` and `params` with Zod, and the parsed output (`req.validated`) is what the handlers use. Request bodies are `strictObject`, so unknown fields are rejected.
- **Parameterized SQL only.** No query is built by string concatenation.
- **Latency statistics** count successful checks only, so a 5-second timeout does not distort the average.
- **No 502 responses.** No endpoint fetches another service on behalf of a request; the only outbound calls are made by the scheduler, and their failures are recorded as data. A database outage on `/health` is reported as 503.

## Deploying to Render

1. In the Render dashboard create a **PostgreSQL** database (Free plan) and wait until it is available. Note that free databases expire after 30 days.
2. Apply the schema once from your machine, using the database's **External Database URL**:

   ```bash
   psql "EXTERNAL_DATABASE_URL" -f src/db/schema.sql
   psql "EXTERNAL_DATABASE_URL" -f src/db/seed.sql   # optional
   ```

3. Create a **Web Service** from this GitHub repository, in the **same region** as the database:
   - Build command: `npm ci`
   - Start command: `npm start`
   - Health check path: `/health`
4. Add environment variables: `NODE_ENV=production`, `DATABASE_URL` (the database's **Internal Database URL**), `CORS_ORIGIN` (your frontend origin, or the service URL), `LOG_LEVEL=info`, and `NODE_VERSION=24`. Render provides `PORT` automatically.
5. Deploy, then check `https://YOUR-SERVICE.onrender.com/health` and `/docs`.

## Known limitations

- **Single instance only.** Distributed cron and multi-instance coordination are out of scope. With two instances, each would run its own scheduler and checks would be duplicated (incidents would still stay correct, thanks to the row lock and the unique index).
- **Free-tier sleep.** On Render's free plan the service spins down after 15 minutes without traffic, and the in-process scheduler pauses with it. Polling resumes when the next request wakes the service. An always-on instance is needed for continuous monitoring.
- **Check retention.** Old checks are never deleted or down-sampled.
- **Stretch goals** (webhook or email notifications, an HTML status page, maintenance windows) are not implemented.

## Project structure

```text
.
|-- openapi.yaml            OpenAPI document (served at /docs)
|-- .env.example            Configuration template
|-- src/
|   |-- app.js              Express app factory
│   |-- server.js           Startup, scheduler and graceful shutdown
│   |-- docs.js             Swagger UI and /openapi.json
│   |-- config/             env.js (Zod-validated config), db.js (pg pool)
│   |-- db/                 schema.sql, seed.sql
│   |-- middlewares/        validate, error handler, logger
│   |-- modules/
│       |-- monitors/       CRUD
│       |-- checks/         checker, scheduler, history, CSV, uptime
│       |-- incidents/      incident history
│       |-- status/         public /status aggregation
│       |-- healthcheck/    /health
|-- test/                   node:test suite and helpers
