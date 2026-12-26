# Match centre and performance

## Live experience

The score panel shows the current innings, overs, run rate, connection state and last six deliveries. The delivery feed can be filtered to recent boundaries and wickets. The over activity chart summarizes runs and wickets in the available recent delivery window. Prediction, chat and Ask remain available below the match feed.

## Startup and recovery

`GET /api/matches/:id/snapshot` returns a consistent score, the latest sequence and up to 24 recent deliveries. The browser connects to the WebSocket using that sequence. New deliveries update the score incrementally. The browser keeps at most 120 deliveries in memory and requests missing sequences when it detects a gap. Failed initial snapshots retry with bounded backoff.

The full history remains available through the paginated balls endpoint. Simulator recovery reads history in 1,000-row pages and validates sequence continuity. Its total recovery time still grows with history length.

## Loading and caching

The match centre uses skeletons for initial match, score, commentary, prediction, leaderboard, chat and session loading. Actions use inline progress indicators. Reconnecting retains the last displayed score while the socket recovers.

The browser holds up to 64 public GET results in memory. Match lists are cached for 15 seconds, snapshots for 3 seconds, prediction targets for 1 second, leaderboards for 5 seconds and explicitly requested commentary history for 15 seconds. Refresh events bypass cached entries. Socket events, gap recovery, chat, authentication and personal predictions bypass the cache. Private responses use `Cache-Control: no-store`.

## Verification and limits

The automated scoring test compares incremental and full-history scores across 1,500 generated deliveries and checks paged simulator restoration. API and web type checks, lint and production builds should be run after changes.

Database-backed snapshot and browser checks require a reachable PostgreSQL instance. Run `scripts/check-fanout.mjs` against an authorized deployment to measure real delivery behavior. No public latency or capacity result has been established here.

The API still uses one process-local simulator and event hub. Running multiple replicas requires shared event distribution and simulator ownership. The bounded browser window reduces per-client history and rendering costs, but does not establish capacity for 100,000 connections.
