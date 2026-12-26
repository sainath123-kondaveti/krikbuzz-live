# CSK vs RCB simulation

The demo uses simulated playing XIs drawn from the [IPL 2027 retained squads](https://www.iplt20.com/news/article/tata-ipl-2027-player-retentions-announced). These are fictional deliveries and lineups, with simplified batting order and rotating bowlers. Odd innings feature CSK batting and even innings feature RCB batting.

The `demo` match ID stays unchanged. Migration `0004_ipl_demo_players.sql` changes the old default team names and replaces the simulator's placeholder player names in existing demo deliveries and saved commentary. Scores, sequences, predictions and other matches are preserved.

Migration `0005_delivery_detail.sql` adds optional simulated line, length, shot and dismissal details. New deliveries use these details for commentary. Older deliveries retain their recorded commentary and have no invented shot details. The commentary timeline supports a fixed history view and loading earlier deliveries.

Stop the API before applying the migration, then restart it with the updated code. From the repository root run

```bash
pnpm --filter @krikbuzz/api db:migrate
pnpm --filter @krikbuzz/api db:seed
```

Use the intended database environment. The seed creates the new match on a fresh database. Existing demo records are updated by the migration.
