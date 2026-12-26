CREATE TYPE "public"."commentary_status" AS ENUM('pending', 'processing', 'ready', 'failed');--> statement-breakpoint
CREATE TABLE "ball_commentary" (
	"ball_id" uuid PRIMARY KEY NOT NULL,
	"status" "commentary_status" DEFAULT 'pending' NOT NULL,
	"text" varchar(500),
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ball_commentary_attempts_nonnegative" CHECK ("ball_commentary"."attempts" >= 0),
	CONSTRAINT "ball_commentary_ready_has_text" CHECK ("ball_commentary"."status" <> 'ready' OR ("ball_commentary"."text" IS NOT NULL AND length(trim("ball_commentary"."text")) > 0))
);
--> statement-breakpoint
CREATE TABLE "chat_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" varchar(100) NOT NULL,
	"user_id" uuid NOT NULL,
	"text" varchar(500) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_messages_text_not_blank" CHECK (length(trim("chat_messages"."text")) > 0)
);
--> statement-breakpoint
ALTER TABLE "ball_commentary" ADD CONSTRAINT "ball_commentary_ball_id_balls_id_fk" FOREIGN KEY ("ball_id") REFERENCES "public"."balls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ball_commentary_status_next_attempt_idx" ON "ball_commentary" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "chat_messages_match_created_id_idx" ON "chat_messages" USING btree ("match_id","created_at","id");--> statement-breakpoint
CREATE INDEX "chat_messages_user_created_idx" ON "chat_messages" USING btree ("user_id","created_at");