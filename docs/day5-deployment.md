# Day 5 deployment and verification

## Current status

The API and web builds and automated tests have passed locally. Public deployment, real-provider checks and public fan-out measurement remain pending. No Git remote was configured when this review began. The workspace runner could not connect to the local PostgreSQL service (`EPERM` on port 5432).

## Deployment order

An optional Render API template is in `docs/render-api.yaml.example`. Copy it to
the repository root as `render.yaml` only after choosing the service plan and
reviewing its cost. It uses a paid service for the pre-deploy migration command.
It requires a separately provisioned PostgreSQL database and dashboard secrets.
The template has not been deployed or validated by Render.

1. Push the reviewed source, lockfile and migrations to the intended Git repository. Keep `.env` files private.
2. Provision managed PostgreSQL. Verify the target database before running migrations or seed commands. Use the provider's TLS connection string.
3. Configure one always-running Node 22 API instance. Install from the repository root with `pnpm install --frozen-lockfile`, build with `pnpm --filter @krikbuzz/api build`, and start with `pnpm --filter @krikbuzz/api start`. Set the health path to `/api/health`.
4. Run `pnpm --filter @krikbuzz/api db:migrate` and `pnpm --filter @krikbuzz/api db:seed` in a release environment with the intended `DATABASE_URL`. Run migrations before starting the API.
5. Deploy the web project with root directory `apps/web`. Set `NEXT_PUBLIC_API_URL` to the public API HTTPS origin before building. Use the stable web origin in the API's `WEB_ORIGINS` and restart the API if it changes.
6. Verify the public URLs in a private browser session and run the checks below. Submit the stable web URL in the challenge portal and confirm receipt.

## API environment

| Variable | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `HOST` | `0.0.0.0` |
| `PORT` | Host-assigned port |
| `WEB_ORIGINS` | Comma-separated exact HTTPS origins, without trailing slashes |
| `DATABASE_URL` | Managed PostgreSQL connection string |
| `JWT_SECRET` | Random secret of at least 32 characters |
| `AI_PROVIDER` | `openai` |
| `OPENAI_API_KEY` | Server-only provider key |
| `AI_MODEL` | Model available to the provider account |
| `AI_TIMEOUT_MS` | Default `8000` |
| `AI_MAX_ATTEMPTS` | Default `3` |

`NEXT_PUBLIC_API_URL` belongs to the web build environment. Never expose server secrets through public variables. Browser WebSocket URLs are derived from the API origin and use WSS with HTTPS. Clients without an Origin header are permitted for command-line testing. Browser origins must match the allowlist.

## Live checks

Set `API_URL` to the deployed API origin and run

```bash
curl -i "$API_URL/api/health"
curl -i "$API_URL/api/matches"
curl -i "$API_URL/api/matches/demo/balls?since=0&limit=5"
curl -i "$API_URL/api/matches/demo/score"
curl -i "$API_URL/api/matches/demo/leaderboard"
API_URL="$API_URL" node scripts/check-fanout.mjs
```

The fan-out script opens 50 connections, measures five deliveries after warm-up, then reconnects five clients to check replay. The timestamp measurement uses database creation time and depends on synchronized clocks. It includes database processing time and is not a precise publish-to-receipt measurement. Save the output and identify the test environment.

In the browser verify signup, login, logout, score updates, prediction locking and scoring, leaderboard persistence, chat moderation and rate limiting, grounded Ask answers, and new commentary. Check mobile layout, keyboard focus, offline recovery, and console errors. Restart the API in a controlled window and verify that the match resumes from stored history. Review provider quota and cost before leaving the simulator running. At a 2.5-second interval it can produce approximately 34,560 deliveries per day before processing delays.

## Limits

Run one API replica. The simulator, event hub and some rate limits are process-local. Multiple replicas require shared coordination and event distribution. The current startup restores simulator state from stored history, so startup time grows with match history.

## Walkthrough

- Replay uses the last applied sequence and persisted balls, with live events buffered during replay.
- Predictions and ball insertion coordinate through a match-row lock, with a database uniqueness constraint for duplicate picks.
- Ask selects supported intents and formats facts from stored data. Commentary runs in a background worker.
- At large scale, connection memory, outbound bandwidth and event distribution require capacity testing and shared infrastructure.

## References

- [Render web services](https://render.com/docs/web-services)
- [Vercel monorepos](https://vercel.com/docs/monorepos)
