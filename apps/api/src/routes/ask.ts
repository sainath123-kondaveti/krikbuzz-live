import { eq } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { createAiAdapter } from "../ai/adapter.js";
import type { AiQuota } from "../ai/quota.js";
import { getGroundedAnswer } from "../ask/answers.js";
import { supportedQuestionIntent } from "../ask/intent.js";
import { createAskRateLimiter } from "../ask/rate-limit.js";
import { db } from "../db/client.js";
import { matches } from "../db/schema.js";

const paramsSchema = z.object({ id: z.string().trim().min(1).max(100) });
const questionSchema = z.object({ question: z.string().trim().min(1).max(300) }).strict();

type AskRouteOptions = { interpretQuestion?: ReturnType<typeof createAiAdapter>["interpretQuestion"]; quota?: AiQuota };

const askRoutes: FastifyPluginAsync<AskRouteOptions> = async (app, options) => {
  const limit = createAskRateLimiter();
  const ai = createAiAdapter({ quota: options.quota, log: (entry) => app.log.info({ ...entry }, "AI request") });

  app.post<{ Params: { id: string } }>("/matches/:id/ask", { bodyLimit: 2_048 }, async (request, reply) => {
    const rate = limit(request.ip);
    if (!rate.allowed) {
      return reply.header("Retry-After", rate.retryAfter).code(429).send({
        error: "ASK_RATE_LIMITED", message: "Too many questions. Please try again later.",
      });
    }

    const params = paramsSchema.safeParse(request.params);
    const body = questionSchema.safeParse(request.body);
    if (!params.success || !body.success) {
      return reply.code(400).send({
        error: "INVALID_QUESTION", message: "Provide a question of 1 to 300 characters.",
      });
    }

    const [match] = await db.select({
      id: matches.id, homeTeam: matches.homeTeam, awayTeam: matches.awayTeam,
    }).from(matches).where(eq(matches.id, params.data.id)).limit(1);
    if (!match) {
      return reply.code(404).send({ error: "MATCH_NOT_FOUND", message: "Match not found." });
    }

    const supported = supportedQuestionIntent(body.data.question);
    let intent: Awaited<ReturnType<typeof ai.interpretQuestion>>["intent"] = "unsupported";
    if (supported) {
      // The model may interpret the question, but only the independently
      // recognized intent can select a database query. A provider outage still
      // permits these narrowly supported, grounded answers.
      try {
        const result = await (options.interpretQuestion ?? ai.interpretQuestion)(body.data.question, {
          homeTeam: match.homeTeam, awayTeam: match.awayTeam,
        });
        intent = result.intent === supported ? result.intent : supported;
      } catch {
        intent = supported;
      }
    }

    const result = await getGroundedAnswer(match.id, intent);
    if (!result) {
      return reply.code(404).send({ error: "MATCH_NOT_FOUND", message: "Match not found." });
    }
    app.log.info({ matchId: match.id, intent, snapshotSeq: result.snapshotSeq }, "Match question answered");
    return reply.send({ answer: result.answer });
  });
};

export default askRoutes;
