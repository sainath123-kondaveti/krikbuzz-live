# Krikbuzz Live — Day 1 Foundation Plan

## Purpose of this document

This is the implementation plan for the first day of the Krikbuzz Live challenge. It is intended to be reusable in another chat or by another developer. It describes the scope, technical decisions, sequence of work, and completion criteria for Day 1.

**Day 1 is foundation work.** It should leave the project runnable, documented, and ready for the live-feed work on Day 2. This plan does not implement the simulator, WebSocket fan-out, predictions, chat, or AI yet.

## Project goal

Build a mobile-first live cricket match centre with an always-live demo match, correct ball-by-ball scoring, replay after reconnect, predictions, leaderboard, fan chat, and grounded AI commentary and Q&A.

The challenge's required API contract is authoritative. The implementation must preserve these response shapes:

- `GET /api/health` → `{ "status": "ok" }`
- `POST /api/auth/signup` with `{ email, password, name }` → `{ token, user }`
- `POST /api/auth/login` with `{ email, password }` → `{ token, user }`
- `GET /api/matches` → match list including the match with ID `demo`

## Day 1 outcomes

At the end of Day 1, we should have:

1. A clean repository structure for the web app, API, shared contracts, and database schema.
2. A reproducible local setup with documented environment variables and commands.
3. A Fastify API that starts and answers the required health endpoint.
4. PostgreSQL schema and migrations for users and matches.
5. Signup and login with hashed passwords and bearer tokens.
6. Server-owned fan/admin roles, with no way for a signup request to set its own role.
7. An idempotent way to ensure the `demo` match exists.
8. A polished, responsive web entry screen that presents the demo match and supports auth entry points.
9. A short architecture note explaining the decisions so the next implementation phase can proceed without rework.

## Proposed technology choices

### Web application

- Next.js with React and TypeScript.
- Mobile-first layout and reusable UI primitives.
- The web app talks to the API using an explicit API base URL from environment configuration.

### API and future WebSocket hub

- Node.js, TypeScript, and Fastify.
- The API process will also own the WebSocket endpoint in the later live-feed phase. This keeps ball persistence and fan-out close together.
- Validate all request bodies and query parameters at the server boundary.

### Database

- PostgreSQL for durable users, matches, balls, predictions, leaderboard inputs, and chat.
- Drizzle ORM for typed schema and migrations while keeping database constraints visible and understandable.
- The API owns schema and migration files. The web app must not access the database directly.

### Authentication

- Passwords stored only as strong password hashes, never as plain text.
- Signed bearer tokens with the signing secret held in server environment variables.
- Token expiry and validation rules documented and consistent between API routes.
- Roles are assigned by trusted server-side logic, not accepted from public signup input.

### Repository management

- A single repository with separate web and API apps.
- Avoid adding Redis on Day 1. Redis is only needed when we implement multi-instance fan-out or distributed rate limiting.
- Avoid adding a queue system until asynchronous AI work is implemented. Day 1 should define where background work can live without introducing unused infrastructure.

## Proposed repository layout

```text
krikbuzz-live/
├── apps/
│   ├── api/
│   │   ├── src/
│   │   │   ├── routes/
│   │   │   ├── auth/
│   │   │   ├── db/
│   │   │   └── server.ts
│   │   └── package.json
│   └── web/
│       ├── app/
│       ├── components/
│       ├── lib/
│       └── package.json
├── packages/
│   └── shared/
│       ├── src/
│       └── package.json
├── docs/
│   └── architecture.md
├── .env.example
├── package.json
├── README.md
└── DAY_1_PLAN.md
```

This is a target shape, not a requirement to create empty folders for hypothetical features. Only directories needed by the actual Day 1 implementation should be created.

## Data model for Day 1

### User

Minimum fields:

- `id`: stable generated identifier.
- `name`: display name, validated and trimmed.
- `email`: normalized (trimmed and lowercase), unique.
- `passwordHash`: strong password hash; never returned by an API.
- `role`: `fan` or `admin` (database enum or constrained text).
- `createdAt`: timestamp.

Database constraints should enforce unique normalized email and valid role values. API-level checks should return useful errors, while the database constraint remains the final guard against duplicate signup races.

### Match

Minimum fields:

- `id`: string identifier; the demo record uses exactly `demo`.
- `homeTeam` and `awayTeam` (or equivalent team names).
- `status`: a small documented set, such as `live` or `scheduled`.
- `createdAt` and `updatedAt` timestamps.

We should not store a second score total on Day 1. The live score should later be derived from persisted balls or a carefully maintained server projection. Storing duplicate score state too early can create inconsistency.

### Migration and seed behavior

- Schema changes are represented by migrations that can be applied repeatedly in a clean environment.
- A seed or startup-safe operation ensures one `demo` match exists.
- Re-running the seed must update or leave the existing demo record safely rather than creating duplicate matches.
- Production startup must not silently apply destructive schema changes.

## Day 1 work sequence

### Step 0 — Confirm scope and constraints

Before editing, record:

- Whether this folder is the intended repository root.
- Which Node.js version is available and the version we will target.
- Which package manager we will use; use one lockfile consistently.
- Where PostgreSQL will run locally and where it may be hosted.
- Which deployment services and secrets are available for the final live link.

The project directory was empty during initial inspection. If it is still empty, initialize the repository here. If it has changed, inspect it and preserve existing work before scaffolding.

**Output:** short setup decisions recorded in the README or architecture note.

### Step 1 — Scaffold the workspace

- Create the root workspace scripts and package manager configuration.
- Create the Next.js web app and Fastify API app.
- Add shared TypeScript configuration with strict type checking.
- Add consistent formatting and lint commands.
- Add `.gitignore` entries for build artifacts, local environment files, and dependencies.
- Add `.env.example` with variable names and safe placeholder values only.

Keep the root commands memorable, for example: install dependencies, run web, run API, lint, type-check, and build. Exact command names can follow the chosen package manager.

**Output:** both applications start locally using documented commands.

### Step 2 — Establish API boundaries and error behavior

- Create the Fastify application and server entry point.
- Configure request logging without logging passwords, tokens, or secret values.
- Add a consistent JSON error shape for validation and unexpected failures.
- Implement `GET /api/health` with the exact required success payload.
- Configure CORS for the local web origin and planned deployed web origin. Avoid a permissive production wildcard if credentialed requests are used.
- Keep route registration explicit so later match, prediction, chat, and ask routes can be added in clear modules.

**Output:** API starts, health responds exactly as specified, and failures are readable without leaking sensitive data.

### Step 3 — Configure PostgreSQL and schema migrations

- Add the database connection using environment configuration.
- Define the User and Match schema.
- Add unique and check constraints for email and role.
- Generate and apply the initial migration locally.
- Add a database health check or startup connection check with a clear error if the DB is unavailable.
- Create an idempotent seed path for the demo match.

No credentials should be hard-coded into source files. `.env.example` should show variable names such as database URL and token signing secret, but not real values.

**Output:** a new local database can be created, migrated, and seeded from documented steps.

### Step 4 — Implement signup

Request: `POST /api/auth/signup` with `email`, `password`, and `name`.

Implementation behavior:

1. Parse and validate the request body.
2. Normalize the email and trim the name.
3. Enforce a documented minimum password length and reasonable maximum input sizes.
4. Check for an existing account and handle the database unique-conflict case safely.
5. Hash the password using a maintained password-hashing library.
6. Create a fan account by default. Public signup cannot request an admin role.
7. Sign a bearer token and return only the public user fields.

Suggested response user fields: `id`, `name`, `email`, and `role`. Do not return password hashes or internal authentication data.

Define status codes consistently, such as `201` for success, `400` for invalid input, and `409` for an existing email.

### Step 5 — Implement login and token verification

Request: `POST /api/auth/login` with `email` and `password`.

Implementation behavior:

1. Normalize the email.
2. Look up the account.
3. Verify the supplied password against the stored hash.
4. Return the same token/user response structure as signup.
5. Return a generic invalid-credentials message so the endpoint does not reveal whether an email exists.
6. Add a reusable server-side bearer-token verification function for future protected endpoints.

For Day 1, the authorization helper should expose the verified user ID and database-backed role. Future admin-only endpoints must use this helper, not trust role values in request JSON or client state.

### Step 6 — Add controlled admin provisioning

We need an admin for the required admin-only simulator route later, but public signup must never create one.

Choose one controlled method and document it:

- A one-time seed command guarded by an explicit environment variable, or
- A deployment-time admin provisioning procedure using a trusted server-side secret.

Do not add an open endpoint to promote users. Do not commit the admin password or token.

**Output:** documented way to create an initial admin account without exposing privilege escalation.

### Step 7 — Implement match listing and demo seed

- Add `GET /api/matches`.
- Ensure the demo record is present with ID `demo`.
- Return a stable, documented match response including ID, team names, and status.
- Use a deterministic seed value for demo team labels. Avoid adding fictitious live score values before ball events exist.

**Output:** a newly initialized environment returns `demo`; restarting does not create another demo match.

### Step 8 — Build the first web experience

Create a responsive entry screen that communicates a real live cricket product:

- Brand header and a clear live-match-centre title.
- Demo match card with teams and a status indicator.
- Sign up and log in entry points.
- A small explanation that ball-by-ball updates will appear once the match feed is running.
- Skeleton/loading state while matches are fetched.
- Empty state if no matches are returned.
- Error state with a retry action if the API is unavailable.

Visual direction:

- Use a strong, readable type scale and limited color palette.
- Make match identity and live status easy to scan on a phone.
- Use spacing and alignment consistently; avoid decorative elements that compete with match information.
- Add keyboard-visible focus styles, semantic headings, labelled form controls, and appropriate status announcements.
- Respect reduced-motion preferences for any animations.

Do not show fake scores or pretend a feature is live when it is not. The entry screen can be visually complete while clearly presenting the current demo setup.

### Step 9 — Document local development and architecture

README content should include:

- Project purpose and current Day 1 status.
- Prerequisites, including the selected Node and package manager versions.
- Environment variable setup.
- How to start PostgreSQL, run migrations, seed `demo`, and launch the web/API apps.
- How to call the health, signup, login, and match endpoints.
- A note that secrets must stay out of source control.

Architecture note should explain:

- Why the API owns all data access.
- How the user role is assigned and verified.
- Why balls will be persisted before being broadcast in the next phase.
- Where the WebSocket endpoint will be added.

### Step 10 — Day 1 verification

Before calling Day 1 complete, verify manually and/or with focused checks that:

- Both apps start with the documented commands.
- Health returns the exact required JSON.
- Signup creates a fan and returns a token.
- Duplicate signup is rejected cleanly.
- Login with correct credentials works; incorrect credentials do not.
- No API response contains the password hash.
- A request cannot set `role: admin` through public signup.
- The protected-route auth helper rejects missing and invalid bearer tokens.
- Admin role is sourced from the trusted account record.
- `GET /api/matches` includes exactly one `demo` match after repeated seed runs.
- The web screen handles loading, API failure, and normal match-list states.
- The layout and controls remain usable at a narrow mobile viewport and with keyboard navigation.
- Formatting, lint, type checks, and production builds complete successfully.

These checks are part of the plan; do not claim they passed until they have actually been run.

## Security and quality rules for Day 1

- Never accept an admin role from public input.
- Never store plain-text passwords.
- Never log passwords, bearer tokens, or full secret-bearing environment values.
- Validate all untrusted input on the server.
- Normalize email consistently before uniqueness checks.
- Keep secrets in local/deployment environment configuration.
- Use database constraints as well as application validation.
- Keep errors useful to the developer while not revealing sensitive account details.
- Keep the API as the only layer with database credentials.
- Make seeding repeatable and non-destructive.

## Day 1 exclusions

These features belong to later phases and should not be partially faked on Day 1:

- Ball simulator and scoring logic.
- WebSocket connection and replay.
- Predictions and prediction scoring.
- Chat, rate limiting, and moderation.
- AI commentary, Ask the Match, and innings summaries.
- Redis Pub/Sub and multi-instance scaling.
- Push notifications, PWA, and voice input.

The only exception is creating interfaces or folder boundaries needed to add these features cleanly. Avoid unused scaffolding.

## Key risks and how we reduce them

| Risk | Day 1 mitigation |
|---|---|
| Overbuilding the foundation | Implement only health, auth, match listing, schema, and the first UI entry point. |
| Role escalation | Assign `fan` on public signup and verify roles from the stored account. |
| Password or token leakage | Hash passwords, redact logs, and keep secrets out of Git. |
| Duplicate demo matches | Use an idempotent seed keyed by the `demo` ID. |
| Frontend/API contract drift | Put shared request and response types in a small shared package where useful. |
| Unclear local setup | Document environment variables, migrations, seed, and startup commands in the README. |
| Deployment service mismatch | Confirm WebSocket support before selecting the API host; the same API process will later host `/ws`. |

## Handoff to Day 2

Day 2 starts from this foundation and adds the core live-match path:

1. Define the persisted Ball model and legal-ball scoring rules.
2. Add monotonic per-match sequence assignment with a database uniqueness constraint.
3. Implement the looping `demo` simulator, emitting at least one ball every three seconds.
4. Add `GET /api/matches/:id/balls?since=<seq>` in ascending sequence order.
5. Add `/ws?matchId=<id>&since=<seq>` with replay-before-live behavior and a live-event buffer during replay.
6. Render the scoreboard from server events and retain the last processed sequence in the client.

The Day 1 database, API boundaries, demo match, and auth helper should make those steps direct rather than requiring a structural rewrite.

## Definition of done

Day 1 is done when the repository is understandable to a new developer, the documented commands work, the health/auth/match contract works, the database can be initialized reliably, the demo match is available, and the responsive web entry screen has polished loading and failure behavior. All checks should be reported with their actual results before moving on.
