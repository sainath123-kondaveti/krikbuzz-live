import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import Fastify from "fastify";
import postgres from "postgres";

const url = process.env.SUMMARY_TEST_DATABASE_URL;
test("completed innings queue three grounded highlights and publish the AI result", { skip: !url }, async () => {
  const admin = postgres(url!, { max: 1, onnotice: () => {} });
  const schema = `krikbuzz_summary_test_${randomBytes(6).toString("hex")}`;
  const app = Fastify();
  let close: (() => Promise<void>) | undefined;
  let created = false;
  try {
    await admin`create schema ${admin(schema)}`;
    created = true;
    for (const table of ["matches", "balls", "ball_commentary", "predictions"]) {
      await admin`create table ${admin(schema)}.${admin(table)} (like public.${admin(table)} including all)`;
    }
    const migration = (await readFile(new URL("../drizzle/0011_lethal_hiroim.sql", import.meta.url), "utf8"))
      .replaceAll('"public"."matches"', `"${schema}"."matches"`);
    await admin.begin(async (tx) => {
      await tx`set local search_path to ${tx(schema)}, public`;
      for (const statement of migration.split("--> statement-breakpoint")) if (statement.trim()) await tx.unsafe(statement);
    });
    await admin`insert into ${admin(schema)}.matches (id, home_team, away_team) values ('summary-test', 'A', 'B')`;
    await admin`insert into ${admin(schema)}.balls
      (match_id, seq, innings, over_number, ball_in_over, batter, bowler, batter_runs, extras, total_runs, is_legal)
      select 'summary-test', i, 1, (i-1)/6+1, (i-1)%6+1, 'A', 'B', 1, 0, 1, true
      from generate_series(1,119) i`;
    const testUrl = new URL(url!);
    testUrl.searchParams.set("search_path", `${schema},public`);
    process.env.DATABASE_URL = testUrl.toString();
    const database = await import("../src/db/client.js");
    close = database.closeDatabase;
    const { persistBall } = await import("../src/balls/persist-ball.js");
    const { inningsSummaries } = await import("../src/db/schema.js");
    const { createSummaryWorker } = await import("../src/summary/worker.js");
    const { AiError } = await import("../src/ai/adapter.js");
    const { sql } = await import("drizzle-orm");
    const { createSimulatorLease } = await import("../src/balls/simulator-lease.js");
    const { subscribeToMatch } = await import("../src/balls/event-hub.js");
    const leaseA = createSimulatorLease(), leaseB = createSimulatorLease();
    assert.equal(await leaseA.acquire(), true);
    assert.equal(await leaseB.acquire(), false);
    await leaseA.release();
    assert.equal(await leaseB.acquire(), true);
    await leaseB.release();

    await persistBall("summary-test", { innings: 1, overNumber: 20, ballInOver: 6, batter: "A", bowler: "B",
      batterRuns: 4, extras: 0, extraType: null, totalRuns: 4, isLegal: true, isWicket: false, dismissedBatter: null });
    const [pending] = await database.db.select().from(inningsSummaries);
    assert.equal(pending.status, "pending");
    assert.equal(pending.highlights.length, 3);
    assert.match(pending.highlights[0], /123\/0.*20\.0/);
    assert.match(pending.highlights[1], /A.*123/);
    let notified = false;
    const unsubscribe = subscribeToMatch("summary-test", (event) => { if (event.type === "innings_summary_ready") notified = true; });
    const limited = createSummaryWorker(app.log, {
      config: { provider: "groq", model: "test", apiKey: "test", timeoutMs: 1000, maxAttempts: 1 },
      summarize: async () => { throw new AiError("rate_limited", 60000); },
    });
    assert.equal(await limited.processOne(), true);
    const [waiting] = await database.db.select().from(inningsSummaries);
    assert.equal(waiting.status, "pending");
    assert.equal(waiting.source, "fallback");
    assert.deepEqual(waiting.highlights, pending.highlights);
    assert.equal(await limited.processOne(), false);
    await database.db.update(inningsSummaries).set({ nextAttemptAt: sql`clock_timestamp()` });
    const worker = createSummaryWorker(app.log, {
      config: { provider: "groq", model: "test", apiKey: "test", timeoutMs: 1000, maxAttempts: 1 },
      summarize: async (options) => options.map((choices) => choices.at(-1)!),
    });
    assert.equal(await worker.processOne(), true);
    unsubscribe();
    const [ready] = await database.db.select().from(inningsSummaries);
    assert.equal(ready.source, "ai");
    assert.equal(ready.status, "ready");
    assert.equal(ready.highlights.length, 3);
    assert.equal(notified, true);
    assert.equal(await worker.processOne(), false);
  } finally {
    await close?.();
    if (created) await admin`drop schema ${admin(schema)} cascade`;
    await admin.end();
    await app.close();
  }
});
