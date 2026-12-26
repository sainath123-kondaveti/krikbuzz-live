CREATE TYPE "public"."prediction_bucket" AS ENUM('0-5', '6-10', '11+');--> statement-breakpoint
CREATE TYPE "public"."prediction_status" AS ENUM('pending', 'scored');--> statement-breakpoint
CREATE TABLE "predictions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" varchar(100) NOT NULL,
	"user_id" uuid NOT NULL,
	"innings" integer NOT NULL,
	"over_number" integer NOT NULL,
	"bucket" "prediction_bucket" NOT NULL,
	"actual_runs" integer,
	"actual_bucket" "prediction_bucket",
	"points" integer,
	"status" "prediction_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"scored_at" timestamp with time zone,
	CONSTRAINT "predictions_innings_positive" CHECK ("predictions"."innings" > 0),
	CONSTRAINT "predictions_over_number_positive" CHECK ("predictions"."over_number" > 0),
	CONSTRAINT "predictions_actual_runs_nonnegative" CHECK ("predictions"."actual_runs" IS NULL OR "predictions"."actual_runs" >= 0),
	CONSTRAINT "predictions_points_nonnegative" CHECK ("predictions"."points" IS NULL OR "predictions"."points" >= 0),
	CONSTRAINT "predictions_result_matches_status" CHECK (("predictions"."status" = 'pending' AND "predictions"."actual_runs" IS NULL AND "predictions"."actual_bucket" IS NULL AND "predictions"."scored_at" IS NULL) OR ("predictions"."status" = 'scored' AND "predictions"."actual_runs" IS NOT NULL AND "predictions"."actual_bucket" IS NOT NULL AND "predictions"."points" IS NOT NULL AND "predictions"."scored_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "predictions_match_user_innings_over_unique" ON "predictions" USING btree ("match_id","user_id","innings","over_number");--> statement-breakpoint
CREATE INDEX "predictions_match_innings_over_idx" ON "predictions" USING btree ("match_id","innings","over_number");