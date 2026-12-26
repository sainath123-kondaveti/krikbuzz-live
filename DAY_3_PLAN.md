# Krikbuzz Live — Day 3 Predictions and Leaderboard Plan

## Purpose of this document

This is the detailed implementation plan for Day 3 of Krikbuzz Live. It is meant to be reusable in another chat or by another developer. Use it together with `DAY_1_PLAN.md`, `DAY_2_PLAN.md`, the current repository, and its existing API documentation.

Day 3 adds over-run predictions and a live leaderboard. The server owns the prediction window, lock time, result, and points. The browser only submits a choice and displays the result.

## Starting point and repository context

The repository currently uses pnpm, Next.js, Fastify, TypeScript, PostgreSQL, Drizzle, Zod, JWT, and Argon2. The existing implementation includes:

- User accounts with server-side `fan` and `admin` roles.
- The `demo` match and persisted `balls` table.
- A background demo simulator that persists deliveries and publishes them.
- HTTP ball history and score routes.
- WebSocket ball replay and live delivery.
- A client-side live feed and scoreboard.
- Day 1 and Day 2 documentation and a local verification log.

The working tree may contain Day 2 changes that have not been committed yet. Before starting Day 3, inspect `git status`, preserve all existing work, and do not reset, stash, overwrite, or “clean up” files unless explicitly asked. Inspect current schema, auth helper, route prefixes, ball persistence, simulator transitions, WebSocket event shape, and client state before making changes. Follow the real implementation rather than recreating it from this plan.

## Day 3 objective

Complete this end-to-end prediction flow:

1. An authenticated fan can predict the total runs in an upcoming over using `0-5`, `6-10`, or `11+`.
2. The API checks that the requested innings and over are the next eligible over and have not started.
3. A fan can submit only one prediction for that match, innings, and over.
4. The prediction locks when the first ball of the predicted over begins.
5. When the over ends, the server totals all runs in that over and scores each prediction exactly once.
6. Exact bucket match earns 10 points; an adjacent bucket earns 3; other guesses earn 0.
7. `GET /api/matches/:id/leaderboard` returns ranked user totals.
8. Fans can see their own choice, lock/result state, points, and leaderboard updates in the UI.
9. The behavior remains correct when a request races with the simulator's first delivery of the over, when a delivery includes extras, and when the server restarts.

## Challenge contract to preserve

- `POST /api/matches/:id/predictions` accepts `{ innings, over, bucket }`.
- `bucket` is exactly one of `0-5`, `6-10`, or `11+`.
- `GET /api/matches/:id/leaderboard` returns leaderboard data.
- Authenticated users are required for predictions. The server derives the user identity from the bearer token.
- The existing WebSocket ball envelope remains valid. All ball messages continue to have `type: "ball"` and an increasing integer `seq`.

Keep route prefixes consistent with the existing code. Do not accept user ID, role, points, actual runs, or prediction status from the client.

## Product and rules decisions

### Prediction target

A prediction is for a specific upcoming over, identified by `(matchId, innings, over)`. It can be submitted while that over has not started. A prediction is locked as soon as the first persisted delivery for that target over exists, including an illegal delivery such as a wide or no-ball. The API must not use the browser clock to decide whether a prediction is open.

The target must be the next eligible over according to persisted match history, not an arbitrary future or past over. At the start of a fresh demo match, the eligible target is innings 1, over 1. While an over is in progress, the eligible target is the following over, so fans have time to predict before it starts. If the latest over is complete, the next over becomes eligible immediately and remains open until its first ball is persisted. After an innings completes, the next eligible target is over 1 of the next innings.

This policy needs a server-side helper that derives match position from stored balls. Document it in the API guide and UI. Do not trust submitted `innings` and `over` just because they are valid integers.

### Runs counted for an over

The actual over total is the sum of `totalRuns` across every delivery assigned to that innings and over. This includes batter runs and extras, including wides and no-balls. The bucket boundaries are inclusive:

- `0-5`: total is 0 through 5.
- `6-10`: total is 6 through 10.
- `11+`: total is 11 or more.

The over is complete after six legal deliveries, or earlier if the innings ends due to the defined innings rule (for example, ten wickets). Illegal deliveries add runs but do not count toward six legal balls. A completed 20th over also completes the innings.

Use the existing ball model's `isLegal`, `totalRuns`, `innings`, and `overNumber` fields. Avoid reimplementing a conflicting definition of an over in UI code.

### Points

- Correct bucket: 10 points.
- One adjacent bucket: 3 points.
- Non-adjacent bucket: 0 points.

Adjacency is ordered: `0-5` is adjacent to `6-10`; `6-10` is adjacent to both other buckets; `11+` is adjacent to `6-10`. Do not score `0-5` as adjacent to `11+`.

## Data model

Add a `predictions` table in PostgreSQL. Suggested fields:

- `id`: UUID primary key.
- `matchId`: foreign key to matches.
- `userId`: foreign key to users.
- `innings`: positive integer.
- `overNumber`: positive integer.
- `bucket`: constrained to `0-5`, `6-10`, or `11+`.
- `actualRuns`: nullable integer until the over is completed.
- `actualBucket`: nullable bucket until scoring.
- `points`: nullable or zero while pending, finalized after the over.
- `status`: `pending` or `scored`.
- `createdAt`: server timestamp.
- `scoredAt`: nullable server timestamp.

Required constraints and indexes:

- Unique `(matchId, userId, innings, overNumber)` to enforce one prediction per fan per over, even if two requests race.
- Foreign keys to the match and user.
- Checks for positive innings and over number, valid bucket, non-negative actual runs and points.
- Index `(matchId, innings, overNumber)` for scoring a completed over.
- Index `(matchId, userId, innings, overNumber)` or rely on the unique index for a fan's existing prediction lookup.
- If the schema uses a status enum, constrain it to the documented states.

A second score-ledger table is not needed for the first implementation if the prediction row itself stores the one-time final result. Add a separate ledger only if there is a concrete audit or event requirement. Keep the scoring operation idempotent either way.

## Concurrency and transaction design

This is the most important engineering concern on Day 3. A request can arrive at the same time the simulator persists the first ball of an over.

The existing Day 2 `persistBall` locks the match row with `FOR UPDATE` while allocating the sequence. Prediction submission should use the same match row lock. This serializes the two operations for a given match:

- If the prediction transaction obtains the lock first, it verifies that the target over has not started, inserts the prediction, and commits. The ball is then persisted afterward, so the prediction is valid and locks at start.
- If the ball transaction obtains the lock first, it inserts the first target delivery and commits. The prediction transaction then observes the delivery and rejects the late submission.

Keep the unique prediction constraint as a second protection against concurrent duplicate requests. Translate its conflict into a stable client error (for example, `409 Conflict`) rather than a generic server error.

When a delivery completes an over, persist the delivery and score the pending predictions in one database transaction if practical. This prevents a committed final ball with an indefinitely unscored over if the process exits between those operations. The operation should:

1. Lock the match row.
2. Insert the ball.
3. Determine whether that delivery completes the over/innings using authoritative persisted context.
4. If complete, calculate total `totalRuns` for that target over.
5. Update only pending predictions for that exact over with actual total, bucket, points, status, and scored time.
6. Commit.
7. Publish the ball and any leaderboard/result update after commit.

If the current code structure makes combining ball persistence and prediction scoring too invasive, use an idempotent scoring service invoked after commit and add a reliable recovery path that finds completed but still-pending predictions on startup or on subsequent simulator ticks. Document this tradeoff. The preferred design is transactional scoring.

Never calculate a prediction's final score from a client request or from a message that has not committed to the database.

## API behavior

### Submit a prediction

`POST /api/matches/:id/predictions`

Request example:

```json
{
  "innings": 1,
  "over": 7,
  "bucket": "6-10"
}
```

Server behavior:

1. Require and verify bearer auth using the existing helper.
2. Derive `userId` from the authenticated database user.
3. Validate positive safe integer innings and over values, plus the exact bucket union.
4. Confirm the match exists.
5. Lock the match row in a transaction.
6. Derive the next eligible target from stored ball history.
7. Reject a request for a past, started, or non-next over.
8. Insert one prediction and return a safe response.
9. Return the existing prediction if the API contract or chosen idempotency behavior allows it; otherwise return a conflict. Document one behavior consistently.

Recommended successful response:

```json
{
  "prediction": {
    "id": "...",
    "matchId": "demo",
    "innings": 1,
    "over": 7,
    "bucket": "6-10",
    "status": "pending",
    "points": null
  }
}
```

Use a stable error mapping:

- `401 Unauthorized`: missing or invalid token.
- `404 Not Found`: unknown match.
- `400 Bad Request`: invalid fields or bucket.
- `409 Conflict`: duplicate, locked, or not the next eligible over (include a clear machine-readable error code if the existing API error format supports it).

Do not expose other users' prediction choices before the over begins unless there is a deliberate product decision to reveal them. Keeping picks private until lock prevents herd behavior and keeps the challenge simple.

### Leaderboard

`GET /api/matches/:id/leaderboard`

Recommended response:

```json
{
  "leaderboard": [
    {
      "rank": 1,
      "userId": "...",
      "name": "Fan name",
      "points": 23,
      "predictionsScored": 3,
      "correctBuckets": 2
    }
  ]
}
```

Requirements:

- Use only scored prediction points.
- Include users with zero points only if they have at least one prediction for the match; document whether zero-prediction users are excluded.
- Sort by points descending, then correct buckets descending, then a deterministic tie-break such as name or user ID. All ties in points should receive the same visible rank if that is the chosen product behavior; document rank semantics.
- Do not expose email addresses or password data.
- Return an empty array if no scored predictions exist.
- Return 404 for an unknown match.

Add a way for the authenticated user to see their own pending pick and result. Preferred small solution: include an optional `myPrediction` object in the leaderboard payload when authenticated, or add a focused route. Do not return all other pending picks. If tests expect the leaderboard shape to be just a leaderboard array, follow the existing documented response and add a separate `GET` route for the user's prediction instead. Keep the required route's basic contract intact.

### Prediction lookup and recovery

The task explicitly requires POST predictions and GET leaderboard. The UI also needs its own saved pick after refresh. Plan a small authenticated read path, such as:

`GET /api/matches/:id/predictions/me?innings=<n>&over=<n>`

This returns the current fan's prediction or `null`, plus lock/result state. Validate input and derive user ID from the bearer token. If a read endpoint is not added, an authenticated response can include the user's choice, but avoid disclosing other fans' pending selections.

## Realtime leaderboard updates

The leaderboard must feel live after an over settles. Choose the smallest reliable update path compatible with the existing WebSocket client:

- Keep all current `type: "ball"` events unchanged.
- Add a documented message such as `{ "type": "prediction_scored", "matchId", "innings", "over", "leaderboard" }` after the transaction that scores the over commits, or `{ "type": "leaderboard", ... }` with a clear payload.
- The client validates this message before applying it and refreshes the leaderboard from the HTTP endpoint if parsing or sequence context is unclear.
- Do not broadcast a leaderboard result before the corresponding prediction updates commit.
- If adding additional WebSocket message types puts Day 2 ball handling at risk, use a simple authenticated polling refresh as an interim path and record it clearly. Poll only when needed; do not fetch on every React render.

If additional messages are sent over `/ws`, the ball handler must continue to ignore non-ball messages safely, and the client must keep the existing ball sequence ordering logic intact.

## User interface plan

Add a prediction experience to the existing match centre without disturbing the scoreboard or ball feed.

### Prediction panel

Display:

- Target innings and over.
- Three clearly labelled bucket options.
- A visible open/locked state.
- Submit button with disabled/loading behavior.
- The user's saved selection after submission.
- Clear feedback for already submitted, locked, offline, and failed requests.
- A result after the over completes: actual runs, actual bucket, points earned.

The panel should not show the prediction form for an already-started over. While it is locked or waiting for the next prediction window, show why and when the next opportunity will open.

### Leaderboard panel

Display:

- Rank, fan display name, points, and a small correct-prediction count.
- Current user's row clearly marked without relying on color alone.
- Empty state before the first scored over.
- Loading and error/retry states.
- Live update behavior when an over settles.

### Visual and accessibility quality

- Mobile first; keep the three bucket choices easy to tap and compare.
- Use semantic button controls for buckets, with `aria-pressed` or radio-group semantics.
- Make lock state and scoring results available to screen readers through a concise status region.
- Preserve visible keyboard focus and logical tab order.
- Ensure disabled buttons are truly disabled and have visible explanation.
- Distinguish selected, locked, correct, and adjacent states using text/icons as well as color.
- Respect reduced motion and avoid unnecessary leaderboard row animations.

## Work sequence

### Step 0 — Inspect Day 2 and preserve work

- Review Git status; do not discard Day 2 changes.
- Read the current schema, ball insert transaction, simulator state restoration, scoring function, auth helper, WebSocket hub/client, and API errors.
- Confirm actual response shapes and prefix behavior.
- Run the current app only if needed to understand baseline behavior; do not claim stale values are current without querying them.
- Record known Day 2 gaps, especially untested deployment-specific WebSockets and transaction race paths.

**Output:** confirm that predictions can build on the actual day 2 code and identify any schema semantics that require alignment.

### Step 1 — Define prediction rules and shared types

- Finalize target-window behavior described above.
- Define bucket type, prediction status, and response types.
- Define a pure helper to bucket an actual total and assign points.
- Define how an over completes: six legal balls, innings all-out, or end of configured overs.
- Align simulator/score logic with the same innings rules; avoid separate off-by-one implementations.

**Output:** documented rules and shared server/client types.

### Step 2 — Add schema and migration

- Add the prediction table, foreign keys, constraints, and indexes.
- Generate a forward migration.
- Apply the migration to the development database.
- Confirm existing users, matches, and ball history remain intact.
- Do not edit historical migrations that may already have been applied.

**Output:** durable prediction storage and one-prediction-per-over enforcement.

### Step 3 — Implement prediction submission service

- Add request validation.
- Add authenticated route handling.
- Lock the match row in the same transaction pattern as Day 2 ball persistence.
- Derive the eligible next over from persisted delivery history.
- Enforce target open/lock rules and unique prediction.
- Return safe, stable errors and the submitted user's prediction.

**Output:** a fan can submit one valid prediction; a late or duplicate prediction is rejected.

### Step 4 — Implement over completion and scoring

- Extend the ball persistence flow or add a transactional scoring service.
- Detect completion from legal-ball count and innings-end rules.
- Total all runs in the target over, including extras.
- Determine actual bucket.
- Score each pending prediction exactly once.
- Persist actual runs, actual bucket, points, status, and score time.
- Ensure API restart or repeated scoring does not double-award points.

**Output:** every completed over settles its pending predictions once and only once.

### Step 5 — Implement leaderboard and current-user state

- Add `GET /api/matches/:id/leaderboard`.
- Aggregate points and correct buckets from scored predictions.
- Apply deterministic ordering and documented tie behavior.
- Add focused current-user prediction lookup for refresh recovery.
- Keep emails and sensitive user data out of the response.

**Output:** the leaderboard is correct after scoring and the user can recover their own prediction after reload.

### Step 6 — Add realtime leaderboard state

- Add a prediction-scored/leaderboard WebSocket message after commit, or implement a documented polling refresh as an interim approach.
- Update the client parser to distinguish ball and leaderboard events.
- Preserve sequence checks and reconnect replay for ball messages.
- Refresh from HTTP on reconnect to recover a leaderboard update missed while offline.

**Output:** clients see the newly scored leaderboard without a full page reload.

### Step 7 — Build polished prediction and leaderboard UI

- Add prediction card to the match page.
- Add current-user selection, lock, and result states.
- Add responsive leaderboard card/table with rank, display name, points, and correct count.
- Implement loading, empty, error, reconnect, and pending-result states.
- Verify keyboard and screen-reader behavior and mobile tap targets.

**Output:** a fan understands what over they are predicting, whether their choice was accepted, and how many points they earned.

### Step 8 — Update docs and verification log

Update README/API/architecture docs with:

- Prediction request and response examples.
- Auth requirement and server-derived user ID.
- Prediction target window and lock condition.
- Bucket totals and exact/adjacent scoring table.
- Over-completion rules.
- Duplicate handling and transaction behavior.
- Leaderboard ranking/tie behavior.
- Realtime update method and restart recovery.

Record only checks that were actually run. Distinguish local browser checks from deployed-link checks.

## Scoring reference table

| Guess | Actual 0-5 | Actual 6-10 | Actual 11+ |
|---|---:|---:|---:|
| 0-5 | 10 | 3 | 0 |
| 6-10 | 3 | 10 | 3 |
| 11+ | 0 | 3 | 10 |

## Verification checklist

Do not mark items as passed until they have actually been exercised.

### Data and API

- Migration applies without losing Day 2 balls or Day 1 users/matches.
- Unauthorized prediction requests return 401.
- The server ignores or rejects a client-supplied user ID or role.
- Valid bucket values are accepted; invalid values are rejected.
- Unknown match returns 404.
- A valid fan submission is saved and returned without exposing other users' pending picks.
- A second submission for the same user/match/innings/over is rejected predictably.
- A request for an old or started over is rejected.
- An arbitrary future over is rejected.
- Refreshing can recover the user's own saved prediction.

### Lock race

- Submit a prediction just before the first delivery of the target over: it is accepted and then locks.
- Submit a prediction after the first target delivery is persisted: it is rejected.
- Run simultaneous submission and first-ball persistence repeatedly; the shared match-row lock produces one consistent order, without a prediction accepted after lock.
- Concurrent duplicate submissions produce exactly one stored prediction.

### Scoring

- 0–5 total maps to `0-5`; 6–10 maps to `6-10`; 11+ maps to `11+`.
- A wide/no-ball contributes to total over runs but does not count as a legal ball.
- Bye/leg-bye extras are included in total runs.
- The over does not settle after six deliveries if some were illegal and fewer than six legal deliveries exist.
- The over settles at six legal deliveries, even if the delivery ordinal is greater than six.
- An innings that ends before six legal balls settles its pending prediction.
- A 20-over innings boundary settles its final over.
- Points match the scoring table exactly.
- Repeated settlement or server restart does not award points twice.

### Leaderboard and realtime

- Leaderboard points equal the sum of stored scored prediction points.
- Tie-break order is deterministic and rank semantics are consistent.
- Pending predictions do not add points.
- Private user data and other fans' pending picks are not exposed.
- The client updates after a completed over without reloading.
- A disconnected client recovers the current leaderboard after reconnect or refresh.
- Ball messages still arrive with `type: "ball"`, increasing `seq`, and unchanged ball replay behavior.

### UI and accessibility

- Bucket choices have visible selected and disabled states.
- The submit action prevents accidental repeated submissions while in flight.
- Error and lock messages explain the next action.
- Current user's leaderboard entry can be recognized without color alone.
- Loading and empty leaderboard states are useful.
- Mobile layout has no horizontal overflow and bucket controls are easy to tap.
- Keyboard navigation, visible focus, and assistive status announcements work.
- Reduced-motion preference is respected.

### Build and regression

- Run repository formatting, lint, typecheck, and production build commands.
- Re-check auth, health, match listing, ball history, score, WebSocket replay, and reconnect after the prediction changes.
- Run against a local API/database first; separately verify deployed behavior if deployment is available.

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| Prediction accepted after the over begins | Serialize ball insertion and prediction insert by locking the same match row. |
| Duplicate points after retry or restart | Persist scored status/result and update only pending rows in a transaction. |
| Extras counted incorrectly | Sum `totalRuns` for every delivery; use `isLegal` only for over completion. |
| Ambiguous target over | Derive the next eligible over on the server and document one precise policy. |
| Exposing popular picks before lock | Keep pending picks private; expose only the current user's pick. |
| Leaderboard stale after reconnect | Refresh leaderboard over HTTP on connect/reconnect, and publish score updates after commit. |
| Day 2 regressions | Preserve ball envelope and sequence logic; run existing local feed/replay checks again. |
| Long history query for match position | Add an appropriate indexed query or a small authoritative match-state projection only if measured history makes full replay too expensive. Do not prematurely cache stale state. |

## Day 3 definition of done

Day 3 is complete when a fan can make one valid prediction for the next eligible over, the server locks it when that over starts, the completed over is bucketed and scored once, and the leaderboard reflects the saved results. The UI must recover a fan's prediction and leaderboard after refresh or reconnect. Existing live balls, scoreboard, and reconnect behavior must still work. Documentation and verification results must describe what was actually tested.

## Handoff to Day 4

Day 4 can implement fan chat and AI moderation, then begin AI commentary and Ask the Match if time allows. The prediction work should leave:

- Authenticated route patterns for fan actions.
- A match-scoped transaction/locking pattern.
- A pattern for publishing non-ball events after database commit.
- A leaderboard UI treatment that can coexist with chat and AI panels.

Avoid coupling predictions to the UI's local time or simulator's in-memory state; Day 4 features should follow the same server-authoritative approach.
