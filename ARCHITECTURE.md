# Krikbuzz Live Architecture

## System diagram

```mermaid
flowchart TD
  Browser["Next.js browser"] -->|HTTP and WebSocket| API["Fastify API"]
  Simulator["Demo simulator"] -->|Persist delivery| DB[("PostgreSQL")]
  API -->|Drizzle queries| DB
  Simulator -->|Committed events| Hub["Match event hub"]
  Hub -->|Live events| API
  API -->|Moderation and Ask intent| AI["OpenAI API"]
  DB -->|Commentary jobs| Worker["Background workers"]
  Worker -->|Commentary| AI
  Worker -->|Saved updates| DB
  Worker -->|Commentary events| Hub
  Worker -->|Wicket notifications| Push["Browser push services"]
```

The API owns authentication, validation, scoring and database access. The
simulator runs in the API process. Balls are broadcast after their database
transaction commits. A reconnecting socket supplies its last sequence and receives
persisted deliveries before live events. The browser deduplicates by sequence.

## Data model

| Table | Purpose and relationships |
| --- | --- |
| `users` | Unique email, Argon2 password hash, fan or admin role |
| `matches` | Match identity, teams and status |
| `balls` | Match foreign key, unique match/sequence, innings, over, runs, extras, legality and wicket |
| `predictions` | User and match foreign keys, unique user/match/innings/over, bucket, result and points |
| `chat_messages` | User and match foreign keys, message and timestamp |
| `chat_moderation_attempts` | Per-user rolling rate-limit reservations |
| `ball_commentary` | One job per ball, fallback text, AI result and retry state |
| `push_subscriptions` | User and match subscriptions for wicket alerts |
| `wicket_push_jobs` | Durable delivery jobs linked to balls and subscriptions |

## Decisions and trade-offs

- PostgreSQL transactions lock the match row while allocating sequences and
  scoring completed overs. Prediction submissions use the same lock to enforce
  the over boundary. This simplifies correctness and serializes writes per match.
- Commentary runs in background workers with retries and a factual fallback.
  The AI selects from lines derived from the delivery. Ask uses supported
  question intents and database aggregates to avoid invented statistics.
- Chat requires a verified user and an AI moderation decision. If moderation
  is unavailable, submission fails closed.
- The WebSocket hub and simulator are process-local. Run one API replica.
  Horizontal scaling would require shared event distribution and simulator
  leadership. Redis pub/sub is not implemented.
- The history endpoint returns all missed balls by default. Clients can request
  bounded pages with `limit` to reduce response size as history grows.
- The service worker caches the latest public scorecard for offline reading.
  Push delivery requires VAPID configuration and browser permission. Voice
  input depends on browser speech recognition support.

See [the detailed architecture](docs/architecture.md) for replay, scoring and
worker behavior, and [deployment notes](docs/day5-deployment.md) for hosting.
