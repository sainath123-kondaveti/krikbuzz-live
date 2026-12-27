import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import Fastify from "fastify";
import jwt from "@fastify/jwt";
import postgres from "postgres";

// Opt in with a migrated PostgreSQL database. All test writes go to a fresh
// schema, which is removed on completion. The public tables are only read.
const testUrl = process.env.PREDICTION_TEST_DATABASE_URL;
test("prediction submission, locking, scoring and leaderboard", { skip: !testUrl }, async () => {
  // This isolated schema does not contain push tables.
  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;
  delete process.env.VAPID_SUBJECT;
  const admin = postgres(testUrl!, { max: 1, onnotice: () => {} });
  const schema = `krikbuzz_prediction_test_${randomBytes(6).toString("hex")}`;
  const app = Fastify();
  let created = false;
  let closeDatabase: (() => Promise<void>) | undefined;
  try {
    await admin`create schema ${admin(schema)}`;
    created = true;
    for (const table of ["matches", "users", "balls", "predictions", "chat_messages", "ball_commentary"]) {
      await admin`create table ${admin(schema)}.${admin(table)} (like public.${admin(table)} including all)`;
    }
    await admin`alter table ${admin(schema)}.ball_commentary add column if not exists source varchar(10)`;
    // Keep enum changes isolated too, even if the source database has not
    // yet applied the latest migration.
    await admin`create type ${admin(schema)}.prediction_status as enum ('pending', 'scored')`;
    await admin`alter table ${admin(schema)}.predictions
      drop constraint predictions_result_matches_status,
      alter column status drop default`;
    await admin`alter table ${admin(schema)}.predictions
      alter column status type ${admin(schema)}.prediction_status using status::text::${admin(schema)}.prediction_status,
      alter column status set default 'pending'`;
    await admin`alter table ${admin(schema)}.predictions add constraint predictions_result_matches_status check (
      (status = 'pending' and actual_runs is null and actual_bucket is null and scored_at is null) or
      (status = 'scored' and actual_runs is not null and actual_bucket is not null and points is not null and scored_at is not null))`;
    const migration = await readFile(new URL("../drizzle/0006_peaceful_starfox.sql", import.meta.url), "utf8");
    await admin.begin(async (tx) => {
      await tx`set local search_path to ${tx(schema)}, public`;
      for (const statement of migration.replaceAll('"public".', `"${schema}".`).split("--> statement-breakpoint")) {
        if (statement.trim()) await tx.unsafe(statement);
      }
      const summariesMigration = (await readFile(new URL("../drizzle/0011_lethal_hiroim.sql", import.meta.url), "utf8"))
        .replaceAll('"public"."matches"', `"${schema}"."matches"`);
      for (const statement of summariesMigration.split("--> statement-breakpoint")) {
        if (statement.trim()) await tx.unsafe(statement);
      }
    });
    const url = new URL(testUrl!);
    url.searchParams.set("search_path", `${schema},public`);
    process.env.DATABASE_URL = url.toString();

    const database = await import("../src/db/client.js");
    closeDatabase = database.closeDatabase;
    const { matches } = await import("../src/db/schema.js");
    const { persistBall } = await import("../src/balls/persist-ball.js");
    const { default: authRoutes } = await import("../src/routes/auth.js");
    const { default: predictionRoutes } = await import("../src/routes/predictions.js");
    await database.db.insert(matches).values({ id: "prediction-test", homeTeam: "A", awayTeam: "B" });
    await app.register(jwt, { secret: "test-only-secret-at-least-32-characters" });
    await app.register(authRoutes, { prefix: "/api/auth" });
    await app.register(predictionRoutes, { prefix: "/api" });
    await app.ready();

    const signup = async (name: string) => {
      const response = await app.inject({ method: "POST", url: "/api/auth/signup", payload: {
        name, email: `${name}@example.test`, password: "test-password-123",
      } });
      assert.equal(response.statusCode, 201);
      return response.json<{ token: string }>().token;
    };
    const tokens = await Promise.all(["fan-a", "fan-b", "fan-c"].map(signup));
    const path = "/api/matches/prediction-test";
    const pick = (token: string, over: number, bucket: string) => app.inject({
      method: "POST", url: `${path}/predictions`, headers: { authorization: `Bearer ${token}` },
      payload: { innings: 1, over, bucket },
    });
    const first = await Promise.all([
      pick(tokens[0], 1, "0-5"), pick(tokens[0], 1, "0-5"),
      pick(tokens[1], 1, "6-10"), pick(tokens[2], 1, "11+"),
    ]);
    assert.deepEqual(first.slice(0, 2).map((r) => r.statusCode).sort(), [201, 409]);
    assert.deepEqual(first.slice(2).map((r) => r.statusCode), [201, 201]);
    assert.equal(first.slice(0, 2).find((r) => r.statusCode === 409)?.json().error, "PREDICTION_ALREADY_EXISTS");

    const delivery = { innings: 1, overNumber: 1, ballInOver: 1, batter: "A", bowler: "B",
      batterRuns: 0, extras: 1, extraType: "wide" as const, totalRuns: 1, isLegal: false,
      isWicket: false, dismissedBatter: null };
    await persistBall("prediction-test", delivery);
    assert.equal((await pick(tokens[0], 1, "0-5")).json().error, "PREDICTION_WINDOW_CLOSED");
    const target = await app.inject({ method: "GET", url: `${path}/predictions/target` });
    assert.deepEqual(target.json().target, { innings: 1, over: 2 });
    for (let i = 1; i <= 6; i++) {
      const result = await persistBall("prediction-test", { ...delivery, ballInOver: i + 1,
        batterRuns: 1, extras: 0, extraType: null, totalRuns: 1, isLegal: true });
      if (i < 6) assert.equal(result?.predictionScored, null);
      else assert.deepEqual(result?.predictionScored, { innings: 1, over: 1 });
    }
    const results = await Promise.all(tokens.map((token) => app.inject({ method: "GET",
      url: `${path}/predictions/me?innings=1&over=1`, headers: { authorization: `Bearer ${token}` } })));
    assert.deepEqual(results.map((r) => r.json().prediction.points), [3, 10, 3]);
    assert.ok(results.every((r) => r.json().prediction.actualRuns === 7 && r.json().prediction.status === "scored"));
    const leaderboard = await app.inject({ method: "GET", url: `${path}/leaderboard` });
    assert.deepEqual(leaderboard.json().leaderboard.map((row: { points: number }) => row.points), [10, 3, 3]);
    assert.deepEqual(leaderboard.json().leaderboard.map((row: { rank: number }) => row.rank), [1, 2, 2]);

    for (const over of [2, 3]) {
      const picks = await Promise.all(tokens.map((token, i) => pick(token, over, ["0-5", "6-10", "11+"][i])));
      assert.ok(picks.every((r) => r.statusCode === 201));
      const runs = over === 2 ? [0, 0, 0, 0, 0, 0] : [4, 4, 3, 0, 0, 0];
      for (let i = 0; i < runs.length; i++) {
        await persistBall("prediction-test", { ...delivery, overNumber: over, ballInOver: i + 1,
          batterRuns: runs[i], extras: 0, extraType: null, totalRuns: runs[i], isLegal: true });
      }
      const scored = await Promise.all(tokens.map((token) => app.inject({ method: "GET",
        url: `${path}/predictions/me?innings=1&over=${over}`, headers: { authorization: `Bearer ${token}` } })));
      assert.deepEqual(scored.map((r) => r.json().prediction.points), over === 2 ? [10, 3, 0] : [0, 3, 10]);
    }
    const finalBoard = await app.inject({ method: "GET", url: `${path}/leaderboard` });
    assert.deepEqual(finalBoard.json().leaderboard.map((row: { points: number }) => row.points), [16, 13, 13]);

    await database.db.insert(matches).values({ id: "all-out-test", homeTeam: "A", awayTeam: "B" });
    const allOutPath = "/api/matches/all-out-test";
    for (let i = 1; i <= 7; i++) {
      await persistBall("all-out-test", { ...delivery, overNumber: i <= 6 ? 1 : 2,
        ballInOver: i <= 6 ? i : 1, extras: 0, extraType: null, totalRuns: 0,
        isLegal: true, isWicket: true, dismissedBatter: `Batter ${i}` });
    }
    const voidPick = await app.inject({ method: "POST", url: `${allOutPath}/predictions`,
      headers: { authorization: `Bearer ${tokens[0]}` }, payload: { innings: 1, over: 3, bucket: "6-10" } });
    assert.equal(voidPick.statusCode, 201);
    for (let i = 2; i <= 4; i++) {
      await persistBall("all-out-test", { ...delivery, overNumber: 2, ballInOver: i, extras: 0,
        extraType: null, totalRuns: 0, isLegal: true, isWicket: true, dismissedBatter: `Batter ${i + 6}` });
    }
    const voidResult = await app.inject({ method: "GET", url: `${allOutPath}/predictions/me?innings=1&over=3`,
      headers: { authorization: `Bearer ${tokens[0]}` } });
    assert.equal(voidResult.json().prediction.status, "void");
    assert.equal(voidResult.json().prediction.points, 0);
    const voidBoard = await app.inject({ method: "GET", url: `${allOutPath}/leaderboard` });
    assert.deepEqual(voidBoard.json().leaderboard, []);
    const unauth = await app.inject({ method: "POST", url: `${path}/predictions`, payload: { innings: 1, over: 2, bucket: "0-5" } });
    assert.equal(unauth.statusCode, 401);
  } finally {
    await app.close();
    await closeDatabase?.();
    if (created) await admin`drop schema ${admin(schema)} cascade`;
    await admin.end();
  }
});
