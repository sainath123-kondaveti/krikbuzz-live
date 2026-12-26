CREATE TABLE "push_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"match_id" varchar(100) NOT NULL,
	"endpoint" varchar(2048) NOT NULL,
	"p256dh" varchar(100) NOT NULL,
	"auth" varchar(100) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wicket_push_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ball_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"status" varchar(12) DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wicket_push_jobs" ADD CONSTRAINT "wicket_push_jobs_ball_id_balls_id_fk" FOREIGN KEY ("ball_id") REFERENCES "public"."balls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wicket_push_jobs" ADD CONSTRAINT "wicket_push_jobs_subscription_id_push_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."push_subscriptions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "push_subscriptions_endpoint_match_unique" ON "push_subscriptions" USING btree ("endpoint","match_id");--> statement-breakpoint
CREATE INDEX "push_subscriptions_match_idx" ON "push_subscriptions" USING btree ("match_id");--> statement-breakpoint
CREATE UNIQUE INDEX "wicket_push_jobs_ball_subscription_unique" ON "wicket_push_jobs" USING btree ("ball_id","subscription_id");--> statement-breakpoint
CREATE INDEX "wicket_push_jobs_due_idx" ON "wicket_push_jobs" USING btree ("status","next_attempt_at");