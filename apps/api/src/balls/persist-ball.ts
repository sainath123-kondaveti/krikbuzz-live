import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/client.js";
import { balls, matches } from "../db/schema.js";
import type { Ball, NewBallInput } from "./types.js";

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
  })
  .superRefine((ball, context) => {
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
): Promise<Ball | null> {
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
      .select({ seq: balls.seq })
      .from(balls)
      .where(eq(balls.matchId, matchId))
      .orderBy(desc(balls.seq))
      .limit(1);

    const nextSeq = (latestBall?.seq ?? 0) + 1;
    const [savedBall] = await transaction
      .insert(balls)
      .values({
        ...validatedInput,
        matchId,
        seq: nextSeq,
      })
      .returning();

    await transaction
      .update(matches)
      .set({ status: "live", updatedAt: new Date() })
      .where(eq(matches.id, matchId));

    return {
      ...savedBall,
      extraType: savedBall.extraType as Ball["extraType"],
    };
  });
}
