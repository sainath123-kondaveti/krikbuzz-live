import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import postgres from "postgres";

const testUrl = process.env.AI_QUOTA_TEST_DATABASE_URL;

test("Groq quota is shared, reserves interactive capacity and honors cooldown", { skip: !testUrl }, async () => {
  const admin = postgres(testUrl!, { max: 1, onnotice: () => {} });
  const schema = `krikbuzz_quota_test_${randomBytes(6).toString("hex")}`;
  let created = false;
  let closeDatabase: (() => Promise<void>) | undefined;
  try {
    await admin`create schema ${admin(schema)}`;
    created = true;
    const migration = await readFile(new URL("../drizzle/0010_ai_quota.sql", import.meta.url), "utf8");
    await admin.begin(async (tx) => {
      await tx`set local search_path to ${tx(schema)}, public`;
      await tx.unsafe(migration);
    });
    const url = new URL(testUrl!);
    url.searchParams.set("search_path", `${schema},public`);
    process.env.DATABASE_URL = url.toString();
    const database = await import("../src/db/client.js");
    closeDatabase = database.closeDatabase;
    const { createGroqQuota } = await import("../src/ai/quota-store.js");
    const limits = { day: 4, minute: 4, commentaryDay: 2, commentaryMinute: 2 };
    const a = createGroqQuota("test", limits);
    const b = createGroqQuota("test", limits);
    const commentary = await Promise.all(Array.from({ length: 5 }, (_, i) =>
      (i % 2 ? a : b).reserve("commentary")));
    assert.equal(commentary.filter((r) => r.allowed).length, 2);
    assert.equal((await a.reserve("moderation")).allowed, true);
    assert.equal((await b.reserve("intent")).allowed, true);
    assert.equal((await a.reserve("moderation")).allowed, false);
    await b.defer(120_000);
    const blocked = await a.reserve("moderation");
    assert.equal(blocked.allowed, false);
    if (!blocked.allowed) assert.ok(blocked.retryAfterMs > 100_000);
  } finally {
    await closeDatabase?.();
    if (created) await admin`drop schema ${admin(schema)} cascade`;
    await admin.end();
  }
});
