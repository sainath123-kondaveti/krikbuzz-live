import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { AiError, createAiAdapter } from "../src/ai/adapter.js";

const config = {
  provider: "openai" as const,
  apiKey: "test-key",
  model: "test-model",
  timeoutMs: 1_000,
  maxAttempts: 3,
};

function completed(value: unknown) {
  return Response.json({
    status: "completed",
    output: [{
      type: "message",
      content: [{ type: "output_text", text: JSON.stringify(value) }],
    }],
  });
}

function adapterWith(fetcher: typeof fetch) {
  return createAiAdapter({ config, fetcher, log: () => {} });
}

test("moderation sends structured requests and parses the decision", async () => {
  const fetcher: typeof fetch = async (url, init) => {
    assert.equal(url, "https://api.openai.com/v1/responses");
    const body = JSON.parse(String(init?.body));
    assert.equal(body.text.format.strict, true);
    assert.deepEqual(JSON.parse(body.input), { text: "Great boundary!" });
    return completed({ allowed: true });
  };
  assert.deepEqual(await adapterWith(fetcher).moderate("Great boundary!"), { allowed: true });
});

test("commentary and intent validate structured results", async () => {
  const adapter = adapterWith(async () => completed({ intent: "current_score" }));
  assert.deepEqual(await adapter.interpretQuestion("What is the score?"), { intent: "current_score" });
  const invalid = adapterWith(async () => completed({ intent: "invented" }));
  await assert.rejects(invalid.interpretQuestion("Hello"), (error: unknown) =>
    error instanceof AiError && error.kind === "invalid_response");
  const ball = {
    batter: "Batter A", bowler: "Bowler B", batterRuns: 4, extras: 0,
    extraType: null, totalRuns: 4, isLegal: true, isWicket: false, dismissedBatter: null,
  };
  assert.deepEqual(await adapterWith(async () => completed({ text: "Four runs." })).commentate(ball),
    { text: "Four runs." });
  await assert.rejects(adapterWith(async () => completed({ text: "Six runs!" })).commentate(ball),
    (error: unknown) => error instanceof AiError && error.kind === "invalid_response");
  await assert.rejects(adapterWith(async () => completed({ text: "x".repeat(201) })).commentate(ball),
    (error: unknown) => error instanceof AiError && error.kind === "invalid_response");
});

test("refusals, incomplete responses, and provider errors fail closed", async () => {
  for (const response of [
    Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "refusal" }] }] }),
    Response.json({ status: "incomplete", output: [] }),
    completed({ allowed: "yes" }),
    new Response("bad json"),
  ]) {
    await assert.rejects(adapterWith(async () => response).moderate("Hello"),
      (error: unknown) => error instanceof AiError && error.kind === "invalid_response");
  }
  await assert.rejects(adapterWith(async () => new Response("", { status: 429 })).moderate("Hello"),
    (error: unknown) => error instanceof AiError && error.kind === "provider");
});

test("missing credentials do not send a request", async () => {
  const adapter = createAiAdapter({
    config: { ...config, apiKey: "" },
    fetcher: async () => { throw new Error("Unexpected request"); },
    log: () => {},
  });
  await assert.rejects(adapter.moderate("Hello"),
    (error: unknown) => error instanceof AiError && error.kind === "configuration");
});

test("Groq uses strict structured output and validates moderation", async () => {
  const adapter = createAiAdapter({
    config: { ...config, provider: "groq", model: "openai/gpt-oss-20b" },
    fetcher: async (url, init) => {
      assert.equal(url, "https://api.groq.com/openai/v1/chat/completions");
      const body = JSON.parse(String(init?.body));
      assert.equal(body.response_format.json_schema.strict, true);
      assert.deepEqual(JSON.parse(body.messages[1].content), { text: "Great boundary!" });
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: '{"allowed":true}' } }] });
    },
    log: () => {},
  });
  assert.deepEqual(await adapter.moderate("Great boundary!"), { allowed: true });
});

test("Groq incomplete and invalid decisions fail closed", async () => {
  for (const choice of [
    { finish_reason: "length", message: { content: '{"allowed":true}' } },
    { finish_reason: "stop", message: { content: '{"allowed":"yes"}' } },
    { finish_reason: "stop", message: { content: null } },
  ]) {
    const adapter = createAiAdapter({
      config: { ...config, provider: "groq" },
      fetcher: async () => Response.json({ choices: [choice] }),
      log: () => {},
    });
    await assert.rejects(adapter.moderate("Hello"),
      (error: unknown) => error instanceof AiError && error.kind === "invalid_response");
  }
});

test("provider failures log status without exposing credentials or content", async () => {
  const entries: unknown[] = [];
  const adapter = createAiAdapter({
    config: { ...config, provider: "groq" },
    fetcher: async () => new Response("private provider response", { status: 401 }),
    log: (entry) => entries.push(entry),
  });
  await assert.rejects(adapter.moderate("private chat text"));
  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0], {
    operation: "moderation", outcome: "failure",
    latencyMs: (entries[0] as { latencyMs: number }).latencyMs,
    provider: "groq", httpStatus: 401, failureKind: "provider",
  });
});

test("a slow provider is cancelled at the timeout", async () => {
  const adapter = createAiAdapter({
    config: { ...config, timeoutMs: 100 },
    fetcher: async (_url, init) => {
      await delay(1_000, undefined, { signal: init?.signal ?? undefined });
      return completed({ allowed: true });
    },
    log: () => {},
  });
  await assert.rejects(adapter.moderate("Hello"),
    (error: unknown) => error instanceof AiError && error.kind === "timeout");
});
