import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import postgres from "postgres";

const testUrl = process.env.BALLS_TEST_DATABASE_URL;

test("ball history returns all missed deliveries unless a limit is requested", { skip: !testUrl }, async () => {
  const admin = postgres(testUrl!, { max: 1, onnotice: () => {} });
  const schema = `krikbuzz_balls_test_${randomBytes(6).toString("hex")}`;
  const app = Fastify();
  let created = false;
  let closeDatabase: (() => Promise<void>) | undefined;
  try {
    await admin`create schema ${admin(schema)}`;
    created = true;
    for (const table of ["matches", "balls", "ball_commentary"]) {
      await admin`create table ${admin(schema)}.${admin(table)} (like public.${admin(table)} including all)`;
    }
    await admin`insert into ${admin(schema)}.matches (id, home_team, away_team) values ('demo', 'A', 'B')`;
    await admin`insert into ${admin(schema)}.balls
      (match_id, seq, innings, over_number, ball_in_over, batter, bowler, is_legal)
      select 'demo', n, 1 + (n - 1) / 120, 1 + ((n - 1) % 120) / 6,
        1 + (n - 1) % 6, 'A', 'B', true from generate_series(1, 1005) n`;

    const url = new URL(testUrl!);
    url.searchParams.set("search_path", `${schema},public`);
    process.env.DATABASE_URL = url.toString();
    const database = await import("../src/db/client.js");
    closeDatabase = database.closeDatabase;
    const { default: matchesRoutes } = await import("../src/routes/matches.js");
    await app.register(matchesRoutes, {
      prefix: "/api",
      simulator: { start() {}, async stop() {}, async simulateOnce() { return null; } },
    });
    const get = (query: string) => app.inject({ method: "GET", url: `/api/matches/demo/balls?${query}` });

    const all = await get("since=0");
    assert.equal(all.statusCode, 200);
    const full = all.json();
    assert.equal(full.balls.length, 1005);
    assert.deepEqual(full.balls.map((ball: { seq: number }) => ball.seq),
      Array.from({ length: 1005 }, (_, index) => index + 1));
    assert.equal(full.nextSince, null);
    assert.equal((await get("since=500")).json().balls.length, 505);
    assert.equal((await get("since=1005")).json().balls.length, 0);
    assert.equal((await get("")).json().balls.length, 1005);

    const page = (await get("since=500&limit=3")).json();
    assert.deepEqual(page.balls.map((ball: { seq: number }) => ball.seq), [501, 502, 503]);
    assert.equal(page.nextSince, 503);
    assert.equal((await get("since=1003&limit=3")).json().nextSince, null);
    assert.equal((await get("limit=0")).statusCode, 400);
    assert.equal((await get("limit=1001")).statusCode, 400);
    assert.equal((await get("since=invalid")).statusCode, 400);
    assert.equal((await app.inject("/api/matches/missing/balls")).statusCode, 404);

    const { persistBall } = await import("../src/balls/persist-ball.js");
    await admin`insert into ${admin(schema)}.matches (id, home_team, away_team) values ('race', 'A', 'B')`;
    const delivery = {
      innings: 1, overNumber: 1, ballInOver: 1, batter: "A", bowler: "B",
      batterRuns: 0, extras: 0, extraType: null, totalRuns: 0, isLegal: true,
      isWicket: false, dismissedBatter: null,
    };
    const competing = await Promise.all([
      persistBall("race", delivery, 0), persistBall("race", delivery, 0),
    ]);
    assert.equal(competing.filter(Boolean).length, 1);
  } finally {
    await app.close();
    await closeDatabase?.();
    if (created) await admin`drop schema ${admin(schema)} cascade`;
    await admin.end();
  }
});
