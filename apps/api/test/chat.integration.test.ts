import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import test from "node:test";
import Fastify from "fastify";
import jwt from "@fastify/jwt";
import websocket from "@fastify/websocket";
import postgres from "postgres";

const testUrl = process.env.CHAT_TEST_DATABASE_URL;
test("chat moderates, limits concurrent attempts, persists and broadcasts", { skip: !testUrl }, async () => {
  const admin = postgres(testUrl!, { max: 1, onnotice: () => {} });
  const schema = `krikbuzz_chat_test_${randomBytes(6).toString("hex")}`;
  const app = Fastify();
  let created = false;
  let closeDatabase: (() => Promise<void>) | undefined;
  try {
    await admin`create schema ${admin(schema)}`;
    created = true;
    for (const table of ["users", "matches", "balls", "chat_messages", "ball_commentary"]) {
      await admin`create table ${admin(schema)}.${admin(table)} (like public.${admin(table)} including all)`;
    }
    await admin`alter table ${admin(schema)}.ball_commentary add column if not exists source varchar(10)`;
    const migration = await readFile(new URL("../drizzle/0007_large_rocket_raccoon.sql", import.meta.url), "utf8");
    await admin.begin(async (tx) => {
      await tx`set local search_path to ${tx(schema)}, public`;
      for (const statement of migration.replaceAll('"public".', `"${schema}".`).split("--> statement-breakpoint")) {
        if (statement.trim()) await tx.unsafe(statement);
      }
    });
    const url = new URL(testUrl!);
    url.searchParams.set("search_path", `${schema},public`);
    process.env.DATABASE_URL = url.toString();
    const database = await import("../src/db/client.js");
    closeDatabase = database.closeDatabase;
    const { users, matches, chatMessages } = await import("../src/db/schema.js");
    const { default: chatRoutes } = await import("../src/routes/chat.js");
    const { default: liveRoutes } = await import("../src/routes/live.js");
    const { subscribeToMatch } = await import("../src/balls/event-hub.js");
    const { eq } = await import("drizzle-orm");
    await database.db.insert(matches).values([{ id: "demo", homeTeam: "A", awayTeam: "B" },
      { id: "other", homeTeam: "C", awayTeam: "D" }]);
    const fans = await database.db.insert(users).values(["a", "b", "c"].map((name) => ({
      name, email: `${name}@example.test`, passwordHash: "test-only",
    }))).returning({ id: users.id });
    let moderationCalls = 0;
    await app.register(jwt, { secret: "test-only-secret-at-least-32-characters" });
    await app.register(websocket);
    await app.register(liveRoutes);
    await app.register(chatRoutes, { prefix: "/api", moderate: async (text) => {
      moderationCalls++;
      if (text === "unavailable") throw new Error("provider down");
      return { allowed: text !== "blocked" };
    } });
    const address = await app.listen({ host: "127.0.0.1", port: 0 });
    const socket = new WebSocket(`${address.replace("http:", "ws:")}/ws?matchId=demo&since=0`);
    const socketMessages: string[] = [];
    let receivedAll: (() => void) | undefined;
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (message.type === "chat_message") {
        socketMessages.push(message.message.id);
        if (socketMessages.length === 5) receivedAll?.();
      }
    });
    await once(socket, "open", { signal: AbortSignal.timeout(5_000) });
    const events: string[] = [];
    const otherEvents: string[] = [];
    const stop = subscribeToMatch("demo", (event) => { if (event.type === "chat_message") events.push(event.message.id); });
    const stopOther = subscribeToMatch("other", (event) => { if (event.type === "chat_message") otherEvents.push(event.message.id); });
    try {
      const send = (fan: number, text: string) => app.inject({ method: "POST", url: "/api/matches/demo/chat",
        headers: { authorization: `Bearer ${app.jwt.sign({ sub: fans[fan].id })}` }, payload: { text } });
      const responses = await Promise.all(Array.from({ length: 7 }, (_, i) => send(0, `message ${i}`)));
      assert.equal(responses.filter((r) => r.statusCode === 201).length, 5);
      assert.equal(responses.filter((r) => r.statusCode === 429).length, 2);
      assert.ok(responses.filter((r) => r.statusCode === 429).every((r) => Number(r.headers["retry-after"]) >= 1));
      assert.equal(moderationCalls, 5);
      const otherRoom = await app.inject({ method: "POST", url: "/api/matches/other/chat",
        headers: { authorization: `Bearer ${app.jwt.sign({ sub: fans[0].id })}` }, payload: { text: "another room" } });
      assert.equal(otherRoom.statusCode, 429);
      assert.equal(moderationCalls, 5);
      assert.equal(events.length, 5);
      assert.equal(new Set(events).size, 5);
      assert.deepEqual(otherEvents, []);
      if (socketMessages.length < 5) {
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error("WebSocket chat delivery timed out")), 5_000);
          receivedAll = () => { clearTimeout(timeout); resolve(); };
        });
      }
      assert.deepEqual([...socketMessages].sort(), [...events].sort());
      assert.equal((await send(1, "blocked")).statusCode, 422);
      assert.equal((await send(2, "unavailable")).statusCode, 503);
      const stored = await database.db.select().from(chatMessages).where(eq(chatMessages.matchId, "demo"));
      assert.equal(stored.length, 5);
      const page = await app.inject({ method: "GET", url: "/api/matches/demo/chat?limit=2" });
      assert.equal(page.json().messages.length, 2);
      assert.equal(page.json().hasMore, true);
      assert.ok(!("email" in page.json().messages[0].user));
      const older = await app.inject({ method: "GET", url: `/api/matches/demo/chat?limit=2&before=${page.json().nextCursor}` });
      assert.equal(older.json().messages.length, 2);
      assert.notEqual(older.json().messages[0].id, page.json().messages[0].id);
      const recovered = await app.inject({ method: "GET", url: `/api/matches/demo/chat?after=${older.json().latestCursor}` });
      assert.ok(recovered.json().messages.length > 0);
      const { chatModerationAttempts } = await import("../src/db/schema.js");
      const { sql } = await import("drizzle-orm");
      await database.db.update(chatModerationAttempts).set({ createdAt: sql`clock_timestamp() - interval '11 seconds'` });
      await database.db.update(chatMessages).set({ createdAt: sql`clock_timestamp() - interval '11 seconds'` });
      assert.equal((await send(0, "after cooldown")).statusCode, 201);
    } finally { stop(); stopOther(); socket.close(); }
  } finally {
    await app.close();
    await closeDatabase?.();
    if (created) await admin`drop schema ${admin(schema)} cascade`;
    await admin.end();
  }
});
