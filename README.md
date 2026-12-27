# Krikbuzz Live

A mobile-first cricket match centre with live scores, replayable deliveries, predictions, fan chat and AI-assisted features.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the system diagram, data model and trade-offs.

## Setup

Requirements are Node.js 22, pnpm 10.33.0 and PostgreSQL. Run commands from the repository root unless noted otherwise.

```bash
pnpm install --frozen-lockfile
cp -n .env.example apps/api/.env
```

Create a PostgreSQL database and application role if needed. On macOS with PostgreSQL 18 installed through Homebrew, one option is

```bash
brew services start postgresql@18
pg_isready -h 127.0.0.1 -p 5432
createuser --pwprompt krikbuzz_app
createdb --owner=krikbuzz_app krikbuzz_dev
```

Edit `apps/api/.env` using the configuration below. Generate a signing secret with `openssl rand -base64 48`. Percent-encode special characters in the database password.

### Environment

The checked-in `.env.example` is the template. Keep real secrets in the API environment and out of Git.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `JWT_SECRET` | Random signing secret, at least 32 characters |
| `HOST`, `PORT` | API bind address and port, locally `127.0.0.1` and `4000` |
| `WEB_ORIGINS` | Comma-separated exact browser origins |
| `AI_PROVIDER` | `openai` or `groq` |
| `OPENAI_API_KEY` / `GROQ_API_KEY` | Server-side key for the selected provider |
| `AI_MODEL` | Model supported by the selected provider |
| `AI_TIMEOUT_MS`, `AI_MAX_ATTEMPTS` | Provider timeout and retry limit |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Optional Web Push credentials |

For Groq, set `AI_PROVIDER=groq` and `AI_MODEL=openai/gpt-oss-20b` if available to your account. Optional Groq budget settings are documented in `.env.example`. Provider requests may incur charges. Without a provider key, local scoring continues with fallback commentary, chat moderation returns 503, and supported Ask questions can use stored statistics. Production API startup requires a provider key.

Create `apps/web/.env.local` with

```env
NEXT_PUBLIC_API_URL=http://127.0.0.1:4000
```

This is the public API origin. Restart the web server after changing it. Never put secrets in `NEXT_PUBLIC_` variables.

### Database and startup

```bash
pnpm --filter @krikbuzz/api db:migrate
pnpm --filter @krikbuzz/api db:seed
```

The seed creates the `demo` match without duplicating an existing row. Start the API and web app in separate terminals

```bash
pnpm --filter @krikbuzz/api dev
```

```bash
pnpm --filter web dev
```

Open http://localhost:3000, or the URL printed by Next.js. If using a different origin, add it to `WEB_ORIGINS` and restart the API. The simulator runs while the API is running.

## Test logins

| Role | Email | Password |
| --- | --- | --- |
| Fan demo | `judge-fan@example.com` | `KrikbuzzDemoFan2026!` |

This public demo credential must be provisioned in the target database first. Alternatively, use Sign up in the web app. To provision the demo fan through the API, set `API_URL` to the target origin and run

```bash
API_URL=http://127.0.0.1:4000
curl -sS -o /dev/null -w 'Signup HTTP %{http_code}\n' \
  -X POST "$API_URL/api/auth/signup" \
  -H 'Content-Type: application/json' \
  -d '{"name":"Judge Fan","email":"judge-fan@example.com","password":"KrikbuzzDemoFan2026!"}'
```

A 201 means created, and 409 means the email already exists. Verify login before sharing. This account has fan permissions only. Do not reuse the password elsewhere.

For an optional private admin, temporarily set `ADMIN_PROVISIONING_ENABLED=true`, `ADMIN_NAME`, `ADMIN_EMAIL` and `ADMIN_PASSWORD` in the API environment, then run

```bash
pnpm --filter @krikbuzz/api db:seed-admin
```

Disable provisioning and remove the temporary admin values afterward. The seed will not promote an existing fan.

## Feature status

| Feature | Status |
| --- | --- |
| M1 Authentication and roles | Implemented |
| M2 Live feed and scoring | Implemented |
| M3 WebSocket delivery and replay | Implemented, Redis pub/sub available for multiple replicas |
| M4 Predictions and leaderboard | Implemented |
| M5 Fan chat and moderation | Implemented, moderation requires a provider |
| M6 AI commentary and Ask | Implemented, with stored-fact answers and fallback commentary |
| M7 Responsive interface | Implemented |
| Wicket push, offline scorecards, voice Ask | Implemented, browser support and configuration required |
| G1 Redis pub/sub | Implemented, requires shared `REDIS_URL` |
| G2 AI innings summary | Implemented, three grounded highlights with factual fallback |

### Optional browser features

Generate push keys with `pnpm --filter @krikbuzz/api exec web-push generate-vapid-keys`. Set both VAPID keys and `VAPID_SUBJECT=mailto:your-contact@example.com` in the API environment. Use HTTPS or localhost, sign in, and enable wicket alerts in a supported browser. Offline scorecards require an initial online visit. Voice Ask requires microphone permission and browser speech recognition support.

## Verification and deployment

```bash
pnpm --filter @krikbuzz/api typecheck
pnpm --filter @krikbuzz/api build
pnpm --filter web lint
pnpm --filter web exec tsc --noEmit
pnpm --filter web build
```

Check `/api/health`, `/api/matches` and `/api/matches/demo/score` on the API. In the browser, verify login, live updates, prediction scoring, chat moderation and Ask. Disconnect and reconnect to check replay.

### Required API contract

| Method | Endpoint | Request or response |
| --- | --- | --- |
| GET | `/api/health` | `{"status":"ok"}` |
| POST | `/api/auth/signup` | `{email,password,name}` → `{token,user}` |
| POST | `/api/auth/login` | `{email,password}` → `{token,user}` |
| GET | `/api/matches` | Match list |
| GET | `/api/matches/:id/balls?since=<seq>` | `{balls:[...]}`, ordered after the cursor |
| WebSocket | `/ws?matchId=<id>&since=<seq>` | `{"type":"ball","seq":...,"ball":...}` |
| POST | `/api/matches/:id/predictions` | `{innings,over,bucket}`, with `0-5`, `6-10` or `11+` |
| GET | `/api/matches/:id/leaderboard` | Ranked prediction results |
| POST | `/api/matches/:id/chat` | `{text}`, authenticated and moderated |
| POST | `/api/matches/:id/ask` | `{question}` → `{answer}` |
| POST | `/api/matches/:id/simulate` | Admin only |

Authenticated requests use `Authorization: Bearer <token>`. The stack uses Next.js, Fastify, `@fastify/websocket` with `ws`, PostgreSQL and Drizzle. AI providers are OpenAI and Groq.

For deployment, use a persistent Node.js 22 API service and managed PostgreSQL. Set `NODE_ENV=production`, `HOST=0.0.0.0`, the host-assigned `PORT`, the database and JWT secrets, a provider key, and exact HTTPS `WEB_ORIGINS`. Run migrations and the demo seed against the intended database before starting the API. Build with `pnpm --filter @krikbuzz/api build` and start with `pnpm --filter @krikbuzz/api start`. Deploy `apps/web` on Vercel with `NEXT_PUBLIC_API_URL` set to the public HTTPS API origin before building. For multiple API instances, configure the same `REDIS_URL` and `DATABASE_URL` on every replica. Run migrations before deploying the new version. Review provider costs and quotas before leaving the simulator running.

## AI usage log

| Use | Behavior |
| --- | --- |
| Commentary | A background worker selects a factual line derived from the delivery. A stored fallback remains available. |
| Moderation | The provider returns a structured decision. Unavailable moderation blocks submission. |
| Ask | Supported questions are answered from stored match statistics. |
| Development | Codex assisted with implementation review, regression tests and documentation. |

### Redis and innings summaries

Redis is optional for one API instance. For two or more, set `REDIS_URL` on every instance to the same private Redis or Valkey service. Use `rediss://` when the service requires TLS. Keep the URL and credentials server-side. All replicas also need the same PostgreSQL database, JWT secret and AI configuration.

The simulator uses a renewable PostgreSQL lease so only one replica drives the demo. Redis distributes committed events to the other replicas. Clients recover missed balls from PostgreSQL on reconnect. A Redis interruption closes affected local sockets so clients reconnect and replay.

After an innings reaches 120 legal balls or 10 wickets, the API queues three factual highlights. A background worker asks the configured model to select grounded wording, then broadcasts the result. The page displays the recorded facts while AI is unavailable or quota-limited. Summaries are generated for innings completed after deployment.

To check two running replicas locally, set `API_URL_A` and `API_URL_B` to their HTTP origins and run `node scripts/check-redis-fanout.mjs`. The check connects 50 clients across both replicas and verifies replay.
