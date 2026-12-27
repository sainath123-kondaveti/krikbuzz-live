import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import { createRedisMatchBus, parseBusMessage } from "../src/balls/redis-bus.js";
import type { MatchEvent } from "../src/balls/event-hub.js";

const url = process.env.REDIS_TEST_URL;
test("two Redis instances fan out events without echoing their own messages", { skip: !url }, async () => {
  const app = Fastify();
  const a: MatchEvent[] = [], b: MatchEvent[] = [];
  const first = createRedisMatchBus(url!, app.log, (event) => a.push(event), () => {});
  const second = createRedisMatchBus(url!, app.log, (event) => b.push(event), () => {});
  const matchId = randomUUID();
  const event = { type: "innings_summary_ready", matchId, innings: 2 } as const;
  try {
    await first.start();
    await second.start();
    first.publish(event);
    const deadline = Date.now() + 5000;
    while (!b.length && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(b, [event]);
    assert.deepEqual(a, []);
    assert.equal(parseBusMessage('{"bad":true}', randomUUID()), null);
  } finally {
    await Promise.all([first.stop(), second.stop()]);
    await app.close();
  }
});
