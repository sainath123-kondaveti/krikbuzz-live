# Krikbuzz Live

Krikbuzz Live is a mobile-first cricket match centre with authentication, live scoring, persisted ball history, over predictions, a leaderboard, fan chat, AI commentary, and Ask the Match.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the system diagram, data model and trade-offs.

## Feature status

| Feature | Status |
| --- | --- |
| M1 Auth and roles | Implemented |
| M2 Live feed and scoring | Implemented |
| M3 WebSocket fan-out and replay | Implemented; 50-client local test passed |
| M4 Predictions and leaderboard | Implemented |
| M5 Fan chat and moderation | Implemented |
| M6 AI commentary and grounded Ask | Implemented |
| M7 Responsive interface | Implemented |
| Wicket push, offline scorecard, voice Ask | Implemented; browser support and configuration required |
| G1 Redis pub/sub | Not implemented; single API replica |
| G2 AI innings summary | Not implemented |

## Test login

For a shared **demo-only fan account**, provision the following public test login
once on the intended demo API. It has no admin permissions.

| Email | Password |
| --- | --- |
| `judge-fan@example.com` | `KrikbuzzDemoFan2026!` |

Set `API_URL` to the intended API origin and run

```bash
API_URL=http://127.0.0.1:4000
curl -sS -o /dev/null -w 'Signup HTTP %{http_code}\n' \
  -X POST "$API_URL/api/auth/signup" \
  -H 'Content-Type: application/json' \
  -d '{"name":"Judge Fan","email":"judge-fan@example.com","password":"KrikbuzzDemoFan2026!"}'
```

HTTP 201 means the account was created. HTTP 409 means that email already exists;
verify the login in the browser before sharing it. Judges can also sign up with
their own email. Keep admin credentials private and use the guarded provisioning
procedure below when needed. Do not reuse the public demo password elsewhere.

## AI usage log

| Use | Tool and behavior |
| --- | --- |
| Ball commentary | The configured AI provider selects a fact-based line in a background worker. A stored fallback keeps the feed available during provider delays. |
| Fan moderation | The configured provider returns a structured allow/block decision. Unavailable moderation returns 503. |
| Ask the Match | The configured provider classifies supported questions. The API formats answers from stored match statistics and refuses unsupported questions. |
| Development | Codex assisted with code review, the ball-history contract fix, regression tests and documentation. Local tests were run to verify the changes. |

The configured model is `AI_MODEL`. Provider calls can incur charges. Keys and
tokens stay in server-side environment variables.

## Current features

- Next.js web and Fastify API workspace apps run together.
- PostgreSQL users and matches tables are defined and managed with Drizzle migrations.
- The API provides health, signup, login, authenticated current-user, match-list, ball-history, score, and admin simulation endpoints.
- The `demo` match seed is safe to run more than once.
- The web screen displays matches and a live ball feed with loading, empty, error, reconnect, and score states.
- An expandable innings scorecard shows batting and bowling figures from persisted deliveries.
- The demo rotates strike on odd runs and at the end of overs, and introduces the next batter after a wicket.
- Fans can sign up, sign in, submit one prediction per over, and see their latest result and leaderboard position.
- The API derives prediction targets and points from persisted deliveries.
- Signed-in fans can chat in realtime. Moderation, rate limits, and persistent history run on the API.
- Chat reserves up to five moderation attempts per user per rolling ten seconds
  before calling the provider. Rejected and failed attempts also use a slot.
- Apply `0007_large_rocket_raccoon.sql` with `pnpm --filter @krikbuzz/api db:migrate`
  before starting the updated API. Chat fails closed with HTTP 503 if moderation
  is unavailable and rejects disallowed messages with HTTP 422.

The chat integration test creates and removes an isolated schema in a migrated
PostgreSQL database. Set `CHAT_TEST_DATABASE_URL` to a test database URL and run
`node --import tsx --test test/chat.integration.test.ts` from `apps/api`.
It uses a simulated moderation provider and a real local WebSocket.
- New deliveries queue background commentary. Ask the Match answers supported questions from stored statistics.
- Wicket push notifications, offline scorecards and voice Ask are available. See [bonus feature setup](docs/bonus-features.md) for configuration and browser requirements.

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
cp -n .env.example apps/api/.env
```

Edit `apps/api/.env` and set:

- `DATABASE_URL` to the local PostgreSQL connection string. Percent-encode reserved characters in the URL password (for example, `@` becomes `%40`).
- `JWT_SECRET` to a random value of at least 32 characters. You can generate one with `openssl rand -base64 48`.
- `OPENAI_API_KEY` to your server-side OpenAI API key for moderation, commentary, and Ask. Keep the other AI settings from the template or use their defaults.

For Groq, set these instead and keep the key server-side.

```env
AI_PROVIDER=groq
GROQ_API_KEY=
AI_MODEL=openai/gpt-oss-20b
```

Groq free-tier access is subject to model availability and rate limits. Continuous
commentary can exhaust the allowance. Monitor usage and stop the simulator when
it is not needed. Groq receives the same inputs as the OpenAI integration.

The Groq integration uses PostgreSQL to share request budgets and provider
cooldowns across API instances. Apply migration `0010_ai_quota.sql` before
deploying this version. Defaults are 100 requests per UTC day and 8 per UTC
minute, with commentary limited to 60 per day and 4 per minute. Override them
with `GROQ_REQUESTS_PER_DAY`, `GROQ_REQUESTS_PER_MINUTE`,
`GROQ_COMMENTARY_PER_DAY` and `GROQ_COMMENTARY_PER_MINUTE` to match your
account's limits. These counters cover this app's requests only.

When Groq returns 429, the app honors `Retry-After` across operations. Skipped
commentary retains its factual fallback, and stale commentary jobs are not
sent to Groq. Chat fails closed while moderation is unavailable. Ask can still
answer supported questions from stored statistics. The free budget cannot
provide a fresh model-generated line for every simulated delivery.

```env
AI_PROVIDER=openai
OPENAI_API_KEY=
AI_MODEL=gpt-4.1-mini
AI_TIMEOUT_MS=8000
AI_MAX_ATTEMPTS=3
```

The API makes billable provider requests when AI features are used. The running simulator queues a ball roughly every 2.5 seconds and the commentary worker processes new jobs continuously. Stop the API when finished and monitor usage and quota. Without a key, commentary jobs remain pending with a factual fallback line, chat moderation returns 503, and supported Ask questions use stored data directly. Scores continue updating.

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

If another project owns port 3000, start Krikbuzz on the allowed alternate port with `pnpm --filter web exec next dev --port 3001` and open `http://localhost:3001`.

Open the `localhost` URL printed by Next.js. The API currently allows browser origins `http://localhost:3000` and `http://localhost:3001`. If Next.js uses a different port, add that exact local origin to the API CORS configuration before testing browser requests.

## API endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | API health check; returns `{ "status": "ok" }`. |
| `GET` | `/api/matches` | Lists matches, including the seeded `demo` match. |
| `GET` | `/api/matches/:id/balls?since=0` | Returns all persisted balls after `since`, ordered by sequence. Optional `limit=1–1000` enables pagination using `nextSince`. |
| `GET` | `/api/matches/:id/score` | Calculates the current innings score from stored balls. |
| `GET` | `/api/matches/:id/scorecard` | Returns batting and bowling figures for the latest recorded innings. |
| `GET` | `/api/matches/:id/snapshot` | Returns a consistent current score and recent deliveries. |
| `GET` | `/api/matches/:id/predictions/target` | Returns the next eligible innings and over. |
| `POST` | `/api/matches/:id/predictions` | Saves a prediction for the authenticated user. |
| `GET` | `/api/matches/:id/predictions/me?innings=1&over=1` | Returns the authenticated user's prediction for an over. |
| `GET` | `/api/matches/:id/predictions/me/latest` | Returns the user's latest pick and latest scored result. |
| `GET` | `/api/matches/:id/leaderboard` | Returns ranked totals from scored predictions. |
| `POST` | `/api/matches/:id/simulate` | Admin-only: persists and returns one generated ball. Does not accept a body. |
| `POST` | `/api/auth/signup` | Creates a fan account and returns a bearer token and public user. |
| `POST` | `/api/auth/login` | Verifies credentials and returns a bearer token and public user. |
| `GET` | `/api/auth/me` | Returns the authenticated user; requires a bearer token. |
| `POST` | `/api/matches/:id/chat` | Authenticated, moderated chat submission. |
| `GET` | `/api/matches/:id/chat` | Public, cursor-paginated chat history. |
| `POST` | `/api/matches/:id/ask` | Public, rate-limited question about the current innings. |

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
    "batter": "Ruturaj Gaikwad",
    "bowler": "Bhuvneshwar Kumar",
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

After scoring predictions, the API also sends `{ "type": "prediction_scored", "matchId": "demo", "innings": 1, "over": 1 }`. The web app refreshes prediction and leaderboard data on this event, on a new over, and on reconnect.

## Day 3 predictions

Prediction rule tests run with the API test suite. The PostgreSQL integration
test is opt-in and creates and removes a temporary schema in a migrated test
database. Set `PREDICTION_TEST_DATABASE_URL` to that database URL before running
the following command from `apps/api`.

```bash
node --import tsx --test test/predictions.integration.test.ts
```

The integration test checks concurrent duplicate submissions, locking on a wide,
all three scoring buckets, persisted leaderboard rankings, and voided picks
when an all-out cancels the predicted over. Voided picks earn no points and do
not appear in the leaderboard. Apply migration `0006_peaceful_starfox.sql` with
`pnpm --filter @krikbuzz/api db:migrate` before running the updated API.

Send `Authorization: Bearer <token>` with a prediction request. The API obtains the user ID from the verified token. An example body is

```json
{ "innings": 1, "over": 2, "bucket": "6-10" }
```

Use the target endpoint for the current values. A successful request returns `201` with the saved prediction and a `pending` status. Invalid input returns `400`, missing authentication returns `401`, an unknown match returns `404`, and duplicate or ineligible picks return `409`.

The first persisted delivery starts the over and closes its prediction window, including when that delivery is a wide or no-ball. All runs, including extras, count toward the bucket. Six legal deliveries complete an over. Ten wickets can end an over early, and a completed twentieth over ends the innings. The final delivery and pending prediction results are saved in one transaction.

| Guess | Actual 0-5 | Actual 6-10 | Actual 11+ |
| --- | ---: | ---: | ---: |
| 0-5 | 10 | 3 | 0 |
| 6-10 | 3 | 10 | 3 |
| 11+ | 0 | 3 | 10 |

Leaderboard entries include scored picks only. Equal points share a rank, with correct bucket count, name, and user ID determining display order. The account panel restores a valid session after a refresh in the same browser tab.

### Day 3 verification

The user confirmed the local prediction flow, input checks, scoring, leaderboard updates, and browser checks from the manual checklist. The following commands passed after the account navigation and prediction refresh changes

```bash
pnpm --filter @krikbuzz/api typecheck
pnpm --filter @krikbuzz/api build
pnpm --filter web lint
pnpm --filter web exec tsc --noEmit
pnpm --filter web exec next build --webpack
```

The latest navigation and result display changes still need a browser check. Controlled concurrent submissions, forced extras and early innings endings, and deployed behavior have not been verified by these commands.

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

## Day 4 chat and AI

Chat submissions require a bearer token and a JSON body such as `{"text":"Great boundary!"}`. A successful request returns 201 with a public message object. Invalid input returns 400, missing authentication 401, an unknown match 404, moderation rejection 422, the rolling rate limit 429, and unavailable moderation 503. The limit is five accepted messages per user across matches in ten seconds. A 429 includes `Retry-After`.

Chat history defaults to the latest 50 messages, returned oldest first within the page. Use `before=<nextCursor>` to load older pages and `after=<latestCursor>` to recover newer messages. The cursors are opaque and scoped to the match. Use `after=start` when the initial history was empty. The limit ranges from 1 to 100. Follow `hasMore` and the relevant cursor to continue.

Ask accepts a JSON body such as `{"question":"What is the current score?"}` and returns `{"answer":"..."}`. Questions cover the current innings score, top scorer, legal balls, last completed over, and last dismissed batter. Complete supported question forms are checked independently of the model. Unsupported questions receive a list of supported topics. Recognized questions still use stored statistics when the model is unavailable. The API limits Ask to ten requests per minute per IP in this single-instance setup. Invalid questions return 400, unknown matches 404, and rate limits 429.

New balls receive a factual fallback line and a background commentary job in the same transaction. The API returns `commentarySource` as `fallback` or `ai`. The model selects an approved line derived from the delivery, and the worker publishes `commentary_ready` over the WebSocket. Migration `0008_curious_peter_quill.sql` backfills missing lines and labels existing ready commentary. It scans historical balls, so review its runtime before applying it to a large database.

To run the isolated M6 integration test, set `AI_TEST_DATABASE_URL` to a migrated
test database URL and run `node --import tsx --test test/ai-m6.integration.test.ts`
from `apps/api`. The test simulates provider responses and outages.

Run automated checks from the repository root

```bash
pnpm --filter @krikbuzz/api typecheck
pnpm --filter @krikbuzz/api build
(cd apps/api && node --env-file=.env --import tsx --test test/*.test.ts)
pnpm --filter web lint
pnpm --filter web exec tsc --noEmit
pnpm --filter web exec next build --webpack
git diff --check
```

The tests use mocked AI responses. See the [Day 4 verification log](docs/day4-verification.md) for live local observations and remaining checks.
