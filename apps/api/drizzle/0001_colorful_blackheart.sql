CREATE TABLE "balls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" varchar(100) NOT NULL,
	"seq" integer NOT NULL,
	"innings" integer NOT NULL,
	"over_number" integer NOT NULL,
	"ball_in_over" integer NOT NULL,
	"batter" varchar(120) NOT NULL,
	"bowler" varchar(120) NOT NULL,
	"batter_runs" integer DEFAULT 0 NOT NULL,
	"extras" integer DEFAULT 0 NOT NULL,
	"extra_type" varchar(20),
	"total_runs" integer DEFAULT 0 NOT NULL,
	"is_legal" boolean NOT NULL,
	"is_wicket" boolean DEFAULT false NOT NULL,
	"dismissed_batter" varchar(120),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "balls_seq_positive" CHECK ("balls"."seq" > 0),
	CONSTRAINT "balls_innings_positive" CHECK ("balls"."innings" > 0),
	CONSTRAINT "balls_over_number_positive" CHECK ("balls"."over_number" > 0),
	CONSTRAINT "balls_ball_in_over_positive" CHECK ("balls"."ball_in_over" > 0),
	CONSTRAINT "balls_batter_runs_nonnegative" CHECK ("balls"."batter_runs" >= 0),
	CONSTRAINT "balls_extras_nonnegative" CHECK ("balls"."extras" >= 0),
	CONSTRAINT "balls_total_runs_nonnegative" CHECK ("balls"."total_runs" >= 0),
	CONSTRAINT "balls_total_runs_match_components" CHECK ("balls"."total_runs" = "balls"."batter_runs" + "balls"."extras"),
	CONSTRAINT "balls_wicket_has_dismissed_batter" CHECK (("balls"."is_wicket" = false AND "balls"."dismissed_batter" IS NULL) OR ("balls"."is_wicket" = true AND "balls"."dismissed_batter" IS NOT NULL)),
	CONSTRAINT "balls_extra_type_valid" CHECK ("balls"."extra_type" IS NULL OR "balls"."extra_type" IN ('wide', 'no_ball', 'bye', 'leg_bye'))
);
--> statement-breakpoint
ALTER TABLE "balls" ADD CONSTRAINT "balls_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "balls_match_id_seq_unique" ON "balls" USING btree ("match_id","seq");--> statement-breakpoint
CREATE INDEX "balls_match_id_innings_over_idx" ON "balls" USING btree ("match_id","innings","over_number");