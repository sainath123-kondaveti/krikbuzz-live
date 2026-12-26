import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import jwt from "@fastify/jwt";
import chatRoutes from "../src/routes/chat.js";
import { chatSubmissionSchema } from "../src/chat/types.js";
import { chatHistoryQuerySchema, decodeChatCursor } from "../src/chat/history.js";
import { publishChatMessage, subscribeToMatch, type MatchEvent } from "../src/balls/event-hub.js";

test("chat input is trimmed and rejects invalid or extra fields", () => {
  assert.deepEqual(chatSubmissionSchema.parse({ text: "  Great shot!  " }), { text: "Great shot!" });
  for (const input of [{ text: "  " }, { text: "x".repeat(501) }, { text: 1 }, { text: "Hi", userId: "spoof" }]) {
    assert.equal(chatSubmissionSchema.safeParse(input).success, false);
  }
});

test("history cursors preserve microseconds and are scoped to a match", () => {
  const cursor = {
    matchId: "demo",
    time: "2026-12-25T12:00:00.123456Z",
    id: "123e4567-e89b-42d3-a456-426614174000",
  };
  const encoded = Buffer.from(JSON.stringify(cursor)).toString("base64url");
  assert.deepEqual(decodeChatCursor(encoded, "demo"), cursor);
  assert.equal(decodeChatCursor(encoded, "other"), null);
  assert.equal(decodeChatCursor("invalid!", "demo"), null);
  assert.equal(chatHistoryQuerySchema.safeParse({ before: encoded, after: encoded }).success, false);
  assert.equal(chatHistoryQuerySchema.safeParse({ limit: "101" }).success, false);
});

test("chat requires a valid authenticated user", async () => {
  const app = Fastify();
  await app.register(jwt, { secret: "test-only-secret-with-at-least-32-characters" });
  await app.register(chatRoutes, { prefix: "/api" });
  try {
    const invalidSubject = app.jwt.sign({ sub: "not-a-uuid" });
    for (const authorization of [undefined, "Bearer invalid", `Bearer ${invalidSubject}`]) {
      const response = await app.inject({
        method: "POST",
        url: "/api/matches/demo/chat",
        headers: authorization ? { authorization } : {},
        payload: { text: "Hello" },
      });
      assert.equal(response.statusCode, 401);
    }
  } finally {
    await app.close();
  }
});

test("chat events reach only the matching room and survive a broken listener", () => {
  const received: MatchEvent[] = [];
  const other: MatchEvent[] = [];
  const unsubscribe = [
    subscribeToMatch("demo", () => { throw new Error("broken socket"); }),
    subscribeToMatch("demo", (event) => received.push(event)),
    subscribeToMatch("other", (event) => other.push(event)),
  ];
  const message = {
    id: "message-id", matchId: "demo", user: { id: "user-id", name: "Fan" },
    text: "Hello", createdAt: "2026-12-25T12:00:00.000Z",
  };
  try {
    publishChatMessage(message);
    assert.deepEqual(received, [{ type: "chat_message", matchId: "demo", message }]);
    assert.deepEqual(other, []);
  } finally {
    unsubscribe.forEach((stop) => stop());
  }
});
