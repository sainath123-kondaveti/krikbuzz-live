import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";

test("service worker saves public scorecards, displays wickets and serves offline navigation", async () => {
  const source = await readFile(new URL("../../web/public/sw.js", import.meta.url), "utf8");
  const handlers = new Map<string, (event: Record<string, unknown>) => void>();
  const saved = new Map<string, Response>();
  const notifications: unknown[] = [];
  const offline = new Response("offline page");
  const self = {
    location: { origin: "https://example.test" },
    addEventListener: (name: string, handler: (event: Record<string, unknown>) => void) => handlers.set(name, handler),
    registration: { showNotification: async (...args: unknown[]) => { notifications.push(args); } },
  };
  const caches = {
    open: async () => ({ put: async (key: string, value: Response) => { saved.set(key, value); } }),
    match: async () => offline,
  };
  runInNewContext(source, { self, caches, URL, Response, fetch: async () => { throw new Error("offline"); } });
  let pending: Promise<unknown> = Promise.resolve();
  handlers.get("message")!({ data: { type: "scorecard_snapshot", matchId: "demo", snapshot: { score: { runs: 12 } } },
    waitUntil: (promise: Promise<unknown>) => { pending = promise; } });
  await pending;
  assert.equal((await saved.get("/offline-data/demo")!.json()).score.runs, 12);
  handlers.get("push")!({ data: { json: () => ({ body: "A batter is out" }) },
    waitUntil: (promise: Promise<unknown>) => { pending = promise; } });
  await pending;
  assert.equal(notifications.length, 1);
  handlers.get("fetch")!({ request: { url: "https://example.test/", method: "GET", mode: "navigate" },
    respondWith: (promise: Promise<unknown>) => { pending = promise; } });
  assert.equal(await pending, offline);
});
