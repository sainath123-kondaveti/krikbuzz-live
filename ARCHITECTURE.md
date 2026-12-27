# Krikbuzz Live Architecture

## System diagram

```mermaid
flowchart TD
  Browser["Next.js browser"] -->|HTTP and WebSocket| API["Fastify API"]
  API -->|Drizzle queries| DB[("PostgreSQL")]
  Simulator["Demo simulator"] -->|Persist deliveries| DB
  Simulator -->|Committed events| Hub["Match event hub"]
  Hub <-->|Shared events| Redis[("Redis pub/sub")]
  Hub -->|Live events| API
  API -->|Moderation and Ask| AI["AI provider"]
  DB -->|Queued jobs| Worker["Background workers"]
  Worker -->|Commentary| AI
  Worker -->|Save results| DB
  Worker -->|Commentary events| Hub
  Worker -->|Wicket alerts| Push["Browser push services"]
```

The simulator, event hub and workers run with the API. The browser uses HTTP for snapshots and history and WebSockets for live updates. PostgreSQL is the source of truth.

## Data model

| Table | Purpose and relationships |
| --- | --- |
| `users` | Unique email, Argon2 password hash and role |
| `matches` | Match ID, teams and status |
| `balls` | Match foreign key, unique match/sequence, innings, delivery position, runs, extras and wicket |
| `predictions` | User and match foreign keys, unique user/match/innings/over, bucket, status and points |
| `chat_messages` | User and match foreign keys, text and timestamp |
| `chat_moderation_attempts` | Per-user rolling moderation rate-limit reservations |
| `ball_commentary` | One job per ball, fallback, generated text and retry state |
| `push_subscriptions` | User and match subscriptions for wicket alerts |
| `wicket_push_jobs` | Delivery jobs linked to balls and subscriptions |
| `ai_quotas` | Shared provider request budgets and cooldowns |
| `service_leases` | Renewable simulator ownership across replicas |
| `innings_summaries` | Three grounded highlights, source, job state and retries per completed innings |

## Data flow

1. The simulator persists a delivery in a transaction that locks the match row and allocates the next sequence.
2. The event hub broadcasts the committed ball. A reconnecting client supplies its last sequence and receives stored deliveries before buffered live events.
3. The client deduplicates by sequence and fetches missing history when it detects a gap.
4. The ball transaction scores completed overs and queues commentary and wicket alerts. Prediction submissions take the same match lock to enforce the cutoff.
5. Chat requires authentication and moderation. Ask formats answers from stored statistics. Workers save commentary before broadcasting updates.

## Decisions and trade-offs

- **Consistency:** Match-row locks and unique indexes protect sequence allocation and prediction submissions. Writes to the same match are serialized.
- **Scoring:** Only legal deliveries count toward an over. All runs, including extras, count toward prediction buckets. Exact picks earn 10 points, adjacent buckets 3, and other picks 0.
- **Replay:** Persisted history supports recovery after disconnection. Bounded socket buffers close slow clients so they can reconnect and replay.
- **AI reliability:** Commentary runs in the background with a factual fallback. Chat fails closed if moderation is unavailable. Ask uses stored statistics for supported questions.
- **Scaling:** Set a shared `REDIS_URL` for multiple replicas. A PostgreSQL lease elects the simulator and match locks guard sequence allocation. Redis pub/sub distributes events; sequence gaps are repaired from PostgreSQL. Pub/sub is not durable, so chat history is recovered over HTTP and balls are replayed. Redis outages interrupt live fan-out and trigger socket reconnects.
- **Offline and push:** The service worker caches public scorecards. Push needs VAPID credentials, permission and browser support. Authentication, chat, predictions and Ask require a network connection.

- **Innings summaries:** The final delivery transaction stores three factual highlights and queues a worker. The model selects approved wording from bounded innings statistics. The worker shares the background AI budget with commentary and retains the facts if generation fails.
