import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { getAuthenticatedUser } from "../auth/require-user.js";
import { db } from "../db/client.js";
import { matches, predictions, users } from "../db/schema.js";
import { getPredictionTarget } from "../predictions/history.js";
import { predictionBuckets } from "../predictions/rules.js";

const predictionParamsSchema = z.object({
  id: z.string().trim().min(1).max(100),
});

const positiveSafeInteger = z
  .number()
  .int()
  .positive()
  .refine(Number.isSafeInteger, "Must be a safe integer");

const submitPredictionSchema = z
  .object({
    innings: positiveSafeInteger,
    over: positiveSafeInteger,
    bucket: z.enum(predictionBuckets),
  })
  .strict();

const positiveIntegerQuery = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .refine((value) => Number.isSafeInteger(value) && value > 0);

const myPredictionQuerySchema = z.object({
  innings: positiveIntegerQuery,
  over: positiveIntegerQuery,
});

const predictionFields = {
  id: predictions.id,
  matchId: predictions.matchId,
  innings: predictions.innings,
  over: predictions.overNumber,
  bucket: predictions.bucket,
  status: predictions.status,
  actualRuns: predictions.actualRuns,
  actualBucket: predictions.actualBucket,
  points: predictions.points,
  scoredAt: predictions.scoredAt,
};

const predictionsRoutes: FastifyPluginAsync = async (app) => {
  app.get<{ Params: { id: string } }>(
    "/matches/:id/predictions/target",
    async (request, reply) => {
      const params = predictionParamsSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({
          error: "INVALID_MATCH_ID",
          message: "Invalid match ID.",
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

      const target = await getPredictionTarget(db, params.data.id);
      return reply.code(200).send({ target });
    },
  );

  app.get<{ Params: { id: string } }>(
    "/matches/:id/leaderboard",
    async (request, reply) => {
      const params = predictionParamsSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({
          error: "INVALID_MATCH_ID",
          message: "Invalid match ID.",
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

      const pointsTotal = sql<number>`coalesce(sum(${predictions.points}), 0)::int`;
      const scoredCount = sql<number>`count(${predictions.id})::int`;
      const correctCount = sql<number>`count(*) filter (where ${predictions.bucket} = ${predictions.actualBucket})::int`;

      const rows = await db
        .select({
          userId: users.id,
          name: users.name,
          points: pointsTotal,
          predictionsScored: scoredCount,
          correctBuckets: correctCount,
        })
        .from(predictions)
        .innerJoin(users, eq(predictions.userId, users.id))
        .where(
          and(
            eq(predictions.matchId, params.data.id),
            eq(predictions.status, "scored"),
          ),
        )
        .groupBy(users.id, users.name)
        .orderBy(desc(pointsTotal), desc(correctCount), asc(users.name), asc(users.id));

      let previousPoints: number | undefined;
      let currentRank = 0;
      const leaderboard = rows.map((row, index) => {
        if (row.points !== previousPoints) currentRank = index + 1;
        previousPoints = row.points;

        return {
          rank: currentRank,
          userId: row.userId,
          name: row.name,
          points: row.points,
          predictionsScored: row.predictionsScored,
          correctBuckets: row.correctBuckets,
        };
      });

      return reply.code(200).send({ leaderboard });
    },
  );

  app.get<{ Params: { id: string } }>(
    "/matches/:id/predictions/me",
    async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      const params = predictionParamsSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({
          error: "INVALID_MATCH_ID",
          message: "Invalid match ID.",
        });
      }

      const query = myPredictionQuerySchema.safeParse(request.query);
      if (!query.success) {
        return reply.code(400).send({
          error: "INVALID_PREDICTION_TARGET",
          message: "Provide positive innings and over query values.",
        });
      }

      const user = await getAuthenticatedUser(request);
      if (!user) {
        return reply.code(401).send({ error: "UNAUTHORIZED", message: "Unauthorized." });
      }

      const [match] = await db
        .select({ id: matches.id })
        .from(matches)
        .where(eq(matches.id, params.data.id))
        .limit(1);
      if (!match) {
        return reply.code(404).send({ error: "MATCH_NOT_FOUND", message: "Match not found." });
      }

      const [prediction] = await db
        .select(predictionFields)
        .from(predictions)
        .where(
          and(
            eq(predictions.matchId, params.data.id),
            eq(predictions.userId, user.id),
            eq(predictions.innings, query.data.innings),
            eq(predictions.overNumber, query.data.over),
          ),
        )
        .limit(1);

      return reply.code(200).send({ prediction: prediction ?? null });
    },
  );

  app.get<{ Params: { id: string } }>(
    "/matches/:id/predictions/me/latest",
    async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      const params = predictionParamsSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({
          error: "INVALID_MATCH_ID",
          message: "Invalid match ID.",
        });
      }

      const user = await getAuthenticatedUser(request);
      if (!user) {
        return reply.code(401).send({ error: "UNAUTHORIZED", message: "Unauthorized." });
      }

      const [match] = await db
        .select({ id: matches.id })
        .from(matches)
        .where(eq(matches.id, params.data.id))
        .limit(1);
      if (!match) {
        return reply.code(404).send({ error: "MATCH_NOT_FOUND", message: "Match not found." });
      }

      const [prediction] = await db
        .select(predictionFields)
        .from(predictions)
        .where(
          and(
            eq(predictions.matchId, params.data.id),
            eq(predictions.userId, user.id),
          ),
        )
        .orderBy(desc(predictions.innings), desc(predictions.overNumber), desc(predictions.createdAt))
        .limit(1);

      const [latestScoredPrediction] = await db
        .select(predictionFields)
        .from(predictions)
        .where(
          and(
            eq(predictions.matchId, params.data.id),
            eq(predictions.userId, user.id),
            eq(predictions.status, "scored"),
          ),
        )
        .orderBy(desc(predictions.innings), desc(predictions.overNumber))
        .limit(1);

      return reply.code(200).send({
        prediction: prediction ?? null,
        latestScoredPrediction: latestScoredPrediction ?? null,
      });
    },
  );

  app.post<{ Params: { id: string } }>(
    "/matches/:id/predictions",
    async (request, reply) => {
      const params = predictionParamsSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({
          error: "INVALID_MATCH_ID",
          message: "Invalid match ID.",
        });
      }

      const body = submitPredictionSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({
          error: "INVALID_PREDICTION",
          message: "Provide a positive innings, a positive over, and a supported bucket.",
          details: body.error.issues.map((issue) => ({
            field: issue.path.join("."),
            message: issue.message,
          })),
        });
      }

      const user = await getAuthenticatedUser(request);
      if (!user) {
        return reply.code(401).send({ error: "UNAUTHORIZED", message: "Unauthorized." });
      }

      const result = await db.transaction(async (transaction) => {
        // persistBall takes this same lock before writing a delivery. This
        // makes the first ball and prediction submission serialize per match.
        const [match] = await transaction
          .select({ id: matches.id })
          .from(matches)
          .where(eq(matches.id, params.data.id))
          .for("update");

        if (!match) return { kind: "not_found" as const };

        const target = await getPredictionTarget(transaction, params.data.id);
        if (target.innings !== body.data.innings || target.over !== body.data.over) {
          return { kind: "ineligible" as const };
        }

        const [prediction] = await transaction
          .insert(predictions)
          .values({
            matchId: params.data.id,
            userId: user.id,
            innings: body.data.innings,
            overNumber: body.data.over,
            bucket: body.data.bucket,
          })
          .onConflictDoNothing({ target: [predictions.matchId, predictions.userId, predictions.innings, predictions.overNumber] })
          .returning({
            id: predictions.id,
            matchId: predictions.matchId,
            innings: predictions.innings,
            overNumber: predictions.overNumber,
            bucket: predictions.bucket,
            status: predictions.status,
            actualRuns: predictions.actualRuns,
            actualBucket: predictions.actualBucket,
            points: predictions.points,
          });

        if (!prediction) return { kind: "duplicate" as const };
        return { kind: "created" as const, prediction };
      });

      if (result.kind === "not_found") {
        return reply.code(404).send({ error: "MATCH_NOT_FOUND", message: "Match not found." });
      }

      if (result.kind === "ineligible") {
        return reply.code(409).send({
          error: "PREDICTION_WINDOW_CLOSED",
          message: "That over is not the next eligible prediction target.",
        });
      }

      if (result.kind === "duplicate") {
        return reply.code(409).send({
          error: "PREDICTION_ALREADY_EXISTS",
          message: "You have already submitted a prediction for this over.",
        });
      }

      return reply.code(201).send({
        prediction: {
          id: result.prediction.id,
          matchId: result.prediction.matchId,
          innings: result.prediction.innings,
          over: result.prediction.overNumber,
          bucket: result.prediction.bucket,
          status: result.prediction.status,
          actualRuns: result.prediction.actualRuns,
          actualBucket: result.prediction.actualBucket,
          points: result.prediction.points,
        },
      });
    },
  );
};

export default predictionsRoutes;
