# Krikbuzz Live — Architecture

## System overview

The app uses three runtime boundaries: the browser-facing Next.js app, the Fastify API, and PostgreSQL. The web app renders the match centre and calls HTTP and WebSocket endpoints. The API validates requests, handles authentication, owns database access, simulates demo deliveries, and publishes committed events. PostgreSQL stores users, matches, and durable ball history.

```mermaid
flowchart LR
  Browser[Browser] -->|HTTP and JSON| Web[Next.js web app]
  Web -->|HTTP API requests| API[Fastify API]
  API -->|Drizzle queries| DB[(PostgreSQL)]
```

The page uses client state for account navigation and session controls. `app/match-list.tsx` fetches matches, while `app/prediction-panel.tsx` renders predictions and standings. The API base URL comes from `NEXT_PUBLIC_API_URL` and must not contain credentials.

## API and database ownership

The Fastify API is the only application layer that accesses PostgreSQL. Drizzle schema and migration files live under `apps/api`. The web app calls HTTP endpoints and never imports the database client or database schema.

This boundary gives the API one place to validate input, enforce role rules, and shape responses. It also lets the API later coordinate durable ball writes and WebSocket broadcasts without making the browser responsible for trusted state.

The schema includes:

- `users`: UUID ID, display name, unique normalized email, Argon2 password hash, role, and creation timestamp.
- `matches`: string ID, home and away team names, status, and timestamps. The demo row has ID `demo`.
- `balls`: UUID ID, match foreign key, match-scoped integer sequence, innings and delivery positions, player labels, batter runs, extras, total runs, legality and wicket fields, and creation timestamp.
- `predictions`: match and user foreign keys, innings and over, chosen bucket, status, nullable result and points, and timestamps. A unique index allows one pick per user and over.

`db:seed` uses the stable `demo` ID and ignores a duplicate primary key, so repeated runs leave one demo match. Schema changes are generated as migrations and applied explicitly; production startup does not silently alter the schema.

## Authentication and roles

Signup and login request bodies are validated with Zod. Passwords are hashed with Argon2 before storage, and the password hash is excluded from response objects. Signup creates a `fan`; its strict schema rejects a client-supplied `role` field.

The API signs a JWT containing the user's ID as `sub`. Tokens expire after one hour. `GET /api/auth/me` verifies the bearer token, then loads the current public user from PostgreSQL. The role used by the application comes from that trusted user record, not from an untrusted signup request or client-side role value.

Admin creation is a separate guarded seed operation. It requires explicit local environment configuration and refuses to promote an existing fan. After provisioning, disable the guard and remove the temporary admin values from the local environment file.

## Match data flow

1. The web match component requests `GET /api/matches` from the API base URL.
2. Fastify selects the public match fields through Drizzle and returns JSON.
3. The web component renders loading, populated, empty, or error/retry UI based on the response.

The match list returns `id`, `homeTeam`, `awayTeam`, and `status`. Scoreboard values are calculated from stored ball events. The browser displays a connection state and the most recent deliveries while retaining the complete event history for score calculation.

## Ball persistence and scoring

PostgreSQL is the source of truth. The API validates each generated delivery, locks its match row in a transaction, reads the latest sequence for that match, inserts the next sequence, and returns the row only after commit. The `(match_id, seq)` unique index is the final concurrency safeguard. The API publishes the saved ball only after `persistBall` returns from its transaction.

Ball fields have the same meaning across persistence and the public API. `seq` is match-scoped. `ballInOver` is the delivery ordinal, so an illegal delivery occupies a position in the feed. Scoring uses `isLegal` instead: only legal deliveries count toward the six balls of an over. `totalRuns` must equal batter runs plus extras. Wides and no-balls are illegal; byes and leg-byes are not credited to the batter.

The pure scoring function calculates the current innings from its deliveries. It sums `totalRuns`, counts wickets from `isWicket`, counts legal deliveries for overs and run rate, formats overs as completed overs plus remaining legal balls, and returns a null run rate when there are no legal deliveries. The UI formats that null value as `—`.

## Simulator and route contracts

The API starts one in-process simulator after it begins listening. It generates a delivery, awaits persistence, then schedules the next tick 2.5 seconds after the prior tick finishes. It advances in-memory innings counters only after persistence succeeds. On startup, it restores those counters from persisted demo history. The manual `POST /api/matches/:id/simulate` route uses the same simulator service and queue; it requires a database-backed admin user and accepts no body or caller-supplied sequence.

`GET /api/matches/:id/balls?since=N` returns all persisted balls with sequence strictly greater than `N`, ordered ascending. The default cursor is zero. An optional `limit=L` (1–1,000) enables pagination. `nextSince` is the last sequence in the returned page when another page remains, or null when there are no more results. Unknown matches return 404.

`GET /api/matches/:id/score` calculates the current innings score from persisted history. It is an HTTP score representation independent of the WebSocket transport.

## WebSocket replay and live delivery

Fastify owns `/ws?matchId=<id>&since=<seq>`. The route validates the query, registers a subscriber with the in-process event hub, then reads a high-water sequence and replays persisted pages up to that sequence. Events published while the replay query is running are buffered for that socket. After replay, the server flushes the buffer, skips ball sequences already sent, and switches to live delivery. Client messages are rejected.

Each event has `{ "type": "ball", "seq": N, "ball": { ... } }`; the envelope sequence matches the nested ball sequence. A per-socket replay buffer is capped at 1,000 events, and queued socket output is capped at 1 MiB. Slow sockets are closed so clients can reconnect from the last applied sequence. Closed sockets are unsubscribed from the event hub.

The browser first loads all history pages over HTTP, then opens the socket with its highest contiguous sequence. It ignores duplicates, buffers out-of-order events, and fetches missing history through HTTP when it detects a gap. Reconnect delay uses exponential backoff with jitter and a 15-second cap. Component cleanup aborts fetches, closes the socket, and clears retry timers.

The event hub and simulator are in-process and therefore assume one API instance. Multiple replicas could generate logically conflicting innings positions and would not share WebSocket subscribers. Scaling out requires shared simulator coordination and cross-instance fan-out, such as a database-backed leader/lock plus PostgreSQL notifications or Redis Pub/Sub.

## Predictions and standings

`GET /api/matches/:id/predictions/target` derives the next eligible over from persisted balls. An over starts with its first delivery, including an illegal delivery. `POST /api/matches/:id/predictions` accepts `innings`, `over`, and `bucket` with a bearer token. The server reads the user ID from the verified account and rejects duplicate or ineligible picks with 409.

Submission and ball persistence both lock the match row in a transaction. The operation that gets the lock first determines whether the pick arrived before the over started. When an over ends, the ball transaction totals every delivery, counts legal balls for completion, and updates only pending predictions. Exact buckets earn 10 points, adjacent buckets earn 3, and the remaining pairing earns 0. Ten wickets can end an over early.

The leaderboard aggregates scored predictions only. Equal points share a rank, with correct bucket count, name, and user ID providing a stable display order. The authenticated latest lookup returns the fan's latest pick and latest scored result. The web app refreshes these values when a new over starts, a `prediction_scored` event arrives after commit, or the socket reconnects. Ball replay and HTTP reads recover state after a restart.

## Local operation and verification

Start the API with `pnpm --filter @krikbuzz/api run dev`; the simulator starts with it and can be stopped by stopping the API process. Query `/api/matches/demo/balls` and `/api/matches/demo/score` to inspect persisted state. A reconnect check records a sequence, disconnects the browser while the simulator runs, then reconnects using that sequence and confirms ascending, gap-free replay before live delivery. These runtime checks should only be marked complete after they have actually been run.

Current evidence: the migration command reported success in the local terminal. API typecheck and build, web lint and typecheck, and the Webpack production build have passed. A local terminal run returned 200 for health, ball history, and score. The first history page returned sequences 1–100 in order with `nextSince: 100`. Score `103/2` after 69 legal balls produced `11.3` overs and run rate `8.96`, matching `103 × 6 ÷ 69`.

The follow-up pagination request returned sequences 101–105 in order with `nextSince: 105`. An anonymous simulation request returned 401. A browser WebSocket replay from sequence 100 delivered 101–105 in order, and the screenshot showed the live state, scoreboard, and ball feed. The user confirmed the Offline → Online browser check after the close-code fix. One sampled gap of about 59 seconds occurred between sequences 35 and 36; a later sample was about 2.5 seconds apart. Fan-role authorization, admin success, API-restart recovery, sustained simulator cadence, detailed browser accessibility, and deployed-host checks remain unverified.

## Day 4 chat

The API authenticates the sender, validates and trims text, checks the match, and requests a moderation decision. Rejected or unavailable moderation never writes or broadcasts a message. Accepted submissions lock the sender row in a transaction before checking the rolling ten-second window and inserting the message. The per-match advisory lock and monotonically increasing timestamps keep the history cursor ordered across concurrent commits. The API broadcasts only after commit.

The public history endpoint orders by timestamp and ID. Cursors preserve PostgreSQL's microsecond precision and include the match ID. The browser merges history and live messages by ID. After reconnecting it pages forward from its last HTTP cursor. The ball sequence remains independent of chat cursors.

```json
{
  "type": "chat_message",
  "matchId": "demo",
  "message": {
    "id": "message-uuid",
    "matchId": "demo",
    "user": { "id": "user-uuid", "name": "Fan" },
    "text": "Great boundary!",
    "createdAt": "2026-12-25T10:00:00.000Z"
  }
}
```

## Day 4 commentary

The ball transaction inserts one pending `ball_commentary` row with a factual fallback line per new ball. Migration 0008 backfills missing historical lines. Three worker loops claim due jobs with row locks and `SKIP LOCKED`, then release the transaction before contacting the provider. A lease expires after the configured timeout plus 15 seconds. Updates check the attempt number so an expired claim cannot overwrite a newer result.

The worker saves a ready line before publishing `commentary_ready`. Failed attempts use exponential backoff starting at one second, capped at 30 seconds. After `AI_MAX_ATTEMPTS` the job becomes failed. Expired claims can be reclaimed, and a crash on the last attempt becomes failed on a later poll. Shutdown aborts requests and releases owned claims where possible. Without an API key, the worker stays paused and new jobs remain pending.

The model selects a short line from options derived from the stored delivery. This restricts commentary to recorded facts. The score broadcast never waits for the provider. The browser displays the persisted fallback until AI-assisted commentary arrives, restores saved text with ball history, and refreshes recent commentary on reconnect. A failed provider request leaves the fallback available.

```json
{
  "type": "commentary_ready",
  "matchId": "demo",
  "ballId": "ball-uuid",
  "seq": 42,
  "text": "Four runs."
}
```

## Day 4 Ask

The public Ask route validates a question of up to 300 characters and limits requests to ten per minute per IP in API memory. A complete-question allowlist checks the model's intent and rejects unsupported scopes. Recognized questions can still be answered if the provider fails. A read-only repeatable-read transaction captures the latest sequence and computes the answer from that snapshot. Logs record the intent and sequence without the question.

| Intent | Stored evidence |
| --- | --- |
| Current score | Sum total runs and count wickets in the current innings. |
| Top scorer | Sum batter runs by name and include ties. |
| Legal balls | Count legal deliveries in the current innings. |
| Last completed over | Sum all runs in the latest completed over, including extras. An innings ending on the tenth wicket can complete an over early. |
| Last dismissal | Read the most recent recorded dismissed batter. |
| Unsupported | Return the supported topics. |

The API formats numerical answers from database results. It returns 503 if interpretation fails. The model never supplies score values.

## Deployment boundaries

The event hub, simulator, and Ask rate limiter are local to one API process. A multi-instance deployment needs shared event fan-out, a coordinated simulator leader, and a shared rate limiter. PostgreSQL notifications or Redis Pub/Sub can distribute committed events. Configure trusted proxies and allowed browser origins for the actual deployment before enabling public traffic. The current server binds to loopback and allows the two local browser origins.

Local setup and migration commands are in the [README](../README.md). Provider credentials stay in the API environment. The worker logs queue age on claim and safe request outcomes. Monitor provider quotas, failed jobs, and queue age as traffic grows.
