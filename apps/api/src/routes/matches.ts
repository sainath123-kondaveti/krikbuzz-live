import { and, asc, eq, gt } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { getAuthenticatedUser } from "../auth/require-user.js";
import type { DemoSimulator } from "../balls/demo-simulator.js";
import { calculateInningsScore } from "../balls/scoring.js";
import type { Ball } from "../balls/types.js";
import { db } from "../db/client.js";
import { balls, matches } from "../db/schema.js";

const matchParamsSchema = z.object({
  id: z.string().trim().min(1).max(100),
});

const nonNegativeIntegerQuery = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .refine(Number.isSafeInteger);

const ballsQuerySchema = z.object({
  since: nonNegativeIntegerQuery.optional(),
  limit: nonNegativeIntegerQuery.optional(),
});

type MatchRouteOptions = {
  simulator: DemoSimulator;
};

const matchesRoutes: FastifyPluginAsync<MatchRouteOptions> = async (app, options) => {
  app.get("/matches", async () => {
    return db
      .select({
        id: matches.id,
        homeTeam: matches.homeTeam,
        awayTeam: matches.awayTeam,
        status: matches.status,
      })
      .from(matches)
      .orderBy(asc(matches.id));
  });

  app.get<{ Params: { id: string } }>("/matches/:id/balls", async (request, reply) => {
    const params = matchParamsSchema.safeParse(request.params);

    if (!params.success) {
      return reply.code(400).send({ error: "Invalid match ID." });
    }

    const query = ballsQuerySchema.safeParse(request.query);

    if (!query.success) {
      return reply.code(400).send({
        error: "Invalid query parameters.",
        details: query.error.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        })),
      });
    }

    const since = query.data.since ?? 0;
    const limit = query.data.limit ?? 500;

    if (limit < 1 || limit > 1_000) {
      return reply.code(400).send({ error: "limit must be between 1 and 1000." });
    }

    const [match] = await db
      .select({ id: matches.id })
      .from(matches)
      .where(eq(matches.id, params.data.id))
      .limit(1);

    if (!match) {
      return reply.code(404).send({ error: "Match not found." });
    }

    const rows = await db
      .select()
      .from(balls)
      .where(and(eq(balls.matchId, params.data.id), gt(balls.seq, since)))
      .orderBy(asc(balls.seq))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;

    return reply.code(200).send({
      balls: page,
      nextSince: hasMore ? (page.at(-1)?.seq ?? null) : null,
    });
  });

  app.get<{ Params: { id: string } }>("/matches/:id/score", async (request, reply) => {
    const params = matchParamsSchema.safeParse(request.params);

    if (!params.success) {
      return reply.code(400).send({ error: "Invalid match ID." });
    }

    const [match] = await db
      .select({ id: matches.id })
      .from(matches)
      .where(eq(matches.id, params.data.id))
      .limit(1);

    if (!match) {
      return reply.code(404).send({ error: "Match not found." });
    }

    const rows = await db
      .select()
      .from(balls)
      .where(eq(balls.matchId, params.data.id))
      .orderBy(asc(balls.seq));

    const history = rows.map(
      (row): Ball => ({ ...row, extraType: row.extraType as Ball["extraType"] }),
    );

    return reply.code(200).send({ score: calculateInningsScore(history) });
  });

  app.post<{ Params: { id: string } }>("/matches/:id/simulate", async (request, reply) => {
    const params = matchParamsSchema.safeParse(request.params);

    if (!params.success) {
      return reply.code(400).send({ error: "Invalid match ID." });
    }

    if (request.body !== undefined) {
      return reply.code(400).send({ error: "This endpoint does not accept a request body." });
    }

    const user = await getAuthenticatedUser(request);

    if (!user) {
      return reply.code(401).send({ error: "Unauthorized" });
    }

    if (user.role !== "admin") {
      return reply.code(403).send({ error: "Admin access is required." });
    }

    const ball = await options.simulator.simulateOnce(params.data.id);

    if (!ball) {
      return reply.code(404).send({ error: "Match not found." });
    }

    return reply.code(201).send({ ball });
  });
};

export default matchesRoutes;
