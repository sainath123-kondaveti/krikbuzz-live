# Krikbuzz Live

Krikbuzz Live is a mobile-first cricket match centre. Day 1 establishes the local workspace, PostgreSQL schema, Fastify API, password-based authentication, and the first web screen. The web app currently loads the seeded demo match from the API. Ball-by-ball scoring, WebSockets, predictions, chat, and AI features are later phases.

## Day 1 status

- Web and API workspace apps are scaffolded.
- PostgreSQL users and matches tables are defined and managed with Drizzle migrations.
- The API provides health, signup, login, authenticated current-user, and match-list endpoints.
- The `demo` match seed is safe to run more than once.
- The web screen displays matches from the API and has loading, empty, error, and retry states.
- The sign-up and log-in links are entry points; their web form pages are not implemented yet.
- The API build and the web app's bundled Webpack production build pass. The default Turbopack production build still needs a run in a normal local terminal because this restricted workspace blocked Turbopack's worker process.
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

Run each app in its own terminal from the repository root.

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
| `POST` | `/api/auth/signup` | Creates a fan account and returns a bearer token and public user. |
| `POST` | `/api/auth/login` | Verifies credentials and returns a bearer token and public user. |
| `GET` | `/api/auth/me` | Returns the authenticated user; requires a bearer token. |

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
