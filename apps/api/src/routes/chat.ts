import { eq } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { AiError, createAiAdapter } from "../ai/adapter.js";
import type { AiQuota } from "../ai/quota.js";
import { getAuthenticatedUser } from "../auth/require-user.js";
import { publishChatMessage } from "../balls/event-hub.js";
import { chatHistoryQuerySchema, decodeChatCursor, getChatHistory } from "../chat/history.js";
import { saveApprovedMessage } from "../chat/submit.js";
import { reserveChatAttempt } from "../chat/rate-limit.js";
import { chatSubmissionSchema } from "../chat/types.js";
import { db } from "../db/client.js";
import { matches } from "../db/schema.js";

const paramsSchema = z.object({ id: z.string().trim().min(1).max(100) });

type ChatRouteOptions = { moderate?: (text: string) => Promise<{ allowed: boolean }>; quota?: AiQuota };

const chatRoutes: FastifyPluginAsync<ChatRouteOptions> = async (app, options) => {
  const ai = createAiAdapter({
    quota: options.quota,
    log: (entry) => app.log.info({ ...entry }, "AI request"),
  });

  app.get<{ Params: { id: string } }>("/matches/:id/chat", async (request, reply) => {
    const params = paramsSchema.safeParse(request.params);
    const query = chatHistoryQuerySchema.safeParse(request.query);
    if (!params.success || !query.success) {
      return reply.code(400).send({ error: "INVALID_CHAT_HISTORY_QUERY" });
    }

    const { before, after, limit = 50 } = query.data;
    const rawCursor = before ?? (after === "start" ? undefined : after);
    const cursor = rawCursor ? decodeChatCursor(rawCursor, params.data.id) : null;
    if (rawCursor && !cursor) {
      return reply.code(400).send({ error: "INVALID_CHAT_CURSOR" });
    }

    const [match] = await db.select({ id: matches.id }).from(matches)
      .where(eq(matches.id, params.data.id)).limit(1);
    if (!match) {
      return reply.code(404).send({ error: "MATCH_NOT_FOUND", message: "Match not found." });
    }

    const history = await getChatHistory({
      matchId: match.id,
      limit,
      direction: after !== undefined ? "newer" : "older",
      cursor,
    });
    return reply.send(history);
  });

  app.post<{ Params: { id: string } }>("/matches/:id/chat", { bodyLimit: 2_048 }, async (request, reply) => {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return reply.code(401).send({ error: "UNAUTHORIZED", message: "Sign in to chat." });
    }

    const params = paramsSchema.safeParse(request.params);
    const body = chatSubmissionSchema.safeParse(request.body);
    if (!params.success || !body.success) {
      return reply.code(400).send({
        error: "INVALID_CHAT",
        message: "Provide a match ID and a message of 1 to 500 characters.",
      });
    }

    const [match] = await db
      .select({ id: matches.id })
      .from(matches)
      .where(eq(matches.id, params.data.id))
      .limit(1);

    if (!match) {
      return reply.code(404).send({ error: "MATCH_NOT_FOUND", message: "Match not found." });
    }

    const reservation = await reserveChatAttempt(user.id);
    if (reservation.kind === "not_found") {
      return reply.code(401).send({ error: "UNAUTHORIZED", message: "Sign in to chat." });
    }
    if (reservation.kind === "rate_limited") {
      return reply.header("Retry-After", reservation.retryAfter).code(429).send({
        error: "CHAT_RATE_LIMITED", message: "You can send five messages every ten seconds.",
        retryAfter: reservation.retryAfter,
      });
    }

    let decision: { allowed: boolean };
    try {
      decision = await (options.moderate ?? ai.moderate)(body.data.text);
    } catch (error) {
      if (error instanceof AiError && error.kind === "rate_limited" && error.retryAfterMs) {
        reply.header("Retry-After", Math.ceil(error.retryAfterMs / 1000));
      }
      return reply.code(503).send({
        error: "MODERATION_UNAVAILABLE",
        message: "Chat moderation is temporarily unavailable. Please try again.",
      });
    }

    if (!decision.allowed) {
      return reply.code(422).send({
        error: "CHAT_REJECTED",
        message: "This message violates the chat guidelines.",
      });
    }

    const result = await saveApprovedMessage({
      matchId: match.id,
      userId: user.id,
      text: body.data.text,
    });

    if (result.kind === "not_found") {
      return reply.code(404).send({ error: "CHAT_TARGET_NOT_FOUND", message: "Chat target not found." });
    }
    if (result.kind === "rate_limited") {
      return reply.header("Retry-After", result.retryAfter).code(429).send({
        error: "CHAT_RATE_LIMITED",
        message: "You can send five messages every ten seconds.",
        retryAfter: result.retryAfter,
      });
    }

    // The transaction has committed before subscribers are notified.
    publishChatMessage(result.message);
    return reply.code(201).send({ message: result.message });
  });
};

export default chatRoutes;
