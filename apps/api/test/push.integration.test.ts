import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import Fastify from "fastify";
import jwt from "@fastify/jwt";
import postgres from "postgres";
import { generateVAPIDKeys } from "web-push";

const testUrl = process.env.PUSH_TEST_DATABASE_URL;
test("wicket push subscriptions, queue and delivery", { skip: !testUrl }, async () => {
  const admin = postgres(testUrl!, { max: 1, onnotice: () => {} });
  const schema = `krikbuzz_push_test_${randomBytes(6).toString("hex")}`;
  const app = Fastify();
  let created = false;
  let closeDatabase: (() => Promise<void>) | undefined;
  const vapid = generateVAPIDKeys();
  process.env.VAPID_PUBLIC_KEY = vapid.publicKey;
  process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
  process.env.VAPID_SUBJECT = "mailto:test@example.com";
  try {
    await admin`create schema ${admin(schema)}`; created = true;
    for (const table of ["users", "matches", "balls", "ball_commentary", "predictions"]) {
      await admin`create table ${admin(schema)}.${admin(table)} (like public.${admin(table)} including all)`;
    }
    await admin`alter table ${admin(schema)}.ball_commentary add column if not exists source varchar(10)`;
    const migration = await readFile(new URL("../drizzle/0009_eminent_turbo.sql", import.meta.url), "utf8");
    await admin.begin(async (tx) => {
      await tx`set local search_path to ${tx(schema)}, public`;
      for (const statement of migration.replaceAll('"public".', `"${schema}".`).split("--> statement-breakpoint")) {
        if (statement.trim()) await tx.unsafe(statement);
      }
    });
    const url = new URL(testUrl!); url.searchParams.set("search_path", `${schema},public`);
    process.env.DATABASE_URL = url.toString();
    const database = await import("../src/db/client.js"); closeDatabase = database.closeDatabase;
    const { users, matches, wicketPushJobs, pushSubscriptions } = await import("../src/db/schema.js");
    const { persistBall } = await import("../src/balls/persist-ball.js");
    const { createWicketPushWorker } = await import("../src/push/worker.js");
    const { default: pushRoutes } = await import("../src/routes/push.js");
    const { eq } = await import("drizzle-orm");
    await database.db.insert(matches).values({ id: "demo", homeTeam: "A", awayTeam: "B" });
    const [user] = await database.db.insert(users).values({ name: "Fan", email: "fan@example.test", passwordHash: "test" }).returning();
    await app.register(jwt, { secret: "test-only-secret-at-least-32-characters" });
    await app.register(pushRoutes, { prefix: "/api" });
    const headers = { authorization: `Bearer ${app.jwt.sign({ sub: user.id })}` };
    const browser = generateVAPIDKeys();
    const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/test", keys: {
      p256dh: browser.publicKey, auth: randomBytes(16).toString("base64url"),
    } };
    const post = (action: string, payload: unknown, auth = true) => app.inject({ method: "POST",
      url: `/api/matches/demo/push/${action}`, headers: auth ? headers : {}, payload });
    assert.equal((await post("subscribe", sub, false)).statusCode, 401);
    assert.equal((await post("subscribe", { ...sub, endpoint: "https://127.0.0.1/private" })).statusCode, 400);
    assert.equal((await post("subscribe", sub)).statusCode, 200);
    assert.equal((await post("status", { endpoint: sub.endpoint })).json().subscribed, true);
    const delivery = { innings: 1, overNumber: 1, ballInOver: 1, batter: "A", bowler: "B", batterRuns: 0,
      extras: 0, extraType: null, totalRuns: 0, isLegal: true, isWicket: true, dismissedBatter: "A" };
    await persistBall("demo", delivery);
    assert.equal((await database.db.select().from(wicketPushJobs)).length, 1);
    const sent: string[] = [];
    const worker = createWicketPushWorker(app.log, { send: async (_sub, payload) => { sent.push(payload); } });
    assert.equal(await worker.processOne(), true);
    assert.match(sent[0], /Wicket/);
    assert.equal((await database.db.select().from(wicketPushJobs))[0].status, "sent");
    await persistBall("demo", { ...delivery, ballInOver: 2, dismissedBatter: "C" });
    const gone = createWicketPushWorker(app.log, { send: async () => { throw { statusCode: 410 }; } });
    assert.equal(await gone.processOne(), true);
    assert.equal((await database.db.select().from(pushSubscriptions)).length, 0);
    assert.equal((await post("status", { endpoint: sub.endpoint })).json().subscribed, false);
    assert.equal((await database.db.select().from(wicketPushJobs).where(eq(wicketPushJobs.status, "pending"))).length, 0);
  } finally {
    await app.close(); await closeDatabase?.();
    if (created) await admin`drop schema ${admin(schema)} cascade`;
    await admin.end();
  }
});
