# Krikbuzz Setup Commands

This is a running reference for the terminal commands used while setting up Krikbuzz. It records what each command does and why we use it. Commands are grouped by purpose, and commands suggested for a check are marked as checks.

## Project and package manager

### `pnpm --version`

Prints the installed pnpm version. We use this to confirm which package manager version is available and, later, to compare it with the version recorded in the project's `package.json`.

### `pnpm init`

Creates a `package.json` in the current directory. `package.json` is the project manifest: it stores project metadata, scripts, package manager information, and (as dependencies are added) the packages this project needs. We ran this at the Krikbuzz project root to begin its workspace setup.

### `cd apps/api`

Changes the terminal's current directory to the API package folder. This makes the next package initialization command create the API's `package.json` in the right location. `cd` affects only the current terminal session.

### `pnpm init` (inside `apps/api`)

Creates an API-specific `package.json` inside the workspace. The generated values are generic placeholders; we replace them with the API's private package name, TypeScript scripts, and runtime settings before installing API dependencies.

### `git init`

Initializes a Git repository in the current directory. Git can then track changes to source files, configuration, and documentation so we can review and save work over time. It does not upload the project to GitHub or another remote by itself.

### `mkdir -p apps/api/src/routes apps/api/src/auth apps/api/src/db apps/web/app apps/web/components apps/web/lib packages/shared/src docs`

Creates the initial folders for the API, web app, shared package, and project documentation. The `-p` option creates any missing parent folders and does not report an error if a folder already exists, so the command is safe to repeat. Run it from the project root.

## Workspace configuration

### `pnpm-workspace.yaml`

This is a configuration file, not a terminal command. It belongs in the project root, beside the root `package.json`. Its contents should be:

```yaml
packages:
  - "apps/*"
  - "packages/*"
```

The patterns tell pnpm that folders directly inside `apps/` and `packages/` can be workspace projects. For example, `apps/api`, `apps/web`, and `packages/shared` will be discovered when those folders have their own `package.json` files.

### `mv apps/pnpm-workspace.yaml ./pnpm-workspace.yaml`

Moves the workspace configuration from `apps/` to the project root. The file is currently in `apps/pnpm-workspace.yaml`; pnpm needs it at the root to configure the entire workspace. Run this from the project root.

## Web app setup

### `rmdir apps/web/app apps/web/components apps/web/lib apps/web`

Removes the empty placeholder folders previously created for the web app. `rmdir` only removes empty directories, so it stops rather than deleting files if any of these folders contain something. This clears the target path for the Next.js project generator.

### `pnpm create next-app@latest apps/web`

Runs the official Next.js app generator through pnpm and creates the web app in `apps/web`. It asks setup questions, creates the app files and `package.json`, and installs the web dependencies. We chose TypeScript, ESLint, Tailwind CSS, no `src/` directory, and the default `@/*` import alias. The generator installed ESLint 10. Some bundled plugins report narrower peer version ranges, but Next.js 16.4 and later supports ESLint 10; the app uses Next.js 16.5.3.

### `pnpm install`

Installs dependencies for all projects discovered in the current pnpm workspace. Run it from the project root so pnpm uses the root workspace configuration and maintains the shared root `pnpm-lock.yaml` lockfile.

### `pnpm --filter web add -D eslint@^9` — superseded

This command changed the web app's ESLint development dependency to version 9. We later confirmed that ESLint 9 is end-of-life, so this was not the right long-term choice. Restore ESLint 10 with the command below; Next.js 16.5.3 supports it.

### `pnpm --filter web add -D eslint@^10`

Sets the web app's ESLint development dependency to a supported ESLint 10 release and updates the workspace lockfile. `--filter web` targets the package whose `package.json` name is `web`; `-D` records ESLint as a development-only dependency. With the current Next.js 16.5.3 dependency tree, pnpm still reports peer-range warnings from bundled ESLint plugins that list support only through ESLint 9. Next.js 16.4 and later documents ESLint 10 support; run the lint script to check the actual project configuration.

### `pnpm --filter web lint`

Runs the web app's ESLint script without building or deploying the site. Use it after changing the ESLint version or configuration to check whether the project's lint setup works. We ran it after selecting ESLint 10; it completed successfully with no lint output.

### `pnpm --filter web dev`

Starts the web app's local Next.js development server from the project root. It serves the app for local development and refreshes the browser when source files change. Open the `Local` URL printed by Next.js; the default is `http://localhost:3000`, but if that port is occupied Next.js selects another one. Stop the server with `Ctrl+C` in that terminal. In our first run, port 3000 was occupied, so Next.js served the app on port 3001 and logged `GET / 200`.

### `pnpm --filter web exec next build --webpack`

Runs a production build of the web app using Next.js's bundled Webpack builder. We used this after the default Turbopack build could not create a worker process in the restricted workspace. The Webpack build compiled successfully, completed TypeScript, generated the static pages, and collected build traces. This is a successful production build, but it does not replace checking the normal `pnpm --filter web build` script in a local environment where Turbopack can start its workers.

## API dependencies

### `pnpm --filter @krikbuzz/api add fastify zod @fastify/cors`

Adds Fastify, Zod, and the Fastify CORS plugin as API runtime dependencies. Fastify serves HTTP routes, Zod validates request data, and the CORS plugin configures which web origins may call the API.

### `pnpm --filter @krikbuzz/api add -D typescript tsx @types/node`

Adds TypeScript, tsx, and Node.js type definitions as API development dependencies. TypeScript checks and compiles source; tsx runs TypeScript directly during development; `@types/node` provides TypeScript definitions for Node.js APIs. pnpm reported that esbuild's install script was ignored, so approve that specific build script before relying on tsx.

### `pnpm approve-builds`

Opens pnpm's interactive approval picker for dependency build scripts. In our first run, no package was selected, so pnpm added `esbuild` to `ignoredBuiltDependencies`. We corrected the policy in the root workspace file with `allowBuilds`, setting `esbuild: true` and the existing `sharp` and `unrs-resolver` entries to `false`.

### `pnpm install` (after the `allowBuilds` update)

Reconciles workspace dependencies with the root lockfile and the build-script policy. After adding `allowBuilds` for esbuild, this completed with no ignored-build warning.

### `pnpm --filter @krikbuzz/api add drizzle-orm dotenv`

Adds Drizzle ORM and dotenv as API runtime dependencies. Drizzle ORM defines typed PostgreSQL schema and queries. With the installed stable Drizzle Kit version, a PostgreSQL driver package is also required for migrations; the `postgres` driver is added separately below. dotenv loads the API package's local `.env` file into `process.env`.

### `pnpm --filter @krikbuzz/api add -D drizzle-kit`

Adds Drizzle Kit as a development dependency. It reads `drizzle.config.ts` and the TypeScript schema to generate and apply SQL migrations. The installed Drizzle Kit version currently reports deprecated transitive `@esbuild-kit` packages; they are dependencies of Drizzle Kit, not direct app dependencies.

### `pnpm --filter @krikbuzz/api add postgres`

Adds the Postgres.js driver as an API runtime dependency. Drizzle ORM uses it for application queries, and the installed Drizzle Kit migration command requires a supported PostgreSQL driver (`postgres`, `pg`, or another listed driver) to connect and apply SQL migrations. After adding it, the migration command succeeded.

### `pnpm --filter @krikbuzz/api add argon2 @fastify/jwt`

Adds Argon2 password hashing and Fastify JWT token support as API runtime dependencies. pnpm skips argon2's native build script until the workspace explicitly allows it; add `argon2: true` to the root `allowBuilds` map, then run `pnpm install` to build the binding.

### `pnpm install` (after allowing argon2)

Reconciles workspace dependencies and runs the approved argon2 install script. It completed successfully, building argon2's native binding.

### `pnpm --filter @krikbuzz/api dev`

Runs the API package's development script from the workspace root. The script uses `tsx watch` to run `src/server.ts` and restart the process when API source files change. Keep this command running in one terminal while making requests from another terminal. After the database startup check was added, it logged `Database connection established` and listened on `127.0.0.1:4000`.

### `pnpm --filter @krikbuzz/api typecheck`

Runs the API package's TypeScript compiler with `--noEmit`, checking the API source without writing compiled JavaScript. Use this after changing API TypeScript or the schema. It passed after adding the JWT plugin configuration, the Zod auth schemas, the signup/login routes, the authenticated-user helper, and the `/me` route; run it after later edits too.

### Signup request outcome

The first signup request completed with HTTP 201, returned a fan user and a token, and did not include the password hash in the response. A repeat request with the same email returned HTTP 409 with the expected duplicate-email message. A request including `role: "admin"` returned HTTP 400, confirming the strict schema rejects public role assignment. The API typecheck passed after adding the login route.

### Login request outcome

Correct credentials returned HTTP 200, the public fan user, and a token. An incorrect password returned HTTP 401 with the same generic `Invalid email or password.` message and no token.

### Protected `/api/auth/me` request outcome

Missing and invalid bearer tokens returned HTTP 401 with `Unauthorized`. A valid login token returned HTTP 200 and the current public user with role `fan`, loaded from PostgreSQL.

### `pnpm --filter @krikbuzz/api exec drizzle-kit generate`

Runs Drizzle Kit's migration generator in the API package. It compares the TypeScript schema with the prior migration snapshot and writes a new SQL migration under `apps/api/drizzle/`. It does not apply the SQL to PostgreSQL. The first migration was generated successfully for the `users` and `matches` tables.

### `pnpm --filter @krikbuzz/api db:migrate`

Runs the API package's `drizzle-kit migrate` script. Drizzle Kit reads the API's `drizzle.config.ts`, connects using `DATABASE_URL`, and applies pending SQL migrations. The first attempt found the configuration but failed because a PostgreSQL driver package was not installed; after adding `postgres`, it reported `migrations applied successfully`.

### `pnpm --filter @krikbuzz/api db:seed`

Runs the API's demo-match seed script using tsx. The script inserts the row with ID `demo` and ignores a primary-key conflict, so running it repeatedly does not create duplicate demo matches. It closes the database client in a `finally` block. The typecheck passed and two consecutive seed runs completed successfully.

### `pnpm --filter @krikbuzz/api db:seed-admin`

Runs the guarded admin provisioning script. It requires `ADMIN_PROVISIONING_ENABLED=true`, a valid admin name/email/password in the local API environment, and refuses to promote an existing fan. Keep the values out of `.env.example` and source control. The command reported `Admin account provisioned` on the first run.

### `psql -h 127.0.0.1 -U krikbuzz_app -d krikbuzz_dev -W -c "SELECT COUNT(*) AS demo_count FROM matches WHERE id = 'demo';"`

Connects to the development database, prompts for the role password, and counts demo rows. The result was `1`, confirming repeated seeding kept exactly one match with ID `demo`.

### `curl -i http://127.0.0.1:4000/api/matches`

Requests the match list from the local API and prints the HTTP response headers and JSON body. Use it after the matches route is registered to confirm the seeded `demo` match is returned by the API. The endpoint returned HTTP 200 and the seeded match with status `scheduled`.

### `psql -h 127.0.0.1 -U krikbuzz_app -d krikbuzz_dev -W -c "\\dt"`

Connects to the development database as the API role, prompts for its password, and lists tables in the active search path. Our result showed the expected `public.matches` and `public.users` tables. Drizzle stores migration history in `drizzle.__drizzle_migrations`, a separate schema, so it does not appear in this `\\dt` result.

### `psql -h 127.0.0.1 -U krikbuzz_app -d krikbuzz_dev -W -c "\\dt drizzle.*"`

Lists tables in Drizzle's migration tracking schema. Use it to confirm the `__drizzle_migrations` table created by `drizzle-kit migrate`. The command confirmed that table in schema `drizzle`.

### `curl -i http://127.0.0.1:4000/api/health`

Sends an HTTP GET request to the local API health route. The `-i` option also prints HTTP response headers, so we can check the success status and exact JSON body together. Run it in a second terminal while the API server is running. Our first request returned `HTTP/1.1 200 OK` and `{"status":"ok"}`.

### `curl -i -H "Origin: http://localhost:3001" http://127.0.0.1:4000/api/health`

Sends the health request with a browser-like `Origin` header. This lets us inspect whether the API's CORS configuration allows the local web app. Our response included `access-control-allow-origin: http://localhost:3001`.

## PostgreSQL

### `brew install postgresql@18`

Installs PostgreSQL 18 using Homebrew, the macOS package manager. PostgreSQL is the database server; the `psql` command-line program is a client used to connect to and work with a server. This installation command was recommended for the local setup; run it only if PostgreSQL 18 is not already installed.

### `brew services start postgresql@18`

Starts the installed PostgreSQL 18 service and configures Homebrew to start it at login. Homebrew reported that this command succeeded on this Mac. The database server needs to be running before the API can connect to it.

### `pg_isready -h 127.0.0.1 -p 5432`

Checks whether PostgreSQL is accepting connections on localhost at port `5432`, PostgreSQL's usual default port. A response saying `accepting connections` means the server is ready. We use this as a status check; it does not create a database or connect the application. The local PostgreSQL 18 server returned `127.0.0.1:5432 - accepting connections`.

### `createuser --pwprompt krikbuzz_app`

Creates a PostgreSQL login role named `krikbuzz_app` and interactively prompts for its password. The password is not written in the shell command. We use a dedicated non-superuser role for the API rather than using the Mac account as the application's database identity.

### `createdb --owner=krikbuzz_app krikbuzz_dev`

Creates a local database named `krikbuzz_dev` owned by the `krikbuzz_app` role. The owner can create the tables and other schema objects needed by the app's migrations. Both role and database creation commands completed without errors on the local PostgreSQL server.

### `psql -h 127.0.0.1 -U krikbuzz_app -d krikbuzz_dev -W -c "SELECT current_database(), current_user;"`

Connects to the local database over TCP as the API role, prompts for its password, and runs a query showing which database and role were selected. The `-W` option requests a password prompt so the password stays out of command history. The check confirmed database `krikbuzz_dev` and user `krikbuzz_app`.

### `openssl rand -base64 32`

Generates 32 random bytes and prints them in Base64 form. Use the output as a local signing secret for bearer tokens. Store it in the ignored API `.env` file; do not commit or share it.

### `cp .env.example apps/api/.env`

Copies the safe root environment template into the API package's local environment file. Replace the placeholders in `apps/api/.env` with local values; keep the root `.env.example` as placeholders so it can be committed safely.

### `psql --version`

Prints the installed `psql` client version. This confirms the command-line client is available, but does not by itself prove that a PostgreSQL server is running.

## Node.js

### `node --version`

Prints the installed Node.js version. Node.js runs the JavaScript and TypeScript tooling used by the web and API apps. We checked this to confirm the available runtime before choosing project setup versions.

## Notes

- Run project commands from the Krikbuzz project directory unless a command says otherwise.
- Use pnpm consistently for this project; do not mix npm install commands or create a second lockfile.
- PostgreSQL commands install or manage the local database service. Later, `psql` will also be used to create and inspect the project database.
- A command shown here as a check is safe to repeat; installation and initialization commands may have effects and should be run only when needed.
