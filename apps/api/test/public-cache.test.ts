import assert from "node:assert/strict";
import test from "node:test";
import { getPublicJson, invalidatePublicData } from "../../web/app/public-data-cache.js";

test("public cache deduplicates requests, isolates cancellation and invalidates", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => Response.json({ version: ++calls }));
  const url = "https://example.test/matches";
  const controller = new AbortController();
  const cancelled = getPublicJson(url, 10_000, controller.signal);
  const active = getPublicJson(url, 10_000);
  controller.abort();
  await assert.rejects(cancelled);
  assert.deepEqual(await active, { version: 1 });
  assert.deepEqual(await getPublicJson(url, 10_000), { version: 1 });
  invalidatePublicData(url);
  assert.deepEqual(await getPublicJson(url, 10_000), { version: 2 });
  assert.deepEqual(await getPublicJson(url, 10_000, undefined, true), { version: 3 });
  invalidatePublicData(url);
});
