import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import Fastify from "fastify";
import postgres from "postgres";

const testUrl = process.env.AI_TEST_DATABASE_URL;
test("M6 backfill, asynchronous commentary, failures and grounded Ask", { skip: !testUrl }, async () => {
  const admin = postgres(testUrl!, { max: 1, onnotice: () => {} });
  const schema = `krikbuzz_ai_test_${randomBytes(6).toString("hex")}`;
  const app = Fastify();
  let created = false;
  let closeDatabase: (() => Promise<void>) | undefined;
  try {
    await admin`create schema ${admin(schema)}`;
    created = true;
    for (const table of ["matches", "balls", "ball_commentary", "predictions"]) {
      await admin`create table ${admin(schema)}.${admin(table)} (like public.${admin(table)} including all)`;
    }
    await admin`alter table ${admin(schema)}.ball_commentary drop column if exists source`;
    await admin`insert into ${admin(schema)}.matches (id, home_team, away_team) values ('demo', 'A', 'B')`;
    await admin`insert into ${admin(schema)}.balls
      (match_id, seq, innings, over_number, ball_in_over, batter, bowler, batter_runs, extras, extra_type, total_runs, is_legal)
      values ('demo', 1, 1, 1, 1, 'A', 'B', 4, 0, null, 4, true),
             ('demo', 2, 1, 1, 2, 'A', 'B', 0, 1, 'wide', 1, false)`;
    await admin`insert into ${admin(schema)}.ball_commentary (ball_id, status, text)
      select id, 'ready', 'Four runs.' from ${admin(schema)}.balls where seq = 1`;
    const migration = await readFile(new URL("../drizzle/0008_curious_peter_quill.sql", import.meta.url), "utf8");
    await admin.begin(async (tx) => {
      await tx`set local search_path to ${tx(schema)}, public`;
      for (const statement of migration.split("--> statement-breakpoint")) {
        if (statement.trim()) await tx.unsafe(statement);
      }
    });
    const url = new URL(testUrl!);
    url.searchParams.set("search_path", `${schema},public`);
    process.env.DATABASE_URL = url.toString();
    const database = await import("../src/db/client.js");
    closeDatabase = database.closeDatabase;
    const { ballCommentary, balls } = await import("../src/db/schema.js");
    const { eq } = await import("drizzle-orm");
    const { persistBall } = await import("../src/balls/persist-ball.js");
    const { createCommentaryWorker } = await import("../src/commentary/worker.js");
    const { getGroundedAnswer } = await import("../src/ask/answers.js");
    const { getMatchSnapshot } = await import("../src/balls/snapshot.js");
    const { default: askRoutes } = await import("../src/routes/ask.js");
    const { subscribeToMatch } = await import("../src/balls/event-hub.js");
    const legacy = await getMatchSnapshot("demo");
    assert.deepEqual(legacy?.balls.map((b) => b.commentarySource), ["ai", "fallback"]);
    assert.match(legacy?.balls[1].commentary ?? "", /Wide/);

    const delivery = { innings: 1, overNumber: 1, ballInOver: 3, batter: "A", bowler: "B",
      batterRuns: 2, extras: 0, extraType: null, totalRuns: 2, isLegal: true, isWicket: false, dismissedBatter: null };
    const first = await persistBall("demo", delivery);
    assert.equal(first?.ball.commentarySource, "fallback");
    let release!: () => void;
    let started!: () => void;
    const startedPromise = new Promise<void>((resolve) => { started = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const config = { provider: "openai" as const, apiKey: "test", model: "test", timeoutMs: 1000, maxAttempts: 1 };
    const worker = createCommentaryWorker(app.log, { config, commentate: async () => {
      started(); await gate; return { text: "A scores 2 runs off B." };
    } });
    const events: string[] = [];
    const unsubscribe = subscribeToMatch("demo", (event) => { if (event.type === "commentary_ready") events.push(event.text); });
    const work = worker.processOne();
    await startedPromise;
    // Ball persistence proceeds while the provider is still waiting.
    await persistBall("demo", { ...delivery, ballInOver: 4, batterRuns: 0, totalRuns: 0 });
    release();
    assert.equal(await work, true);
    unsubscribe();
    assert.deepEqual(events, ["A scores 2 runs off B."]);
    const failedWorker = createCommentaryWorker(app.log, { config, commentate: async () => { throw new Error("offline"); } });
    assert.equal(await failedWorker.processOne(), true);
    const failed = await database.db.select().from(ballCommentary).where(eq(ballCommentary.status, "failed"));
    assert.ok(failed.some((row) => row.source === "fallback" && !!row.text));
    for (let i = 5; i <= 7; i++) await persistBall("demo", { ...delivery, ballInOver: i, batterRuns: 0, totalRuns: 0 });
    assert.match((await getGroundedAnswer("demo", "current_score"))!.answer, /7\/0 after 1\.0/);
    assert.match((await getGroundedAnswer("demo", "top_scorer"))!.answer, /A is the top scorer with 6 runs/);
    assert.match((await getGroundedAnswer("demo", "legal_balls"))!.answer, /6 legal balls/);
    assert.match((await getGroundedAnswer("demo", "last_over"))!.answer, /7 runs/);
    assert.match((await getGroundedAnswer("demo", "last_dismissal"))!.answer, /No dismissal/);
    assert.equal((await database.db.select().from(balls)).length, 7);
    await app.register(askRoutes, { prefix: "/api", interpretQuestion: async (question) => {
      if (question.includes("top scorer")) throw new Error("offline");
      return { intent: "top_scorer" };
    } });
    const ask = (question: string) => app.inject({ method: "POST", url: "/api/matches/demo/ask", payload: { question } });
    assert.match((await ask("Who is the top scorer?")).json().answer, /6 runs/);
    assert.match((await ask("What is the current score?")).json().answer, /7\/0/);
    assert.match((await ask("Who will win tomorrow?")).json().answer, /I can answer questions/);
    assert.equal((await ask("What is the score in the previous innings?")).statusCode, 200);

    const previousProvider = process.env.AI_PROVIDER;
    const pushKeys = ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"] as const;
    const previousPush = pushKeys.map((key) => process.env[key]);
    try {
      process.env.AI_PROVIDER = "groq";
      for (const key of pushKeys) process.env[key] = "";
      const ordinary = await persistBall("demo", { ...delivery, overNumber: 2, ballInOver: 2 });
      const boundary = await persistBall("demo", { ...delivery, overNumber: 2, ballInOver: 3, batterRuns: 4, totalRuns: 4 });
      const wicket = await persistBall("demo", { ...delivery, overNumber: 2, ballInOver: 4,
        batterRuns: 0, totalRuns: 0, isWicket: true, dismissedBatter: "A" });
      const [ordinaryJob] = await database.db.select().from(ballCommentary)
        .where(eq(ballCommentary.ballId, ordinary!.ball.id));
      assert.equal(ordinaryJob.status, "ready");
      assert.equal(ordinaryJob.source, "fallback");
      const seen: string[] = [];
      const highlightWorker = createCommentaryWorker(app.log, {
        config: { ...config, provider: "groq" },
        commentate: async (ball) => {
          seen.push(ball.id);
          return { text: ball.isWicket ? "Wicket!" : "Four runs!" };
        },
      });
      assert.equal(await highlightWorker.processOne(), true);
      assert.equal(await highlightWorker.processOne(), true);
      assert.deepEqual(seen, [wicket!.ball.id, boundary!.ball.id]);
      assert.equal(await highlightWorker.processOne(), false);
    } finally {
      if (previousProvider === undefined) delete process.env.AI_PROVIDER;
      else process.env.AI_PROVIDER = previousProvider;
      pushKeys.forEach((key, index) => {
        const value = previousPush[index];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      });
    }
  } finally {
    await app.close();
    await closeDatabase?.();
    if (created) await admin`drop schema ${admin(schema)} cascade`;
    await admin.end();
  }
});
