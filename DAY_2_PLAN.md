# Krikbuzz Live — Day 2 Live Match Plan

## Purpose of this document

This is the detailed implementation plan for Day 2 of Krikbuzz Live. It is designed to be handed to another chat or developer together with the repository and `DAY_1_PLAN.md`.

Day 2 implements the product's central promise: a persisted ball-by-ball match feed that updates the scoreboard in real time and lets a reconnecting fan catch up in order. Predictions, chat, and AI remain later phases.

## Starting point and repository context

The current repository already contains a pnpm workspace with:

- `apps/web`: Next.js and TypeScript client.
- `apps/api`: Fastify API, PostgreSQL, Drizzle, JWT, Argon2, and Zod.
- A `users` table with fan/admin roles.
- A `matches` table with the `demo` match available through `GET /api/matches`.
- Auth routes and a server-side user helper.
- `DAY_1_PLAN.md` and `docs/architecture.md`.

Before implementation, confirm the current Git working tree, inspect the existing files, and follow the real code rather than recreating the Day 1 scaffold. Keep the current pnpm, Node, Fastify, PostgreSQL, and Drizzle decisions unless the repository reveals a concrete problem. Do not overwrite or reset user work.

## Day 1 verification status (2026-12-22)

This section records checks completed before starting Day 2. It is a handoff record, not a claim that every aspirational Day 1 item was implemented.

### Confirmed working

- Environment: Node.js `v22.23.2`, pnpm `10.33.0`, and local PostgreSQL 18 were available. PostgreSQL accepted connections to `krikbuzz_dev` as `krikbuzz_app`.
- Database: `db:migrate` completed successfully. Drizzle printed notices that its tracking schema/table already existed; these were not failures. `db:seed` completed, and a query confirmed the `demo` match (`North Stars` vs `Coastal Kings`, `scheduled`).
- API: `GET /api/health` returned HTTP 200 with `{ "status": "ok" }`.
- Authentication: signup created a `fan` and returned public user fields without a password hash; login returned HTTP 200; duplicate signup returned HTTP 409; `/api/auth/me` returned HTTP 200 with a valid token and HTTP 401 with missing or invalid tokens; signup with `role: "admin"` returned HTTP 400.
- Match listing: `GET /api/matches` returned HTTP 200 with the seeded demo match.
- Quality checks: API typecheck/build, web lint/typecheck, and web `next build --webpack` all passed.
- UI: the populated demo match was visually checked on desktop and at 393px mobile width. No horizontal overflow was observed. The API failure state was checked after adding a 5-second fetch timeout; it displayed a clear error and “Try again” action. Keyboard focus was visually checked in order on the home logo, Log in, and Sign up controls.

### Known gaps and local behavior

- The Log in and Sign up links currently lead to 404 pages. Authentication API routes work, but browser form pages are not implemented. Treat these pages as a known Day 1 scope gap; they are not needed to begin Day 2.
- When starting the API, port 4000 may already be occupied by an existing API process. Check `curl --max-time 3 -i http://127.0.0.1:4000/api/health` and `lsof -nP -iTCP:4000 -sTCP:LISTEN` before launching another process. `EADDRINUSE` means another process owns the port.
- The 5-second timeout change is in `apps/web/app/match-list.tsx`. Normal AbortController cleanup remains silent; an actual timeout presents the error UI. Web lint and typecheck passed after this edit, and the timeout behavior was manually confirmed.
- The empty match-list state and the full keyboard audit beyond the three header links were not separately exercised. The default Turbopack production build was previously blocked in the restricted environment; the Webpack production build passed.
- Existing working-tree changes were present during this handoff: modified `apps/web/app/match-list.tsx`, deleted `notes.md`, and untracked `DAY_2_PLAN.md`. Preserve these; do not reset or overwrite them.

### Day 2 starting position

The Day 1 API, PostgreSQL schema/migrations, auth helper, demo match, and web entry screen are in place. Begin with Day 2 Step 0: inspect current state and verify the actual route prefixes, schema, auth helper, database connection, demo row, and runtime assumptions before changing code. No Day 2 ball schema or implementation has been started.

## Day 2 objective

Implement and demonstrate this complete path:

1. The `demo` match generates at least one new ball every three seconds and keeps running.
2. Each ball is persisted before it is broadcast.
3. Each ball has a monotonically increasing integer `seq` within its match.
4. The score is calculated correctly from stored deliveries, counting legal balls only for overs and run rate.
5. A fan can load the score and ball feed over HTTP.
6. A fan connects to `/ws?matchId=demo&since=<seq>` and receives all later balls in ascending order, then live balls.
7. On network interruption, the client reconnects with its last successfully applied sequence and catches up without gaps or duplicate application.
8. `POST /api/matches/:id/simulate` is admin-only and follows a documented, safe behavior.

## Day 2 non-goals

Do not implement predictions, scoring/leaderboard, chat, moderation, AI commentary, Ask the Match, Redis scaling, push notifications, or voice/PWA features yet. Keep interfaces extensible for later work, but avoid unused services and speculative abstractions.

## Architecture and source of truth

PostgreSQL is the durable source of truth for ball events. The live event path is:

1. Simulator constructs a valid delivery.
2. API validates match and ball fields.
3. API assigns the next sequence and inserts the ball in a database transaction.
4. Transaction commits.
5. API publishes the saved ball to connected clients.
6. Clients apply only a sequence greater than their latest applied sequence.

Never broadcast a ball before its database commit. Otherwise, a connected fan could see a ball that cannot be replayed after reconnect.

For the Day 2 single-instance build, an in-process match event hub is sufficient. Document its single-instance limit. If the API is deployed with multiple replicas, each process will need a shared coordination/fan-out solution such as PostgreSQL notifications or Redis Pub/Sub; multiple independent in-process simulators would create inconsistent or duplicate feeds.

## Ball data model

Add a `balls` table with a clear, documented shape. Suggested fields:

- `id`: generated UUID primary key.
- `matchId`: foreign key to matches.
- `seq`: integer sequence, increasing per match.
- `innings`: positive integer.
- `overNumber`: one-based cricket over number.
- `ballInOver`: delivery position for display; distinguish legal-ball count from delivery count when wides/no-balls occur.
- `batter` and `bowler`: names or stable demo player labels.
- `batterRuns`: runs credited to batter.
- `extras`: runs not credited to batter.
- `extraType`: nullable value such as `wide`, `no_ball`, `bye`, or `leg_bye`.
- `totalRuns`: total runs added to the innings on this delivery.
- `isLegal`: whether this delivery counts toward the six legal balls of an over.
- `isWicket`: whether a wicket fell.
- `dismissedBatter`: nullable name if wicket falls.
- `createdAt`: server timestamp.

A practical contract response can expose those fields plus `matchId` and `seq`. Keep field names consistent across persistence, HTTP, WebSocket, and frontend types. Do not return database-only fields if they are not useful to consumers.

### Required constraints and indexes

- Unique `(matchId, seq)` constraint.
- Foreign key from ball to match.
- Positive sequence, innings, and over position constraints where supported.
- Non-negative runs.
- Check `totalRuns = batterRuns + extras` or enforce this in the single ball constructor and validate it at the API boundary.
- Index `(matchId, seq)` to support ordered replay and since queries.
- Index match plus innings/over if useful for score calculations.

The sequence must be scoped to a match, not to a user or WebSocket connection.

## Cricket scoring rules

Implement one server-side calculation module and share its typed result with the web app. Keep it small and deterministic.

### Runs and wickets

- Add `totalRuns` to the innings total.
- Add `batterRuns` to the batter's total.
- Increment wickets only when `isWicket` is true.
- Do not count byes and leg-byes as batter runs.
- Treat wides and no-balls as illegal deliveries that do not consume one of the six legal balls.
- No-ball batter runs still add to the batter's score; the no-ball penalty is included in extras according to the event's `extras` value.
- A wicket does not automatically mean a legal ball; use the event's `isLegal` value and cricket rules for the selected dismissal type. The simulator should only produce internally consistent combinations.

### Overs and run rate

Store the innings' legal-ball count or derive it by counting balls where `isLegal` is true. Display overs as `completedOvers.remainingLegalBalls`: for example, 9 legal balls is `1.3`, not decimal `1.5`.

Run rate is `inningsRuns / (legalBalls / 6)`. If there are no legal balls, show a neutral placeholder such as `—` rather than `NaN` or infinity. Avoid treating overs as a decimal number.

### Over/ball labels

Define the meaning once: `overNumber` is one-based and `ballInOver` reflects legal-ball progress or delivery ordinal as explicitly documented. Because wides and no-balls can add extra deliveries, do not use `ballInOver` as a substitute for `isLegal`. The score calculation uses `isLegal`; the event feed uses a stable readable label.

## Work sequence

### Step 0 — Inspect current state and verify Day 1 contract

- Review Git status and preserve existing changes.
- Read the current API server, match routes, auth helper, schema, and web entry point.
- Confirm database connectivity and the existing `demo` record.
- Confirm the current route prefix convention so new routes match `/api/matches/...` exactly.
- Confirm runtime/deployment assumptions for a long-lived process and WebSockets.

**Output:** short notes in the architecture document if the actual implementation differs from Day 1 assumptions.

### Step 1 — Design ball event types and migration

- Finalize the Ball TypeScript type and API response shape.
- Add the Drizzle schema and migration for `balls`.
- Add required indexes and unique constraints.
- Apply the migration locally and confirm existing users and matches are preserved.
- Update the schema documentation.

Do not add an in-memory-only ball store. The database must support replay after process restart.

### Step 2 — Implement sequence allocation and ball persistence

Create one API-owned function for inserting a ball. It should:

- Validate that the match exists.
- Allocate the next per-match sequence safely.
- Validate runs, wickets, innings, and delivery fields.
- Insert and return the persisted ball from PostgreSQL.
- Commit before returning it to the caller or publishing it.

For sequence safety, choose and document one approach. A simple, understandable single-process approach is to serialize generation per match and enforce unique `(matchId, seq)` in PostgreSQL. To avoid accidental concurrent API instances assigning the same sequence, a stronger approach is to lock the match row in a transaction before reading the current maximum sequence and inserting. Keep the unique constraint as a final safeguard. Handle a uniqueness conflict by retrying only when safe; never silently drop an event.

If using a row lock, use a transaction and a parameterized query. Do not build raw SQL by concatenating request values.

### Step 3 — Build deterministic ball generator

Create a generator that produces valid events from a small explicit distribution, not arbitrary field combinations. It should include:

- Dot balls and singles.
- Twos and threes occasionally.
- Boundaries.
- Occasional wide/no-ball with `isLegal: false`.
- Occasional wicket with consistent dismissal details.

Requirements:

- At least one event per three seconds (target around one per 2–3 seconds).
- Continue across overs and innings forever for the demo match.
- Reset per-innings counters correctly when switching innings.
- Keep player labels stable and readable.
- Use a seedable or injectable random source for reproducible local validation.
- Protect the simulator loop from overlapping ticks. Never start a second interval while the first tick is still persisting.
- Log errors without exposing secrets and resume safely after a transient failure.

The simulator should run in the API process for the single-instance challenge deployment. Do not depend on the browser being open to generate balls.

### Step 4 — Add the admin simulation route

Implement the required route `POST /api/matches/:id/simulate` with server-side admin authorization.

Before implementation, define the route's exact behavior in the API docs. Recommended behavior: generate and persist one valid next ball for the requested match and return that saved ball. It should use the same persistence and sequence path as the background simulator.

- Missing or invalid bearer token: reject.
- Fan role: reject with `403`.
- Admin role: allow.
- Unknown match: return `404`.
- Do not allow callers to submit arbitrary `seq` values.
- Do not allow the admin route to bypass validation or transaction rules.

The always-live background simulator remains active independently. The route is a controlled manual simulation endpoint, not an unauthenticated way to start unlimited overlapping loops.

### Step 5 — Implement HTTP ball history and scoreboard data

Add `GET /api/matches/:id/balls?since=<seq>`.

Contract requirements:

- Return `{ "balls": [...] }`.
- Include every matching ball whose sequence is strictly greater than `since`.
- Sort ascending by `seq`.
- Validate `since` as a non-negative safe integer. Define default behavior when omitted, preferably all balls from sequence 0.
- Return `404` for an unknown match rather than conflating it with a match with no balls.
- Use database pagination if history grows. Keep ordering stable across pages.

Add a way for the web UI to obtain the current scoreboard and enough match metadata. Options:

- Derive score from the complete demo ball history on load for this small demo, or
- Add a scoreboard summary to an existing match endpoint or a dedicated score route.

Prefer a clear score response once the feed grows. If deriving client-side, share the pure scoring function and ensure the browser can bootstrap all events before subscribing. The page must not display an invented starter score.

### Step 6 — Add WebSocket transport

Add a WebSocket route at `/ws?matchId=<id>&since=<seq>`. Use a Fastify-compatible WebSocket plugin or a supported `ws` integration. Confirm the chosen integration works with Fastify's server lifecycle and target deployment host.

Every ball event sent over the socket must be JSON with the required envelope:

```json
{
  "type": "ball",
  "seq": 1,
  "ball": {
    "matchId": "demo"
  }
}
```

The nested ball object should contain the full public ball fields. The outer `seq` must equal the nested `ball.seq` if both are present. Keep the shape documented and stable.

Validate the match ID and `since` query when connecting. Close invalid connections with a suitable WebSocket close code/reason. Do not accept client messages that can alter or create balls.

### Step 7 — Guarantee replay before live delivery

This is the most important concurrency requirement of Day 2.

For each new socket:

1. Create a per-socket state with `replaying = true`, `lastSentSeq = since`, and a live-event buffer.
2. Register the socket with the match fan-out before querying history, so new commits cannot fall into a gap.
3. Query and send persisted events with `seq > since`, ordered ascending.
4. While replay is running, append live events to that socket's buffer instead of sending them immediately.
5. After replay completes, sort the buffered events by `seq`, skip any `seq <= lastSentSeq`, and send the remaining events in order.
6. Switch the socket to live mode. In live mode, send only events with sequence greater than `lastSentSeq`.
7. Update `lastSentSeq` only after scheduling a send successfully; client-side deduplication is still required because delivery can be retried after reconnect.

The replay may overlap with a live broadcast if the ball commits while replay query is in progress. This is expected: merge replay and buffered events by sequence and deduplicate. A single global “send replay, then attach socket” flow is unsafe because it can lose an event committed in the gap.

Handle backpressure and dead sockets: remove closed clients, avoid unbounded buffering, and close a slow consumer if a documented buffer limit is exceeded. Day 2 can use a modest in-memory bound; do not let one disconnected/slow client grow memory without limit.

### Step 8 — Add client live-feed state machine

Implement a small client hook/module with clear states:

- `connecting`
- `live`
- `reconnecting`
- `error` or `offline`

Client behavior:

- Bootstrap events through HTTP and establish the WebSocket without a replay/live race.
- Track the highest contiguous sequence applied, not merely the largest sequence observed.
- Ignore duplicate events with `seq <= lastAppliedSeq`.
- If an unexpected sequence gap is observed, request missing events through HTTP, then resume socket processing in order.
- On close/network loss, reconnect with exponential backoff and jitter, capped to a reasonable delay.
- Include the last applied sequence in reconnect URL.
- Stop retrying when the component unmounts and avoid duplicate sockets in React development/Strict Mode.
- Provide a visible “Live”, “Reconnecting”, or “Offline” indicator and keep the last known score visible during temporary disconnects.

A gap-recovery HTTP request is useful even with WebSocket replay because it protects against bugs, missed client events, and transient transport failures.

### Step 9 — Calculate and render the live scoreboard

Build a pure scoring function with explicit inputs and output. It should return at least:

- innings runs
- wickets
- legal balls
- formatted overs
- run rate
- current over deliveries if needed by the feed

Use a single function for all paths so initial history and incremental socket events produce the same score. Test representative cases mentally and through focused automated tests if requested by the project/testing policy: normal legal deliveries, wide, no-ball, bye/leg-bye, wicket, and zero legal balls.

UI requirements:

- Score, wickets, overs, and run rate update when a ball is applied.
- Ball-by-ball feed is ordered and scrollable without jumping the whole page.
- Wickets and boundaries are visually distinct and also described textually for assistive technology.
- Live state is clear; reconnect state does not hide the score.
- Include first-load, no-balls-yet, API error, WebSocket error, and reconnecting states.
- Mobile layout keeps score and match identity easy to scan.
- Use restrained motion and respect reduced-motion settings.

### Step 10 — Update docs and demonstrate behavior

Update `README.md` and `docs/architecture.md` with:

- Ball schema and scoring semantics.
- HTTP and WebSocket contracts with example requests/messages.
- How the simulator starts and how to stop it locally.
- How `POST /api/matches/:id/simulate` is protected and what it does.
- The replay/buffering ordering strategy.
- Single-instance deployment assumption and scale-out limitation.
- How to verify reconnect by recording a sequence, disconnecting, waiting, and reconnecting from that sequence.

## API contract examples

### Ball history

Request:

```http
GET /api/matches/demo/balls?since=12
```

Response:

```json
{
  "balls": [
    {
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
  ]
}
```

Use actual timestamps at runtime; this example is illustrative only.

### WebSocket ball event

```json
{
  "type": "ball",
  "seq": 13,
  "ball": {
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

The exact fields can be adjusted to existing project conventions, but `type: "ball"`, integer `seq`, and monotonically increasing sequence behavior are mandatory.

## Failure handling

| Failure | Required behavior |
|---|---|
| Database insert fails | Do not broadcast; log safe error context; simulator retries on a later tick. |
| Duplicate sequence conflict | Do not silently skip; surface/log conflict and recover sequence allocation safely. |
| WebSocket disconnect | Client reconnects from its last applied sequence. |
| Client receives duplicate | Ignore event and do not increment score twice. |
| Client detects gap | Fetch missed events over HTTP and apply in order. |
| Unknown match | HTTP returns 404; WebSocket closes with documented invalid-match reason. |
| Fan calls admin simulation endpoint | Return 403. |
| Slow socket | Bound buffer and close the slow client rather than allow unbounded memory. |
| API process restarts | Stored history remains available; simulator resumes from the next stored sequence. |

## Verification checklist

Do not report these as passed until they are actually checked.

### Data and scoring

- Migration applies without losing Day 1 users or matches.
- Every ball has a unique `(matchId, seq)` and non-negative run values.
- Legal balls increase overs; wides and no-balls do not.
- Total runs, wickets, and run rate match a hand-calculated short innings.
- Restarting the API does not erase ball history.

### Simulator

- `demo` generates a new stored ball at least every three seconds.
- Only one loop runs per API instance.
- Sequence increases across every delivery and innings transition.
- The loop continues after a recoverable database failure.

### HTTP and auth

- `GET /api/matches/demo/balls?since=N` returns exactly events with `seq > N`, ascending.
- Missing/invalid `since` has documented behavior.
- Unknown match returns 404.
- Admin simulation rejects no token, invalid token, and fan token; accepts admin token.
- Manual route uses the same sequence and persistence path as the background simulator.

### WebSocket and replay

- A fresh connection receives balls in ascending order.
- A connection with `since=N` receives every stored ball after N, in order.
- A ball committed during replay is delivered exactly once and after lower sequences.
- A live event arrives promptly after commit.
- A disconnected client reconnects and catches up with no missing sequences.
- A duplicate event does not double-count the score.
- A slow or closed socket is removed and does not leak memory.

### UI and accessibility

- Mobile and desktop layouts remain readable.
- Loading, no-history, failure, live, and reconnect states are visible and understandable.
- Score remains visible through a short disconnect.
- Keyboard focus is visible and status updates are announced appropriately.
- Reduced-motion preference is respected.

### Build and deployment

- Run the repository's established formatting, lint, typecheck, and production build commands.
- Confirm the deployed API host supports persistent WebSockets and the simulator process remains alive.
- Verify the frontend uses the deployed API and WebSocket URLs, not localhost.
- Confirm CORS and WebSocket origin settings match the deployed frontend.

## Local verification log (2026-12-23)

The following checks were run against the local API and browser during the Day 2 session:

- [x] Ball history returned ascending sequences; a request after sequence 1449 returned 1450–1454. The simulator timestamps were about 2.5 seconds apart.
- [x] A fan token received `403 Forbidden` from the manual simulation endpoint.
- [x] An admin token received `201 Created`; the route persisted sequence 1706, including a valid wide (`isLegal: false`).
- [x] Unknown match history returned `404 Not Found`.
- [x] Nonnumeric `since=abc` returned `400 Bad Request`.
- [x] API restart retained stored history: the restarted process restored through sequence 1815, persisted 1816 and 1817, and the next restart restored through 1817 before the history endpoint returned 1818–1822 in ascending order.
- [x] With the web page open, stopping the API changed the connection badge from Connected to Reconnecting; starting the API again returned it to Connected.
- [x] Earlier browser replay from `since=100` delivered sequences 101–105 in order; Offline → Online recovery was also confirmed.

These manual checks were local only. The slow-client/backpressure path, a ball committing during the replay/live handoff, recovery after a simulated database failure, and deployment-host WebSocket behavior were not manually exercised. Build and typecheck evidence is recorded in `README.md`; these manual checks do not claim deployment readiness.

## Day 2 definition of done

Day 2 is complete when a deployed or locally running `demo` match continuously stores and broadcasts deliveries, the scoreboard is derived correctly from those events, and a client can reconnect from a previous sequence and receive every missed ball in order before continuing live. The manual simulate route must enforce admin authorization. Documentation and verification results must describe what was actually run, including any deployment or scale limitations.

## Handoff to Day 3

Day 3 can build on persisted innings and over boundaries to implement predictions:

- Prediction bucket submission for `0-5`, `6-10`, and `11+`.
- One prediction per user, match, innings, and over.
- Server-enforced lock at over start.
- Transaction-safe scoring after over completion.
- Leaderboard aggregation and live updates.

The Day 2 ball schema must make innings, over boundaries, legal delivery count, and total runs available so those rules can be implemented without guessing from UI state.
