ALTER TABLE "ball_commentary" ADD COLUMN "source" varchar(10);--> statement-breakpoint
ALTER TABLE "ball_commentary" ADD CONSTRAINT "ball_commentary_source_valid" CHECK ("ball_commentary"."source" IS NULL OR "ball_commentary"."source" IN ('ai', 'fallback'));--> statement-breakpoint
UPDATE "ball_commentary" SET "source" = 'ai' WHERE "status" = 'ready' AND "source" IS NULL;--> statement-breakpoint
UPDATE "ball_commentary" c SET "source" = 'fallback', "text" = CASE
  WHEN b.is_wicket THEN 'Wicket! ' || coalesce(b.dismissed_batter, b.batter) || ' is dismissed.'
  WHEN b.extra_type = 'wide' THEN 'Wide ball, ' || b.total_runs || ' runs added.'
  WHEN b.extra_type = 'no_ball' THEN 'No-ball, ' || b.total_runs || ' runs added.'
  WHEN b.extra_type = 'bye' THEN 'Byes, ' || b.total_runs || ' runs added.'
  WHEN b.extra_type = 'leg_bye' THEN 'Leg-byes, ' || b.total_runs || ' runs added.'
  WHEN b.total_runs = 0 THEN 'No runs.'
  WHEN b.total_runs = 4 THEN 'Four runs.'
  WHEN b.total_runs = 6 THEN 'Six runs.'
  ELSE b.total_runs || ' runs added.' END
FROM "balls" b WHERE c.ball_id = b.id AND c.source IS NULL;--> statement-breakpoint
INSERT INTO "ball_commentary" (ball_id, status, text, source)
SELECT b.id, 'failed', CASE
  WHEN b.is_wicket THEN 'Wicket! ' || coalesce(b.dismissed_batter, b.batter) || ' is dismissed.'
  WHEN b.extra_type = 'wide' THEN 'Wide ball, ' || b.total_runs || ' runs added.'
  WHEN b.extra_type = 'no_ball' THEN 'No-ball, ' || b.total_runs || ' runs added.'
  WHEN b.extra_type = 'bye' THEN 'Byes, ' || b.total_runs || ' runs added.'
  WHEN b.extra_type = 'leg_bye' THEN 'Leg-byes, ' || b.total_runs || ' runs added.'
  WHEN b.total_runs = 0 THEN 'No runs.'
  WHEN b.total_runs = 4 THEN 'Four runs.'
  WHEN b.total_runs = 6 THEN 'Six runs.'
  ELSE b.total_runs || ' runs added.' END, 'fallback'
FROM "balls" b WHERE NOT EXISTS (SELECT 1 FROM "ball_commentary" c WHERE c.ball_id = b.id)
ON CONFLICT (ball_id) DO NOTHING;
