import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const userRole = pgEnum("user_role", ["fan", "admin"]);

export const matchStatus = pgEnum("match_status", [
  "scheduled",
  "live",
  "completed",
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
