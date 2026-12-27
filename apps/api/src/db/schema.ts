import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import type { DeliveryDetail } from "../balls/delivery-detail.js";

export const userRole = pgEnum("user_role", ["fan", "admin"]);

export const matchStatus = pgEnum("match_status", [
  "scheduled",
  "live",
  "completed",
]);

export const predictionBucket = pgEnum("prediction_bucket", ["0-5", "6-10", "11+"]);
export const predictionStatus = pgEnum("prediction_status", ["pending", "scored", "void"]);
export const commentaryStatus = pgEnum("commentary_status", [
  "pending",
  "processing",
  "ready",
  "failed",
]);

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  email: varchar("email", { length: 320 }).notNull().unique(),
  passwordHash: varchar("password_hash", { length: 255 }).notNull(),
  role: userRole("role").notNull().default("fan"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const matches = pgTable("matches", {
  id: varchar("id", { length: 100 }).primaryKey(),
  homeTeam: varchar("home_team", { length: 100 }).notNull(),
  awayTeam: varchar("away_team", { length: 100 }).notNull(),
  status: matchStatus("status").notNull().default("scheduled"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const balls = pgTable(
  "balls",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    matchId: varchar("match_id", { length: 100 })
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    innings: integer("innings").notNull(),
    overNumber: integer("over_number").notNull(),
    ballInOver: integer("ball_in_over").notNull(),
    batter: varchar("batter", { length: 120 }).notNull(),
    bowler: varchar("bowler", { length: 120 }).notNull(),
    batterRuns: integer("batter_runs").notNull().default(0),
    extras: integer("extras").notNull().default(0),
    extraType: varchar("extra_type", { length: 20 }),
    totalRuns: integer("total_runs").notNull().default(0),
    isLegal: boolean("is_legal").notNull(),
    isWicket: boolean("is_wicket").notNull().default(false),
    dismissedBatter: varchar("dismissed_batter", { length: 120 }),
    deliveryDetail: jsonb("delivery_detail").$type<DeliveryDetail>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("balls_match_id_seq_unique").on(table.matchId, table.seq),
    index("balls_match_id_innings_over_idx").on(
      table.matchId,
      table.innings,
      table.overNumber,
    ),
    check("balls_seq_positive", sql`${table.seq} > 0`),
    check("balls_innings_positive", sql`${table.innings} > 0`),
    check("balls_over_number_positive", sql`${table.overNumber} > 0`),
    check("balls_ball_in_over_positive", sql`${table.ballInOver} > 0`),
    check("balls_batter_runs_nonnegative", sql`${table.batterRuns} >= 0`),
    check("balls_extras_nonnegative", sql`${table.extras} >= 0`),
    check("balls_total_runs_nonnegative", sql`${table.totalRuns} >= 0`),
    check(
      "balls_total_runs_match_components",
      sql`${table.totalRuns} = ${table.batterRuns} + ${table.extras}`,
    ),
    check(
      "balls_wicket_has_dismissed_batter",
      sql`(${table.isWicket} = false AND ${table.dismissedBatter} IS NULL) OR (${table.isWicket} = true AND ${table.dismissedBatter} IS NOT NULL)`,
    ),
    check(
      "balls_extra_type_valid",
      sql`${table.extraType} IS NULL OR ${table.extraType} IN ('wide', 'no_ball', 'bye', 'leg_bye')`,
    ),
  ],
);

export const predictions = pgTable(
  "predictions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    matchId: varchar("match_id", { length: 100 })
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    innings: integer("innings").notNull(),
    overNumber: integer("over_number").notNull(),
    bucket: predictionBucket("bucket").notNull(),
    actualRuns: integer("actual_runs"),
    actualBucket: predictionBucket("actual_bucket"),
    points: integer("points"),
    status: predictionStatus("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    scoredAt: timestamp("scored_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("predictions_match_user_innings_over_unique").on(
      table.matchId,
      table.userId,
      table.innings,
      table.overNumber,
    ),
    index("predictions_match_innings_over_idx").on(
      table.matchId,
      table.innings,
      table.overNumber,
    ),
    check("predictions_innings_positive", sql`${table.innings} > 0`),
    check("predictions_over_number_positive", sql`${table.overNumber} > 0`),
    check(
      "predictions_actual_runs_nonnegative",
      sql`${table.actualRuns} IS NULL OR ${table.actualRuns} >= 0`,
    ),
    check(
      "predictions_points_nonnegative",
      sql`${table.points} IS NULL OR ${table.points} >= 0`,
    ),
    check(
      "predictions_result_matches_status",
      sql`(${table.status} = 'pending' AND ${table.actualRuns} IS NULL AND ${table.actualBucket} IS NULL AND ${table.scoredAt} IS NULL) OR (${table.status} = 'scored' AND ${table.actualRuns} IS NOT NULL AND ${table.actualBucket} IS NOT NULL AND ${table.points} IS NOT NULL AND ${table.scoredAt} IS NOT NULL) OR (${table.status}::text = 'void' AND ${table.actualRuns} IS NULL AND ${table.actualBucket} IS NULL AND ${table.points} = 0 AND ${table.scoredAt} IS NOT NULL)`,
    ),
  ],
);

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    matchId: varchar("match_id", { length: 100 })
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    text: varchar("text", { length: 500 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("chat_messages_match_created_id_idx").on(
      table.matchId,
      table.createdAt,
      table.id,
    ),
    index("chat_messages_user_created_idx").on(table.userId, table.createdAt),
    check("chat_messages_text_not_blank", sql`length(trim(${table.text})) > 0`),
  ],
);

export const chatModerationAttempts = pgTable("chat_moderation_attempts", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("chat_moderation_attempts_user_created_idx").on(table.userId, table.createdAt)]);

export const pushSubscriptions = pgTable("push_subscriptions", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  matchId: varchar("match_id", { length: 100 }).notNull().references(() => matches.id, { onDelete: "cascade" }),
  endpoint: varchar("endpoint", { length: 2048 }).notNull(),
  p256dh: varchar("p256dh", { length: 100 }).notNull(),
  auth: varchar("auth", { length: 100 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex("push_subscriptions_endpoint_match_unique").on(table.endpoint, table.matchId),
  index("push_subscriptions_match_idx").on(table.matchId)]);

export const wicketPushJobs = pgTable("wicket_push_jobs", {
  id: uuid("id").defaultRandom().primaryKey(),
  ballId: uuid("ball_id").notNull().references(() => balls.id, { onDelete: "cascade" }),
  subscriptionId: uuid("subscription_id").notNull().references(() => pushSubscriptions.id, { onDelete: "cascade" }),
  status: varchar("status", { length: 12 }).notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex("wicket_push_jobs_ball_subscription_unique").on(table.ballId, table.subscriptionId),
  index("wicket_push_jobs_due_idx").on(table.status, table.nextAttemptAt)]);

export const ballCommentary = pgTable(
  "ball_commentary",
  {
    ballId: uuid("ball_id")
      .primaryKey()
      .references(() => balls.id, { onDelete: "cascade" }),
    status: commentaryStatus("status").notNull().default("pending"),
    text: varchar("text", { length: 500 }),
    source: varchar("source", { length: 10 }),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("ball_commentary_status_next_attempt_idx").on(
      table.status,
      table.nextAttemptAt,
    ),
    check("ball_commentary_attempts_nonnegative", sql`${table.attempts} >= 0`),
    check("ball_commentary_source_valid", sql`${table.source} IS NULL OR ${table.source} IN ('ai', 'fallback')`),
    check(
      "ball_commentary_ready_has_text",
      sql`${table.status} <> 'ready' OR (${table.text} IS NOT NULL AND length(trim(${table.text})) > 0)`,
    ),
  ],
);

// Shared across API instances so background work cannot spend the interactive reserve.
export const aiQuotas = pgTable("ai_quotas", {
  key: varchar("key", { length: 150 }).primaryKey(),
  day: integer("day").notNull().default(0),
  minute: integer("minute").notNull().default(0),
  dayRequests: integer("day_requests").notNull().default(0),
  dayCommentary: integer("day_commentary").notNull().default(0),
  minuteRequests: integer("minute_requests").notNull().default(0),
  minuteCommentary: integer("minute_commentary").notNull().default(0),
  cooldownUntil: timestamp("cooldown_until", { withTimezone: true }),
});

// A short renewable lease elects one simulator across API instances.
export const serviceLeases = pgTable("service_leases", {
  key: varchar("key", { length: 100 }).primaryKey(),
  owner: uuid("owner").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const inningsSummaries = pgTable("innings_summaries", {
  id: uuid("id").defaultRandom().primaryKey(),
  matchId: varchar("match_id", { length: 100 }).notNull().references(() => matches.id, { onDelete: "cascade" }),
  innings: integer("innings").notNull(),
  endSeq: integer("end_seq").notNull(),
  highlights: jsonb("highlights").$type<string[]>().notNull(),
  status: commentaryStatus("status").notNull().default("pending"),
  source: varchar("source", { length: 10 }).notNull().default("fallback"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("innings_summaries_match_innings_idx").on(table.matchId, table.innings),
  index("innings_summaries_pending_idx").on(table.status, table.nextAttemptAt),
  check("innings_summaries_source_valid", sql`${table.source} in ('ai', 'fallback')`),
]);
