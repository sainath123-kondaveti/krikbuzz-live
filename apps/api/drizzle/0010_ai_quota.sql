CREATE TABLE "ai_quotas" (
	"key" varchar(150) PRIMARY KEY NOT NULL,
	"day" integer DEFAULT 0 NOT NULL,
	"minute" integer DEFAULT 0 NOT NULL,
	"day_requests" integer DEFAULT 0 NOT NULL,
	"day_commentary" integer DEFAULT 0 NOT NULL,
	"minute_requests" integer DEFAULT 0 NOT NULL,
	"minute_commentary" integer DEFAULT 0 NOT NULL,
	"cooldown_until" timestamp with time zone
);
