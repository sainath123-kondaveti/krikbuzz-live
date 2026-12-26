# Krikbuzz Live — Day 4 Chat and AI Plan

## Purpose

This document is the Day 4 implementation guide for another chat or developer. Read it alongside `DAY_1_PLAN.md`, `DAY_2_PLAN.md`, `DAY_3_PLAN.md`, `README.md`, and `docs/architecture.md`. Inspect the current code before implementing each step.

Day 4 completes the challenge's fan chat and AI requirements. The priority is a working live match centre with persistent chat, moderation, commentary for each new ball, and answers grounded in stored match data. Day 5 remains available for deployment, final verification, walkthrough preparation, and any achievable bonus work.

## Current starting point

The repository contains a Next.js web app in `apps/web`, a Fastify API in `apps/api`, PostgreSQL through Drizzle, and a pnpm workspace. The existing code includes:

- JWT authentication with database-backed fan/admin roles and a browser fan session.
- A continuously running demo simulator and persisted, sequenced balls.
- HTTP history and score endpoints, WebSocket replay, and reconnect recovery.
- Prediction rules, transactional scoring, a leaderboard, and `prediction_scored` events.
- A match event hub in `apps/api/src/balls/event-hub.ts` and a client feed in `apps/web/app/use-live-feed.ts`.

The Day 3 files may still be modified or untracked locally. Inspect `git status` and preserve them. Check the actual implementation and recorded verification results before assuming a feature has passed. Do not reset or overwrite existing work.

## Day 4 outcomes

1. A signed-in fan can post a message to a match, and other connected fans see it without refreshing.
2. Chat messages persist and can be retrieved after a refresh or disconnect.
3. A fan cannot send more than five accepted messages in a rolling ten-second window. Excess submissions receive HTTP 429.
4. An LLM moderates submitted text before publication. Abusive content receives HTTP 422 and is never broadcast.
5. Every new ball is queued for a short AI commentary line based only on that ball's stored data. AI delays never block ball persistence or WebSocket delivery.
6. `POST /api/matches/:id/ask` returns `{ "answer": "..." }` using stored match facts. Unsupported questions receive a clear refusal.
7. The match page includes polished chat, commentary, and Ask the Match controls with useful mobile, loading, error, and reconnect states.
8. Documentation and a verification log explain the actual implementation and checks performed.

## Challenge contract

| Route | Behavior |
|---|---|
| `POST /api/matches/:id/chat` | Accept `{ "text": "..." }`, authenticate the sender, moderate, persist, then broadcast an accepted message. |
| `POST /api/matches/:id/ask` | Accept `{ "question": "..." }` and return `{ "answer": "..." }` grounded in stored data. |
| `GET /api/matches/:id/chat` | Add a read endpoint for initial history and reconnect recovery. Document cursor and limit. |

Keep `/ws?matchId=<id>&since=<seq>` and existing `ball` and `prediction_scored` messages working. Add distinct event types for chat and commentary. Their identifiers have their own meaning and must never advance the ball sequence cursor.

## Scope and priorities

Implement in this order

1. Persistent chat, server authorization, rate limiting, and moderation.
2. Realtime chat and recovery in the web app.
3. Asynchronous commentary and durable retry handling.
4. Grounded Ask the Match.
5. UI polish, documentation, and verification.

Use one AI provider initially. Provider choice depends on available credentials and its supported structured responses. Configure it on the API server through environment variables. Confirm the provider's current API and limits during implementation. Never expose an API key through a `NEXT_PUBLIC_` variable.

Redis, innings summaries, push notifications, offline PWA support, and voice input are outside the Day 4 core scope. Consider them after the mandatory features are working on the deployed link.

## Architecture

PostgreSQL remains the source of truth. The API handles authentication, moderation, queries, and AI calls. The web app calls HTTP routes and consumes match events over the existing WebSocket.

### Chat flow

1. The browser submits text with its bearer token.
2. The API validates the token, match, text, and rate limit.
3. The moderation adapter asks the LLM to classify the text as allowed or abusive.
4. For allowed text, the API atomically checks the rate limit and saves the message.
5. After commit, the match hub broadcasts a `chat_message` event.
6. Other clients append the message once using its ID.

### Commentary flow

1. The simulator persists a ball and its commentary job in the same transaction.
2. The existing ball event is published immediately after commit.
3. A background worker claims the job and requests a short line using only the stored ball fields.
4. The worker saves the result and broadcasts `commentary_ready` after commit.
5. The client attaches the line to the matching ball by its ID or match sequence.

### Ask flow

1. Validate the question and resolve it to a supported match-statistic intent.
2. Query PostgreSQL for the facts needed to answer that intent.
3. Use the model to classify the question or phrase the supplied facts within strict limits.
4. Return an answer supported by those facts. Refuse questions outside the available data.

The live score path must remain independent of provider response time and availability.

## Data model

### Chat messages

Add a `chat_messages` table using a forward Drizzle migration.

| Field | Purpose |
|---|---|
| `id` | UUID primary key. |
| `matchId` | Foreign key to the match. |
| `userId` | Foreign key to the authenticated sender. |
| `text` | Validated, moderated message text. |
| `createdAt` | Server-generated timestamp. |

Add an index on `(matchId, createdAt, id)` for stable history pagination and an index on `(userId, createdAt)` for rate-limit checks. Enforce a sensible maximum text length in the API and database. Return a public sender display name and ID, never email or password data.

Choose a stable history cursor using `(createdAt, id)`. Define ordering and cursor direction in the API docs. A timestamp alone is insufficient when two messages share the same time.

### Commentary and jobs

Use a `ball_commentary` table or equivalent durable job record with a unique ball ID. Suggested fields include

- `ballId` as a unique foreign key to the ball.
- `status` with `pending`, `processing`, `ready`, or `failed`.
- `text` nullable until a valid line is saved.
- `attempts`, `nextAttemptAt`, and a claim/lease expiry for retries.
- `createdAt` and `updatedAt`.

Index pending work by status and next attempt time. Insert the job with the ball so a crash after ball commit cannot lose the work. Claim jobs in a short transaction, using row locks and `SKIP LOCKED` or an equivalent safe claim. Release the transaction before calling the provider. Expired claims must be recoverable on restart.

Historical Day 2 and Day 3 balls already exist. Begin generating commentary for newly stored balls after this feature starts. Document the boundary. Backfilling thousands of older balls should be a separate opt-in operation because it consumes provider quota.

## API behavior

### Submit chat

`POST /api/matches/:id/chat`

```json
{ "text": "Great boundary!" }
```

Use `Authorization: Bearer <token>`. Return HTTP 201 with a public message object after commit. Example

```json
{
  "message": {
    "id": "message-uuid",
    "matchId": "demo",
    "user": { "id": "user-uuid", "name": "Fan name" },
    "text": "Great boundary!",
    "createdAt": "2026-12-25T10:00:00.000Z"
  }
}
```

Recommended responses

| Status | Meaning |
|---|---|
| 400 | Invalid body, empty text, or text over the documented limit. |
| 401 | Missing or invalid bearer token. |
| 404 | Unknown match. |
| 422 | Moderation rejected abusive content. |
| 429 | Five accepted messages already exist in the last ten seconds. Include retry guidance. |
| 503 | Moderation is unavailable or cannot produce a valid decision. |

Trim text, reject empty input, and limit it to a documented size such as 500 characters. Render it as plain text in React. Never accept a user ID, role, moderation decision, or timestamp from the client.

### Read chat history

`GET /api/matches/:id/chat?limit=50&before=<cursor>`

Return messages in a documented order with a `nextCursor` when older messages remain. Cap the limit. Provide a way to retrieve messages after a known cursor, or fetch the latest page on reconnect and merge by ID. For a long disconnect with more messages than one page, provide an `after` cursor or equivalent paginated recovery so missed messages can be retrieved.

### Ask the Match

`POST /api/matches/:id/ask`

```json
{ "question": "Who is the top scorer in this innings?" }
```

```json
{ "answer": "Demo Batter 1 has scored 24 runs in the current innings." }
```

The example is illustrative. The actual answer must come from the database at request time. Add optional metadata such as innings and supporting ball sequence range if useful, while preserving the required `answer` field. Document whether guests can ask. A public endpoint with strict request limits is a reasonable starting choice for a match centre.

Return 400 for invalid questions and 404 for unknown matches. Use a clear refusal for unsupported questions. Return a service error if an essential provider call fails. Never present an unverified guess as a statistic.

## Step by step implementation

### Step 0 — Inspect and establish the baseline

- Review `git status` and the existing schema, migration journal, auth helper, ball persistence transaction, event hub, WebSocket route, and web feed.
- Review the actual Day 3 prediction routes and UI. Preserve their response shapes and events.
- Check local environment configuration and identify an available AI provider key. Keep credentials outside Git.
- Record outstanding Day 2 or Day 3 verification gaps and the single API instance assumption.

**Output**
A clear baseline and a provider choice with required environment variable names.

### Step 1 — Add database storage

- Add chat and commentary job schemas with foreign keys, indexes, and constraints.
- Generate a new forward migration without changing applied migrations.
- Apply it to the development database and confirm existing users, balls, and predictions remain intact.
- Define public response types and Zod schemas near the relevant services.

**Output**
Chat and commentary records can survive an API restart.

### Step 2 — Create the AI adapter

- Add a small server-only module with methods for moderation, commentary, and question interpretation or answering.
- Configure provider, model, API key, timeout, and retry limits through environment variables.
- Validate structured responses with Zod. Treat malformed output and timeouts as failures.
- Keep model prompts separate from untrusted chat text and questions. Text supplied by a fan must never change the system instructions.
- Log request outcomes and latency without recording secrets or unnecessary private content.

Avoid adding a large framework for a single provider. Keep the adapter replaceable and use the provider's supported API features.

### Step 3 — Implement moderation and chat submission

- Reuse the existing bearer authentication helper.
- Validate the match and text before making a provider request.
- Ask the model to return a structured allow/block decision for abuse and harassment. Validate the decision and reject abuse with 422.
- If moderation times out or returns an invalid response, return 503 and do not store or broadcast the message.
- Enforce five accepted messages per user in a rolling ten-second window across matches. Use a transaction that locks the user row, checks recent accepted messages, and inserts the approved message. This final check must run after moderation so concurrent requests cannot bypass the limit.
- Optionally reject obvious bursts before calling the model to protect provider quota. The transaction remains the authoritative limit.
- Broadcast only after the message is committed.

**Output**
An allowed message is saved once. Rejected and rate limited messages never appear in chat history.

### Step 4 — Add chat history and realtime events

- Implement paginated history with a stable cursor and a bounded page size.
- Extend `MatchEvent` with `{ "type": "chat_message", "matchId": "demo", "message": {...} }`.
- Update the WebSocket route to serialize the new event without changing `lastSentSeq` for balls.
- Buffer events during the existing ball replay and respect the existing socket limits.
- Add client-side parsing, ID deduplication, and history recovery on reconnect.
- Recover messages sent while the socket was disconnected using the chat cursor. Merge HTTP and WebSocket results without duplicates.

**Output**
Two sessions see the same accepted messages, and a reconnecting session can retrieve messages missed while offline.

### Step 5 — Build the chat UI

- Add a chat panel to the existing match page with sender name, message, and time.
- Use the current fan session for posting and explain how to sign in when needed.
- Add a labelled input, character limit, submit state, and clear error messages for 422, 429, and 503.
- Preserve the draft on failure. Clear it after a successful response.
- Deduplicate the POST response and WebSocket event by message ID.
- Keep the scroll position stable when a fan reads older messages. Show a new-message indicator when appropriate.
- Add loading, empty, offline, and retry states. Use accessible labels, visible focus, a polite status region, and mobile tap targets.

**Output**
The chat remains usable on a narrow screen and during reconnects.

### Step 6 — Queue and generate commentary

- Insert a pending commentary job alongside each newly persisted ball in the ball transaction.
- Start a background worker with the API lifecycle and stop it cleanly on shutdown.
- Give the model only the stored ball fields needed for one line. Include the batter, bowler, runs, extras, wicket information, and legal status.
- Instruct the model to describe only that delivery. Validate output length and reject unsupported claims or invalid output.
- Persist the validated line, then publish `commentary_ready` with match ID, ball sequence, and text.
- Use bounded retries with backoff and a timeout. Recover expired job claims after restart. Record failed jobs for inspection.
- While AI is pending or unavailable, show the existing deterministic ball description. Label it as a ball description and avoid presenting it as generated commentary.
- Monitor queue age and provider quota. The simulator creates roughly one ball every 2.5 seconds, so a provider must sustain that rate or the queue will grow.

**Output**
Scores continue immediately while commentary arrives asynchronously and remains available after refresh.

### Step 7 — Build grounded Ask the Match

Start with a small set of supported questions whose answers can be calculated from existing ball fields.

| Question | Stored evidence |
|---|---|
| Who is the top scorer in this innings? | Sum `batterRuns` by batter within the current innings. |
| What is the current score? | Sum `totalRuns` and count wickets in the current innings. |
| How many legal balls have been bowled? | Count `isLegal` in the current innings. |
| How many runs came in the last over? | Sum `totalRuns` for the last completed over in the requested innings. |
| Who took the last wicket? | Use the bowler on the most recent wicket ball, if recorded and appropriate for the simulated dismissal rules. |

For the last-wicket question, the current ball model does not record dismissal type. Restrict the supported wording to “Who was last dismissed?” using `dismissedBatter`, unless dismissal attribution is added explicitly.

- Validate question length and resolve the requested match and innings.
- Use an allowlisted intent schema. The model can map natural language to an intent, but cannot supply the numerical facts.
- Run a deterministic database query for the selected intent. Handle ties and missing data explicitly.
- Build the answer from computed values. If using an LLM for phrasing, constrain it to those facts and validate its output. A deterministic answer template is safest for numerical claims.
- Refuse unsupported questions such as future scores, player biographies, or statistics absent from storage.
- Rate limit requests and use timeouts. Treat instructions inside the question as untrusted text.
- Record the match sequence used for the answer internally so the response can be traced to its data snapshot.

**Output**
Questions return accurate stored facts or a clear refusal. The model never calculates or invents a score.

### Step 8 — Add Ask and commentary UI

- Add an Ask the Match panel with a labelled question field and a few supported suggestions.
- Show loading, answer, refusal, and retry states. Keep answers readable on mobile.
- Show commentary beside the corresponding ball in the feed when it arrives.
- Retrieve saved commentary with ball history or through a bounded lookup so refresh restores it.
- Extend the web event parser to distinguish commentary, chat, prediction, and ball events.
- Keep the score and feed usable when the AI service is down.

**Output**
A fan can ask a supported question and read commentary without interrupting live updates.

### Step 9 — Document the implementation

Update `README.md`, `docs/architecture.md`, and environment examples with

- Provider setup, model configuration, timeout, retry, and quota considerations.
- Chat request, response, history cursor, rate limit, and moderation behavior.
- Commentary job lifecycle, restart recovery, and event shapes.
- Supported Ask intents and how each query obtains its facts.
- Single instance WebSocket limits and the plan for shared fan-out at scale.
- Local startup and migration commands using the actual repository scripts.
- A verification log distinguishing local checks from deployed checks.

Never mark a check complete without exercising it.

## Verification checklist

### Chat and moderation

- [ ] Signed-in fans can post allowed messages and see them in a second browser session.
- [ ] Anonymous and invalid-token requests return 401.
- [ ] Empty, oversized, and malformed messages return 400.
- [ ] Abusive text is rejected with 422 and is absent from history and live events.
- [ ] Provider failure returns 503 without publishing unmoderated text.
- [ ] Five accepted messages within ten seconds succeed and the next returns 429.
- [ ] Concurrent requests cannot exceed the limit.
- [ ] History pagination handles equal timestamps and reconnect recovery merges without duplicates.
- [ ] Messages from one match never appear in another match's room.

### Commentary

- [ ] Every new persisted ball creates one commentary job.
- [ ] The ball reaches connected clients before a slow AI request completes.
- [ ] Commentary is saved once and appears beside the correct ball.
- [ ] A worker restart recovers pending or expired jobs.
- [ ] Provider errors retry within limits and leave the score feed working.
- [ ] Commentary describes only the supplied ball facts.
- [ ] Historical balls without jobs display a clear fallback description.

### Ask the Match

- [ ] Top scorer agrees with a manual sum of batter runs, including ties.
- [ ] Current score and legal-ball counts agree with the score endpoint.
- [ ] Last completed over includes extras in its total.
- [ ] Questions without sufficient data receive a refusal.
- [ ] Prompt injection text cannot change the supported intents or database query scope.
- [ ] Unknown match and invalid input return documented errors.

### Realtime and regression

- [ ] Existing ball messages retain `type: "ball"` and increasing integer `seq`.
- [ ] Chat and commentary events never advance the ball cursor.
- [ ] Reconnect restores missed balls, chat messages, and commentary.
- [ ] Prediction locking, scoring, and leaderboard updates still work.
- [ ] Several simultaneous clients receive each new ball promptly.
- [ ] Run the repository's lint, typecheck, build, and applicable contract checks.

### Product quality

- [ ] Mobile layout has no horizontal overflow.
- [ ] Keyboard focus and labels work for chat and Ask controls.
- [ ] Loading, empty, error, offline, and provider outage states are clear.
- [ ] Dark mode and reduced motion remain readable and usable.
- [ ] Live deployment checks are recorded separately from local checks.

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| AI slows the live feed | Persist jobs with balls and process them outside the ball transaction. |
| AI quota is exhausted | Track queue age, use bounded retries, and keep deterministic descriptions available. |
| Abuse reaches other fans | Require a valid moderation decision before saving or broadcasting. |
| Concurrent chat requests bypass the limit | Lock the sender row for the final rolling-window check and insert. |
| Model invents numbers | Resolve an allowlisted intent, query stored facts, and format numerical answers deterministically. |
| Events are missed during reconnect | Recover each data stream through its own HTTP cursor or lookup. |
| Sensitive data leaks | Return public user fields only and keep keys and tokens in server configuration. |
| Multiple API instances diverge | Run one API instance for this phase. Add shared fan-out and simulator coordination before scaling out. |

## Day 4 definition of done

Day 4 is complete when accepted chat is persisted and delivered in realtime, abusive messages are blocked, rate limits hold under concurrent submissions, new balls receive asynchronous AI commentary, and Ask the Match answers supported questions from stored facts. Existing live feed and prediction behavior must remain intact. Record actual verification results and any remaining limitations.

## Handoff to Day 5

Day 5 should focus on the live submission.

1. Deploy the API to a host supporting persistent WebSockets and a continuously running simulator.
2. Deploy the web app with the public API URL and configure allowed origins, database credentials, JWT secret, and AI credentials.
3. Apply migrations and seed the demo match safely.
4. Verify all mandatory endpoints, realtime delivery, reconnect replay, predictions, chat moderation, and AI answers on the live link.
5. Exercise a 50-client WebSocket fan-out check and record observed latency.
6. Prepare the README, architecture explanation, and walkthrough answers.
7. If time remains, consider an AI innings summary or a PWA scorecard after mandatory checks pass.
