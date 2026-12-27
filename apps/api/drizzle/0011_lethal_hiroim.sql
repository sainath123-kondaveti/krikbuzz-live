CREATE TABLE "innings_summaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" varchar(100) NOT NULL,
	"innings" integer NOT NULL,
	"end_seq" integer NOT NULL,
	"highlights" jsonb NOT NULL,
	"status" "commentary_status" DEFAULT 'pending' NOT NULL,
	"source" varchar(10) DEFAULT 'fallback' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_until" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "innings_summaries_source_valid" CHECK ("innings_summaries"."source" in ('ai', 'fallback'))
);
--> statement-breakpoint
CREATE TABLE "service_leases" (
	"key" varchar(100) PRIMARY KEY NOT NULL,
	"owner" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "innings_summaries" ADD CONSTRAINT "innings_summaries_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "innings_summaries_match_innings_idx" ON "innings_summaries" USING btree ("match_id","innings");--> statement-breakpoint
CREATE INDEX "innings_summaries_pending_idx" ON "innings_summaries" USING btree ("status","next_attempt_at");