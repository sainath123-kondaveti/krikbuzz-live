import { and, asc, desc, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/client.js";
import { ballCommentary, balls, matches, predictions, pushSubscriptions, wicketPushJobs } from "../db/schema.js";
import { getPushConfig } from "../push/config.js";
import { bucketRuns, scorePrediction, summarizeOver } from "../predictions/rules.js";
import type { Ball, NewBallInput } from "./types.js";
import { deliveryDetailSchema } from "./delivery-detail.js";
import { fallbackCommentary } from "../commentary/fallback.js";
import { isCommentaryHighlight } from "../commentary/priority.js";
import { queueCompletedInnings } from "../summary/facts.js";

export type PersistedBallResult = {
  ball: Ball;
  predictionScored: { innings: number; over: number } | null;
  inningsCompleted: boolean;
};

const newBallInputSchema = z
  .object({
    innings: z.number().int().positive(),
    overNumber: z.number().int().positive(),
    ballInOver: z.number().int().positive(),
    batter: z.string().trim().min(1).max(120),
    bowler: z.string().trim().min(1).max(120),
    batterRuns: z.number().int().nonnegative(),
    extras: z.number().int().nonnegative(),
    extraType: z.enum(["wide", "no_ball", "bye", "leg_bye"]).nullable(),
    totalRuns: z.number().int().nonnegative(),
    isLegal: z.boolean(),
    isWicket: z.boolean(),
    dismissedBatter: z.string().trim().min(1).max(120).nullable(),
    deliveryDetail: deliveryDetailSchema.nullable().optional(),
  })
  .superRefine((ball, context) => {
    if (ball.deliveryDetail && (ball.deliveryDetail.dismissal !== null) !== ball.isWicket) {
      context.addIssue({ code: "custom", message: "Dismissal detail must match wicket status", path: ["deliveryDetail"] });
    }
    if (ball.totalRuns !== ball.batterRuns + ball.extras) {
      context.addIssue({
        code: "custom",
        message: "totalRuns must equal batterRuns plus extras",
        path: ["totalRuns"],
      });
    }

    if (ball.isWicket !== (ball.dismissedBatter !== null)) {
      context.addIssue({
        code: "custom",
        message: "A wicket must name the dismissed batter, and non-wickets must not",
        path: ["dismissedBatter"],
      });
    }

    if ((ball.extraType === "wide" || ball.extraType === "no_ball") && ball.isLegal) {
      context.addIssue({
        code: "custom",
        message: "Wides and no-balls are not legal deliveries",
        path: ["isLegal"],
      });
    }

    if (ball.extraType === null && ball.extras !== 0) {
      context.addIssue({
        code: "custom",
        message: "An extra type is required when extras are recorded",
        path: ["extraType"],
      });
    }

    if ((ball.extraType === "bye" || ball.extraType === "leg_bye") && ball.batterRuns !== 0) {
      context.addIssue({
        code: "custom",
        message: "Byes and leg-byes are not credited to the batter",
        path: ["batterRuns"],
      });
    }

    if (ball.extraType === "wide" && ball.batterRuns !== 0) {
      context.addIssue({
        code: "custom",
        message: "Wide runs are not credited to the batter",
        path: ["batterRuns"],
      });
    }

    if (ball.extraType === "no_ball" && ball.extras < 1) {
      context.addIssue({
        code: "custom",
        message: "A no-ball must include at least the one-run penalty in extras",
        path: ["extras"],
      });
    }
  });

/**
 * Validates and saves a delivery, assigning the next sequence for its match.
 * Returns null when the match does not exist. The promise resolves after the
 * transaction commits, so callers can safely publish the returned ball.
 */
export async function persistBall(
  matchId: string,
  input: NewBallInput,
  expectedPreviousSeq?: number,
  minimumIntervalMs = 0,
): Promise<PersistedBallResult | null> {
  const validatedInput = newBallInputSchema.parse(input);

  return db.transaction(async (transaction) => {
    // Serializes sequence allocation for this match, including across API instances.
    const [match] = await transaction
      .select({ id: matches.id })
      .from(matches)
      .where(eq(matches.id, matchId))
      .for("update");

    if (!match) {
      return null;
    }

    const [latestBall] = await transaction
      .select({ seq: balls.seq, tooSoon: sql<boolean>`${balls.createdAt} >
        clock_timestamp() - ${minimumIntervalMs} * interval '1 millisecond'` })
      .from(balls)
      .where(eq(balls.matchId, matchId))
      .orderBy(desc(balls.seq))
      .limit(1);

    const previousSeq = latestBall?.seq ?? 0;
    // A second simulator may have advanced the match since state restoration.
    // Reject its stale delivery while holding the match lock.
    if (expectedPreviousSeq !== undefined && previousSeq !== expectedPreviousSeq) return null;
    // Multiple API instances may run the demo clock. The match row lock
    // makes this database-clock check atomic across all of them.
    if (minimumIntervalMs > 0 && latestBall?.tooSoon) return null;
    const nextSeq = previousSeq + 1;
    const [savedBall] = await transaction
      .insert(balls)
      .values({
        ...validatedInput,
        matchId,
        seq: nextSeq,
      })
      .returning();

    const inningsCompleted = (savedBall.isWicket || savedBall.overNumber >= 20) &&
      await queueCompletedInnings(transaction, matchId, savedBall.innings, savedBall.seq);

    // The job commits with the ball, so a restart cannot lose it.
    const commentary = fallbackCommentary({ ...savedBall, extraType: savedBall.extraType as Ball["extraType"] | null });
    await transaction.insert(ballCommentary).values({
      ballId: savedBall.id, text: commentary, source: "fallback",
      // Groq's limited budget is reserved for highlights and interactive requests.
      status: process.env.AI_PROVIDER === "groq" && !isCommentaryHighlight(savedBall) ? "ready" : "pending",
    });
    // Queue notifications atomically with the wicket. Network delivery runs
    // outside this transaction and never delays the ball broadcast.
    if (savedBall.isWicket && getPushConfig()) {
      await transaction.execute(sql`insert into ${wicketPushJobs} (ball_id, subscription_id)
        select ${savedBall.id}::uuid, ${pushSubscriptions.id} from ${pushSubscriptions}
        where ${pushSubscriptions.matchId} = ${matchId} for key share on conflict do nothing`);
    }

    await transaction
      .update(matches)
      .set({ status: "live", updatedAt: new Date() })
      .where(eq(matches.id, matchId));

    // Count legal deliveries separately from delivery rows, and include all
    // runs (including extras) when deciding whether this over has completed.
    const inningsHistory = await transaction
      .select({
        innings: balls.innings,
        overNumber: balls.overNumber,
        isLegal: balls.isLegal,
        isWicket: balls.isWicket,
        totalRuns: balls.totalRuns,
      })
      .from(balls)
      .where(and(eq(balls.matchId, matchId), eq(balls.innings, savedBall.innings)))
      .orderBy(asc(balls.seq));

    const overResult = summarizeOver(inningsHistory, {
      innings: savedBall.innings,
      over: savedBall.overNumber,
    });

    let predictionScored: PersistedBallResult["predictionScored"] = null;
    if (overResult.isComplete) {
      const actualBucket = bucketRuns(overResult.totalRuns);
      const scoredAt = new Date();
      // Score the entire over in one update so a large audience does not
      // require one database round trip per fan while holding the match lock.
      const points = sql<number>`case
        when ${predictions.bucket}::text = '0-5' then ${scorePrediction("0-5", actualBucket)}::int
        when ${predictions.bucket}::text = '6-10' then ${scorePrediction("6-10", actualBucket)}::int
        else ${scorePrediction("11+", actualBucket)}::int end`;
      const scored = await transaction.update(predictions).set({
        actualRuns: overResult.totalRuns, actualBucket, points, status: "scored", scoredAt,
      }).where(and(
        eq(predictions.matchId, matchId), eq(predictions.innings, savedBall.innings),
        eq(predictions.overNumber, savedBall.overNumber), eq(predictions.status, "pending"),
      )).returning({ id: predictions.id });

      // An all-out can cancel the next over after fans have picked it.
      // Resolve those picks without awarding points or including them in ranks.
      const voided = overResult.wickets >= 10
        ? await transaction.update(predictions).set({ status: "void", points: 0, scoredAt }).where(and(
          eq(predictions.matchId, matchId), eq(predictions.innings, savedBall.innings),
          gt(predictions.overNumber, savedBall.overNumber), eq(predictions.status, "pending"),
        )).returning({ id: predictions.id })
        : [];

      if (scored.length > 0 || voided.length > 0) {
        predictionScored = {
          innings: savedBall.innings,
          over: savedBall.overNumber,
        };
      }
    }

    return {
      ball: {
        ...savedBall,
        extraType: savedBall.extraType as Ball["extraType"],
        commentary,
        commentarySource: "fallback",
      },
      predictionScored,
      inningsCompleted,
    };
  });
}
