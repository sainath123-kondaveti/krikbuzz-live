# Krikbuzz Live — Day 5 Deployment and Submission Plan

## Purpose

This is the reusable Day 5 plan for the final deployment of Krikbuzz Live. Give this file and the repository to the next chat. Read `DAY_1_PLAN.md` through `DAY_4_PLAN.md`, `README.md`, `docs/architecture.md`, and `docs/day4-verification.md` for context.

Day 5 turns the locally working application into a public submission. The goal is a reliable live link that meets the challenge contract, with evidence for the 50-client realtime check and a clear explanation for the 20-minute walkthrough.

The challenge states that submissions close **Sunday, December 27, 2026 at 11:59 PM IST**. Confirm the deadline shown in the challenge portal. Aim to have the public link working before the final submission window. Reserve time for fixes and submission.

## Starting point

The repository uses pnpm, Node.js 22, Next.js, Fastify, PostgreSQL, Drizzle, and WebSockets. It includes authentication, the demo simulator, persisted ball history, score calculation, replay, predictions, leaderboard, chat, moderation, commentary, and Ask the Match.

The Day 4 verification log records local observations and 15 passing automated API tests. Those tests use mocked AI responses. The log identifies additional checks and confirms that deployed checks had not yet been performed at the time of writing.

The current API server binds to `127.0.0.1:4000` and permits local web origins only. These settings must be adapted for public hosting. The API uses an in-process simulator, event hub, and some rate limiting. Plan for one API instance until shared coordination and fan-out are implemented.

The working tree may contain uncommitted Day 3 and Day 4 changes, migrations, documentation, and PDFs. Inspect `git status` and preserve them. Check the current code and actual verification results before making assumptions.

## Day 5 outcomes

- A publicly accessible HTTPS web app with a continuously updating demo match.
- A public HTTPS API and WSS endpoint that meet the required contract.
- Managed PostgreSQL with all migrations applied and `demo` seeded.
- Real AI provider configuration for moderation, commentary, and grounded answers.
- Successful live checks for auth, scoring, replay, predictions, chat, and AI.
- A recorded 50-client fan-out measurement with observed latency and failures.
- A clear README, architecture description, verification log, and walkthrough preparation.
- The correct public link submitted in the challenge portal before the deadline.

## Priorities

1. Preserve and review the current work and establish a reproducible build.
2. Prepare the API for public hosting and configure production settings.
3. Deploy the database, API, and web app and verify the public URLs.
4. Check every mandatory requirement against the live link.
5. Measure fan-out and reconnect behavior and fix failures.
6. Finish documentation, walkthrough preparation, and submission.
7. Add bonus features only after the mandatory flow is stable on the live link.

## Suggested deployment layout

| Component | Example host | Purpose |
|---|---|---|
| Web | Vercel or a Next.js compatible host | Serve the Next.js UI and public API URL. |
| API | Render web service or another always-running Node host with WebSockets | Run Fastify, the simulator, the AI worker, and the WebSocket hub. |
| Database | Neon or another managed PostgreSQL service | Store users, matches, balls, predictions, chat, and commentary jobs. |
| AI | Existing OpenAI adapter and a configured provider account | Moderate chat, generate commentary, and support grounded questions. |

These are example providers. Use existing accounts if they meet the requirements. Check current pricing, quotas, sleep policies, and account permissions before choosing a plan. A service that sleeps when idle can interrupt the always-live demo. Choose a plan that stays running during evaluation.

Official references for the example setup

- Render web services and binding requirements https://render.com/docs/web-services
- Render free service limits https://render.com/docs/free
- Vercel monorepo configuration https://vercel.com/docs/monorepos
- Vercel environment variables https://vercel.com/docs/environment-variables
- Neon connection pooling https://neon.com/docs/connect/connection-pooling

## Architecture in production

```mermaid
flowchart TD
  Browser[Fan browser] --> Web[Next.js web app]
  Browser -->|HTTPS API| API[Fastify API]
  Browser -->|WSS| Hub[WebSocket hub in API]
  API --> DB[(PostgreSQL)]
  Simulator[Demo simulator in API] --> API
  API --> Hub
  Worker[Commentary worker in API] --> DB
  Worker --> AI[AI provider]
  API --> AI
```

The browser uses the public API origin for requests and derives or receives the matching WebSocket URL. The API and worker access PostgreSQL and the AI provider using server secrets. The browser receives only public configuration.

Run one API instance for this architecture. Scaling replicas requires shared event fan-out and simulator ownership. Do not claim multi-instance support until it is implemented and verified.

## Step 0 — Review the baseline and protect work

From the repository root inspect

```bash
git status --short --branch
git log -5 --oneline
node --version
pnpm --version
```

- Review tracked and untracked Day 3 and Day 4 changes, including SQL migrations and Drizzle metadata.
- Confirm `.env` files, credentials, API keys, tokens, and local database exports are ignored by Git.
- Check which remote and branch will be used for deployment. If no remote exists, create or connect the intended repository when authorized.
- Preserve existing changes. Review the staging list before committing. Do not use a blanket reset or clean command.
- Check the current Day 4 verification log for remaining gaps, especially real provider calls, database concurrency, and deployed WebSockets.

**Output**
A clear baseline and a list of changes needed for public hosting.

## Step 1 — Prepare production configuration

Update the API configuration to read `PORT` and `HOST` from the environment. Use `0.0.0.0` on the hosting service and retain sensible local defaults. Validate port values at startup. The current fixed loopback binding prevents a public host from reaching the server.

Configure permitted web origins through an environment variable such as `WEB_ORIGINS`. Include the exact production HTTPS origin and local origins for development. Validate WebSocket handshake origins as well as HTTP CORS. Decide and document how non-browser clients without an Origin header are handled so contract checks can connect.

Use the following configuration map and confirm actual variable names in code before deployment.

| Variable | Location | Purpose |
|---|---|---|
| `PORT` | API | Hosting platform port. |
| `HOST` | API | Public bind address in production. |
| `WEB_ORIGINS` | API | Allowed browser origins after configuration is implemented. |
| `DATABASE_URL` | API and migration environment | Managed PostgreSQL connection string with required TLS settings. |
| `JWT_SECRET` | API | Long random signing secret, at least 32 characters. |
| `AI_PROVIDER` | API | Current adapter uses `openai`. |
| `OPENAI_API_KEY` | API | Provider credential with appropriate quota. |
| `AI_MODEL` | API | Model supported by the configured provider account. |
| `AI_TIMEOUT_MS` | API | Provider request timeout. |
| `AI_MAX_ATTEMPTS` | API | Commentary retry limit. |
| `NEXT_PUBLIC_API_URL` | Web build | Public HTTPS API origin, without a trailing slash. |

Check how the client constructs its WebSocket URL. An HTTPS API must use `wss://`. Ensure any separately configured WebSocket origin is consistent with the deployed API.

Never put the database URL, JWT secret, or AI key in a `NEXT_PUBLIC_` variable. Do not commit real environment values. Leave admin provisioning disabled unless intentionally creating an admin account.

Add a production readiness check for required configuration. Decide how to expose AI readiness separately from liveness. Keep `/api/health` returning exactly `{ "status": "ok" }` when healthy as required by the challenge.

**Output**
The same code runs locally and on a public host with environment configuration.

## Step 2 — Review startup, migrations, and operational limits

- Confirm the API connects to PostgreSQL before starting the simulator and commentary worker.
- Confirm shutdown stops the simulator and worker and closes database connections.
- Verify the `demo` match seed is idempotent and does not erase existing data.
- Ensure a restart restores the next ball sequence and existing prediction results.
- Apply migrations as an explicit release step. Avoid generating new migrations against production at startup.
- Confirm AI request timeouts and retries keep the live ball path responsive.
- Review public request limits, signup abuse protection, message size limits, log redaction, and WebSocket buffer limits. Resolve material gaps before exposing the service.
- Check history queries and simulator restoration as ball volume grows. Avoid loading unlimited history for every new fan or every request. If performance is poor, optimize indexed queries or add a small current-state projection and verify correctness.

The simulator currently emits a ball roughly every 2.5 seconds. That is about 34,560 balls per day of continuous operation. Estimate AI commentary cost, provider request limits, database growth, and worker throughput. Configure alerts or inspect logs for backlog and failures. The mandatory AI features need a working provider on the live deployment.

**Output**
Startup and recovery behavior is documented, with a realistic operating budget for the evaluation period.

## Step 3 — Run the local release checks

Use the repository's actual scripts. From the root, the current checks include

```bash
pnpm install --frozen-lockfile
pnpm --filter @krikbuzz/api typecheck
pnpm --filter @krikbuzz/api build
pnpm --filter web lint
pnpm --filter web exec tsc --noEmit
pnpm --filter web exec next build --webpack
```

With a configured local API environment, run the existing API test suite as documented in the README

```bash
(cd apps/api && node --env-file=.env --import tsx --test test/*.test.ts)
git diff --check
```

- Verify the normal production build command used by the chosen host as well.
- Run migration and seed checks against a development or staging database.
- Confirm no secret files are staged and the migration files are included.
- Record actual results and failures. Fix failures before deploying.

**Output**
A reproducible build and an honest release checklist.

## Step 4 — Provision PostgreSQL

1. Create the managed PostgreSQL project and a database for the live demo.
2. Obtain the connection string from the provider dashboard. Configure TLS as instructed by the provider.
3. Store the connection string in the API and migration environment. Use a direct connection for migrations if the provider or migration tooling requires it.
4. Apply the checked-in migrations and seed the demo match.
5. Confirm the database contains the expected schema and exactly one `demo` match.
6. Provision an admin only through the existing guarded process if needed for the manual simulate route. Remove temporary admin credentials after provisioning.

Typical commands from the root with the intended environment loaded

```bash
pnpm --filter @krikbuzz/api db:migrate
pnpm --filter @krikbuzz/api db:seed
```

Verify the target database before running these commands. Keep local development credentials separate from the public deployment.

**Output**
The live API can connect to the migrated database and find `demo`.

## Step 5 — Deploy the API

1. Connect the repository to a host that supports a continuously running Node service and WebSockets.
2. Set Node.js 22 and pnpm 10.33.0 or the compatible versions in the repository configuration.
3. Install from the workspace root using the lockfile.
4. Build `@krikbuzz/api` and start its production script. Check the output paths in `apps/api/tsconfig.json`.
5. Set the API environment variables and configure `/api/health` as the service health path.
6. Confirm the service listens on the host's assigned port and public interface.
7. Inspect logs for database connection, simulator startup, worker startup, and unexpected errors.
8. Verify the public HTTPS health endpoint, match listing, and recent ball history.

Example build and start commands to configure in the hosting dashboard

```bash
pnpm install --frozen-lockfile && pnpm --filter @krikbuzz/api build
```

```bash
pnpm --filter @krikbuzz/api start
```

Use the platform's supported command fields and ensure pnpm is available in its build environment. Confirm the deployment remains active while no browser is open. Keep one API replica for the current in-process hub.

**Output**
A public API URL such as `https://<api-host>` and a working `wss://<api-host>/ws` endpoint.

## Step 6 — Deploy the web app

1. Import the repository into the web hosting dashboard.
2. Select `apps/web` as the project root while allowing access to the workspace lockfile and required files outside that directory.
3. Set `NEXT_PUBLIC_API_URL` to the deployed API HTTPS origin before building.
4. Use the Next.js build command supported by the host. If the default builder fails, inspect the logs and verify the documented Webpack build where supported.
5. Deploy the web app and copy its stable public URL.
6. Add that exact origin to the API allowlist and redeploy the API if configuration changed.
7. Rebuild the web app after changing public build-time variables.
8. Open the public page in a private browser window and confirm network requests use HTTPS and WSS without localhost references.

**Output**
A public web URL that loads the live match and connects to the public API.

## Step 7 — Verify the live API contract

Use the actual public URL in place of the placeholder. Avoid placing passwords or tokens in screenshots or committed scripts.

```bash
API_URL='https://<api-host>'
curl -i "$API_URL/api/health"
curl -i "$API_URL/api/matches"
curl -i "$API_URL/api/matches/demo/balls?since=0&limit=5"
curl -i "$API_URL/api/matches/demo/score"
curl -i "$API_URL/api/matches/demo/leaderboard"
```

Check the following using the documented request shapes and browser controls

- Signup and login return a token and safe user fields. Duplicate signup and invalid credentials return clear errors.
- Anonymous and fan requests cannot use the admin simulation route. A deliberately provisioned admin can use it.
- `demo` keeps producing balls at least once every three seconds under normal operation. Sample timestamps and record actual intervals.
- Ball history returns every event after the cursor in ascending order, including paginated results.
- Runs, wickets, legal balls, overs, and run rate match a hand calculation including extras.
- Prediction submissions target the next eligible over, lock at the first delivery, reject duplicates, and score 10, 3, or 0 according to the bucket rules.
- Leaderboard totals match persisted scored predictions and survive refresh.
- Chat requires authentication, stores allowed messages, rejects abusive messages with 422, and returns 429 after five accepted messages in ten seconds.
- Ask returns stored facts for score and top scorer, handles ties and missing data, and refuses unsupported questions.
- New balls receive AI commentary asynchronously. Slow or unavailable AI does not stop ball delivery.

Record statuses and observations in a live verification document. Use dedicated test accounts and avoid polluting the demo with unnecessary messages.

## Step 8 — Verify realtime and reconnect

1. Open the live match in two independent browser sessions.
2. Observe new balls and matching scoreboard updates in both sessions.
3. Record the last applied ball sequence in one session.
4. Disconnect that session while the API continues producing balls.
5. Reconnect using the recorded sequence and confirm all missed balls arrive in order before live updates.
6. Verify no duplicate score increments and that chat and leaderboard recover after reconnect.
7. Restart the API through the hosting dashboard during a controlled check. Confirm the database survives, the simulator resumes, and clients reconnect.
8. Check WebSocket close behavior, public TLS, origin settings, and slow-client handling.

The WebSocket contract is `/ws?matchId=demo&since=<seq>`. Every ball message has `type: "ball"` and an increasing integer `seq`. Chat, commentary, and prediction messages have their own event types and must not advance the ball cursor.

**Output**
A documented public reconnect demonstration with observed sequences.

## Step 9 — Measure the 50-client fan-out

The evaluator will connect 50 clients and expects each new ball within one second. Create or use a small repeatable load-check script that connects 50 WebSocket clients to the public API.

- Wait until all clients are connected and replay has finished.
- Record each new ball sequence, the time each client receives it, and the number of clients receiving it.
- Compare delivery times to a server timestamp recorded immediately after commit or publish. Use synchronized clocks for end-to-end latency. Without synchronized clocks, report client arrival spread separately and state the limitation.
- Record maximum and percentile latency, missing or duplicate sequences, errors, and disconnects over several balls.
- Disconnect a subset, retain each last sequence, and reconnect to check ordered catch-up.
- Run the check within the hosting plan's limits and keep it scoped to the project service.

If the target is missed, inspect event-loop delay, database query time, replay volume, socket backpressure, host CPU and region placement. Fix the measured bottleneck and rerun. Keep the raw summary and the exact command used in the documentation.

**Output**
Evidence showing whether all 50 clients received each ball within one second. A local result and a public result should be labelled separately.

## Step 10 — Final UI and accessibility review

- Check desktop and narrow mobile layouts, including the live score, feed, predictions, leaderboard, chat, and Ask panel.
- Confirm sign up, login, sign out, and expired-session recovery work on the public URL.
- Check loading, empty, error, reconnecting, and provider-unavailable states.
- Confirm keyboard focus, input labels, status announcements, reduced motion, and dark mode contrast.
- Ensure long chat messages and answers wrap without horizontal overflow.
- Check the browser console for hydration errors and failed requests.
- Remove placeholder text, broken links, and unused controls that could confuse a reviewer.

**Output**
A polished, usable match centre across the main screen sizes.

## Step 11 — Documentation and walkthrough

Update the README with the public web URL, API URL, setup commands, environment variable names, migration steps, API examples, and known limitations. Keep secrets out of all documentation.

Record the deployment architecture, database model, event flow, replay strategy, prediction lock transaction, moderation flow, and AI grounding approach in `docs/architecture.md` or a focused submission note.

Prepare answers to the walkthrough questions

| Question | Key points |
|---|---|
| How does a reconnecting fan get missed balls? | The client sends its last applied sequence. The server replays persisted events in order while buffering new events, then resumes live delivery. The client deduplicates. |
| How do you prevent invented stats? | The server selects a supported intent, queries stored ball data, and formats numerical facts from the query result. Unsupported questions are refused. Commentary uses only the stored ball facts. |
| What breaks first at 100,000 fans? | A single process reaches connection, memory, CPU, and outbound bandwidth limits. Shared fan-out, simulator coordination, load balancing, backpressure, monitoring, and capacity tests are needed. |
| How are predictions locked? | Prediction submission and ball insertion use the same match-row lock. The database unique constraint prevents duplicate picks. |
| What happens if AI is slow? | Ball persistence and broadcast continue. A background worker retries commentary. Chat requires moderation before publication. |

Practice navigating the relevant source files and explaining each decision in your own words. Be ready to show the database migration, event hub, replay route, prediction transaction, chat moderation, and Ask query logic.

## Step 12 — Submission and final check

1. Review `git status`, the final diff, and the intended commit contents.
2. Commit the source, migrations, lockfile, and useful documentation. Exclude secrets, local database data, and generated build files.
3. Push to the intended repository and confirm the deployed commit matches the reviewed commit.
4. Open the stable public web link from a private browser window. Confirm the demo is live and usable without privileged account access.
5. Recheck health, a fresh ball, reconnect, login, prediction, chat, and Ask on the public deployment.
6. Submit the public web URL in the challenge portal and include the repository URL if requested.
7. Confirm the portal shows the submission as received. Save the submitted URL and any confirmation details.

Publishing, creating paid resources, pushing to a remote, and submitting the challenge are external actions. Execute them only with the user's authorization and available account access. Keep the working local project intact if an account step requires the user.

## Optional bonus work

After all mandatory live checks pass, consider an AI innings summary with three grounded highlights, a PWA scorecard, voice Ask, or Redis fan-out. Choose one achievable feature based on the time remaining. Push notifications for wickets require permissions and delivery infrastructure. Verify any bonus on the live link before claiming it.

## Final verification checklist

Mark items only after the corresponding check is performed.

### Hosting and data

- [ ] Web and API URLs are public and use HTTPS.
- [ ] WSS connects from the deployed web origin.
- [ ] The API stays running and `demo` produces new balls while no browser is open.
- [ ] Migrations and seed completed against the intended database.
- [ ] Secrets are absent from Git, browser bundles, and logs.
- [ ] API restart preserves history and resumes the simulator.

### Mandatory features

- [ ] M1 auth and server-side roles verified.
- [ ] M2 stored sequences, correct scores, and legal-ball overs verified.
- [ ] M3 ordered replay and 50-client delivery latency measured.
- [ ] M4 prediction lock, duplicate rejection, scoring, and leaderboard verified.
- [ ] M5 realtime chat, persistence, rate limit, and moderation verified.
- [ ] M6 commentary and grounded Ask responses verified with the live provider.
- [ ] M7 mobile, keyboard, loading, empty, and error states checked.

### Submission

- [ ] Build and automated checks passed for the submitted commit.
- [ ] README includes public links and setup instructions.
- [ ] Verification log records real results and known limitations.
- [ ] Walkthrough topics have been rehearsed.
- [ ] The challenge portal confirms the correct live link was submitted.

## Known risks

| Risk | Response |
|---|---|
| Host sleeps or restarts | Use an always-running service and verify recovery. |
| API binds only to localhost | Configure host and port for the platform. |
| Browser blocks cross-origin requests | Configure exact HTTP and WebSocket origins and verify in the browser. |
| AI quota exhausted | Check provider limits and budget, monitor backlog, and retain clear failure states. |
| Database grows over time | Monitor storage and query performance. Preserve replay data required by the contract. |
| Multiple API replicas diverge | Run one instance until shared simulator ownership and event fan-out exist. |
| Public tests expose secrets | Use environment configuration and redact tokens from logs and screenshots. |
| Deadline approaches | Submit the stable mandatory experience first and leave time to verify receipt. |

## Handoff to another chat

Start by reading this file and `docs/day4-verification.md`, inspecting the current working tree, and checking which hosting accounts and credentials are already configured without printing their values. Implement the production configuration changes first. Continue through the deployment and live verification steps as access permits. Record actual results and blockers in a Day 5 verification document. Preserve existing changes and never mark unperformed checks as passed.
