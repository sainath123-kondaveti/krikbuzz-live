# Krikbuzz Live

Krikbuzz Live is a mobile-first cricket match centre. Day 1 established the workspace, PostgreSQL schema, Fastify API, authentication, and match list. Day 2 adds durable ball events, a demo simulator, an HTTP score and history API, WebSocket replay, reconnect recovery, and a live scoreboard. Predictions, chat, and AI features remain later phases.

## Day 1 status

- Web and API workspace apps are scaffolded.
- PostgreSQL users and matches tables are defined and managed with Drizzle migrations.
- The API provides health, signup, login, authenticated current-user, match-list, ball-history, score, and admin simulation endpoints.
- The `demo` match seed is safe to run more than once.
- The web screen displays matches and a live ball feed with loading, empty, error, reconnect, and score states.
- The sign-up and log-in links are entry points; their web form pages are not implemented yet.
- Day 2 implementation is in progress; runtime WebSocket/reconnect and deployment checks are not yet recorded as passed.
- The empty state and the full narrow-screen/keyboard review remain on the manual completion checklist.

## Prerequisites

- Node.js 22.x (`>=22 <23`)
- pnpm 10.33.0 (the repository's `packageManager` version)
- PostgreSQL 18 running locally for the setup commands below

Install workspace dependencies from the repository root:

```bash
pnpm install
```

## Local environment setup

Copy the safe root template to the API app's local environment file:

```bash
cp .env.example apps/api/.env
```

Edit `apps/api/.env` and set:

- `DATABASE_URL` to the local PostgreSQL connection string. Percent-encode reserved characters in the URL password (for example, `@` becomes `%40`).
- `JWT_SECRET` to a random value of at least 32 characters. You can generate one with `openssl rand -base64 48`.

The web app reads its public API base URL from `apps/web/.env.local`:

```env
NEXT_PUBLIC_API_URL=http://127.0.0.1:4000
```

This value is a URL, not a secret. Do not put passwords, signing keys, or tokens in a `NEXT_PUBLIC_` variable. Restart the web dev server after changing its environment file.

Local `.env` and `.env.local` files must stay out of source control. `.env.example` contains placeholders only.

## Database setup

Start PostgreSQL on macOS with Homebrew, then wait for it to accept connections:

```bash
brew services start postgresql@18
pg_isready -h 127.0.0.1 -p 5432
```

Create a local application role and development database if they do not already exist. PostgreSQL will prompt for the role password:

```bash
createuser --pwprompt krikbuzz_app
createdb --owner=krikbuzz_app krikbuzz_dev
```

Apply checked-in migrations and add the demo match:

```bash
pnpm --filter @krikbuzz/api db:migrate
pnpm --filter @krikbuzz/api db:seed
```

The seed uses the match ID `demo` and ignores a duplicate ID, so rerunning it does not create duplicate demo matches. When changing the Drizzle schema, generate and apply a migration:

```bash
pnpm --filter @krikbuzz/api db:generate
pnpm --filter @krikbuzz/api db:migrate
```

## Run the API and web app

Run each app in its own terminal from the repository root. Each `dev` command
replaces an existing development server for that same app on its expected port
(API `4000`, web `3000`) before starting a fresh one. It leaves other processes
alone and reports an error if another app owns the port.

Terminal 1 — API:

```bash
pnpm --filter @krikbuzz/api run dev
```

The API listens at `http://127.0.0.1:4000` and checks its database connection during startup.

Terminal 2 — web app:

```bash
pnpm --filter web dev
```

Open the `localhost` URL printed by Next.js. The API currently allows browser origins `http://localhost:3000` and `http://localhost:3001`. If Next.js uses a different port, add that exact local origin to the API CORS configuration before testing browser requests.

## API endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | API health check; returns `{ "status": "ok" }`. |
| `GET` | `/api/matches` | Lists matches, including the seeded `demo` match. |
| `GET` | `/api/matches/:id/balls?since=0&limit=500` | Returns persisted balls after `since`, ordered by sequence. `nextSince` is a cursor when another page exists. |
| `GET` | `/api/matches/:id/score` | Calculates the current innings score from stored balls. |
| `POST` | `/api/matches/:id/simulate` | Admin-only: persists and returns one generated ball. Does not accept a body. |
| `POST` | `/api/auth/signup` | Creates a fan account and returns a bearer token and public user. |
| `POST` | `/api/auth/login` | Verifies credentials and returns a bearer token and public user. |
| `GET` | `/api/auth/me` | Returns the authenticated user; requires a bearer token. |

The WebSocket endpoint is `/ws?matchId=demo&since=0`. Messages have this shape:

```json
{
  "type": "ball",
  "seq": 13,
  "ball": {
    "id": "7a9f01d7-d4c1-4670-b1f8-35fe54d6672e",
    "matchId": "demo",
    "seq": 13,
    "innings": 1,
    "overNumber": 3,
    "ballInOver": 1,
    "batter": "Demo Batter 1",
    "bowler": "Demo Bowler 1",
    "batterRuns": 1,
    "extras": 0,
    "extraType": null,
    "totalRuns": 1,
    "isLegal": true,
    "isWicket": false,
    "dismissedBatter": null,
    "createdAt": "2026-12-22T00:00:00.000Z"
  }
}
```

The timestamp above is illustrative. The API returns the actual persisted timestamp and ball ID. `seq` is increasing within each match. The WebSocket replays stored events before switching to live delivery, and the client reconnects using its highest contiguous sequence.

## Day 2 ball and scoring behavior

- PostgreSQL is the source of truth. A ball is committed before the API publishes it to connected clients.
- The `balls` table enforces a foreign key to matches, unique `(match_id, seq)`, positive innings and delivery positions, nonnegative run fields, and `total_runs = batter_runs + extras`.
- Wides and no-balls are recorded as illegal deliveries. They add to the delivery ordinal but do not count toward the six legal balls in an over.
- Overs use cricket notation: 9 legal balls are `1.3`. Run rate is runs per six legal balls; it displays `—` until at least one legal ball exists.
- The demo simulator starts with the API process, attempts a delivery immediately, and then schedules another tick 2.5 seconds after the previous attempt completes. Stop it by stopping the API process with Ctrl-C.
- The simulator and WebSocket event hub are in-process. Run one API instance for this demo. Multiple replicas would need shared simulator coordination and event fan-out, such as PostgreSQL notifications or Redis Pub/Sub.
- The WebSocket replay/live buffer is limited to 1,000 events and a socket output queue of 1 MiB. Slow clients are closed and can reconnect to replay from their last applied sequence.

## Day 2 local verification

After starting the API and web app, verify the history and score endpoints:

```bash
curl -i 'http://127.0.0.1:4000/api/matches/demo/balls?since=0&limit=100'
curl -i 'http://127.0.0.1:4000/api/matches/demo/score'
```

To exercise the protected manual route, sign in as an admin and use the returned token:

```bash
curl -i -X POST 'http://127.0.0.1:4000/api/matches/demo/simulate' \
  -H 'Authorization: Bearer <admin-token>'
```

To verify reconnect replay, record the latest sequence from ball history, disconnect the browser or stop its network briefly, wait while the API continues, then reconnect with `since=<recorded-sequence>`. Confirm events arrive in ascending order without missing sequence numbers. A fan token must receive `403` from the manual simulation route. No deployment or live reconnect check is claimed until it has been run.

The following code checks have passed in this workspace:

```bash
pnpm --dir apps/api typecheck
pnpm --dir apps/api build
pnpm --dir apps/web lint
pnpm --dir apps/web exec tsc --noEmit
pnpm --dir apps/web exec next build --webpack
```

The migration was applied successfully in the local terminal during Day 2 work. A local terminal run returned HTTP 200 for health, ball history, and score. The first history page contained sequences 1–100 in ascending order and returned `nextSince: 100`. The score response was `103/2` after 69 legal balls (`11.3` overs); `103 × 6 ÷ 69` rounds to the reported run rate `8.96`.

The follow-up pagination request from sequence 100 returned sequences 101–105 in order and `nextSince: 105`. An anonymous request to the manual simulation route returned `401 Unauthorized`; a fan token returned `403 Forbidden`; an admin token returned `201 Created` with sequence 1706. A browser WebSocket replay from `since=100` delivered `[101, 102, 103, 104, 105]` in order. The user confirmed both browser Offline → Online recovery and API-stop/restart recovery: the UI changed from Connected to Reconnecting and back to Connected, and the API restored through sequence 1817 before continuing at 1818. Local simulator samples showed consecutive sequences about 2.5 seconds apart. Unknown-match history returned `404 Not Found`; a nonnumeric `since` returned `400 Bad Request`. These are local checks; database-failure recovery, deliberate slow-client/backpressure behavior, the replay/live race edge case, and deployment-specific WebSocket checks have not been manually exercised.

Example read-only requests:

```bash
curl -i http://127.0.0.1:4000/api/health
curl -i http://127.0.0.1:4000/api/matches
```

Signup and login accept JSON request bodies. Signup accepts `name`, `email`, and `password`; it does not accept a role. New public accounts are assigned the `fan` role by the server/database. The `/me` endpoint expects `Authorization: Bearer <token>`.

## Optional admin provisioning

Admin provisioning is a guarded, intentional local operation, not part of normal signup. Only set `ADMIN_PROVISIONING_ENABLED=true` and the `ADMIN_NAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` values in `apps/api/.env` when provisioning an admin. Run:

```bash
pnpm --filter @krikbuzz/api db:seed-admin
```

After a successful first run, set `ADMIN_PROVISIONING_ENABLED=false` and remove those temporary admin values. Never commit them or place real values in `.env.example`.

## Security notes

- Passwords are stored as Argon2 hashes; password hashes are not returned by API responses.
- JWT signing uses the API-only `JWT_SECRET`, and tokens expire after one hour.
- Public signup rejects additional fields such as `role`; role assignment is server-owned.
- Keep environment files, passwords, JWTs, and signing secrets out of source control and logs.
- The web client must call the API; it must never connect directly to PostgreSQL.

## Day 1 checks

Run the checks from the repository root:

```bash
pnpm --filter @krikbuzz/api typecheck
pnpm --filter @krikbuzz/api build
pnpm --filter web lint
pnpm --filter web exec tsc --noEmit
pnpm --filter web exec next build --webpack
```

The web package's normal `build` script runs `next build`, which selected Turbopack in this environment. Its worker process could not bind to a local port because of workspace permissions. The same app compiled and prerendered successfully with Next.js's bundled Webpack builder above. Run `pnpm --filter web build` in a normal local terminal as an additional check if Turbopack is available there.

Also manually verify health, signup/login behavior, the protected `/api/auth/me` route, the single seeded `demo` match, and the web screen's loading, error/retry, empty, and populated states at desktop and narrow mobile widths.
