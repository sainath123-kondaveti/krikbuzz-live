import type { Ball } from "../balls/types.js";

/** The only prediction choices accepted by the API. */
export const predictionBuckets = ["0-5", "6-10", "11+"] as const;
export type PredictionBucket = (typeof predictionBuckets)[number];

export type PredictionStatus = "pending" | "scored" | "void";

export type PredictionTarget = {
  innings: number;
  over: number;
};

export type PredictionView = PredictionTarget & {
  id: string;
  matchId: string;
  bucket: PredictionBucket;
  status: PredictionStatus;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  points: number | null;
};

export type OverResult = {
  innings: number;
  over: number;
  deliveries: number;
  legalBalls: number;
  wickets: number;
  totalRuns: number;
  isComplete: boolean;
};

const LEGAL_BALLS_PER_OVER = 6;
const OVERS_PER_INNINGS = 20;
const WICKETS_TO_END_INNINGS = 10;

/** Maps an inclusive total-run range to its prediction bucket. */
export function bucketRuns(totalRuns: number): PredictionBucket {
  if (!Number.isSafeInteger(totalRuns) || totalRuns < 0) {
    throw new RangeError("totalRuns must be a non-negative safe integer");
  }

  if (totalRuns <= 5) return "0-5";
  if (totalRuns <= 10) return "6-10";
  return "11+";
}

/** Scores an exact bucket as 10, an adjacent bucket as 3, and other guesses as 0. */
export function scorePrediction(
  prediction: PredictionBucket,
  actual: PredictionBucket,
): number {
  if (prediction === actual) return 10;

  const bucketIndex = predictionBuckets.indexOf(prediction);
  const actualIndex = predictionBuckets.indexOf(actual);
  return Math.abs(bucketIndex - actualIndex) === 1 ? 3 : 0;
}

/** Summarizes one over using persisted delivery fields as the source of truth. */
export function summarizeOver(
  deliveries: readonly Pick<
    Ball,
    "innings" | "overNumber" | "isLegal" | "isWicket" | "totalRuns"
  >[],
  target: PredictionTarget,
): OverResult {
  const overDeliveries = deliveries.filter(
    (ball) => ball.innings === target.innings && ball.overNumber === target.over,
  );
  const inningsDeliveries = deliveries.filter((ball) => ball.innings === target.innings);
  const legalBalls = overDeliveries.reduce((total, ball) => total + Number(ball.isLegal), 0);
  const wickets = inningsDeliveries.reduce((total, ball) => total + Number(ball.isWicket), 0);
  const isComplete =
    overDeliveries.length > 0 &&
    (legalBalls >= LEGAL_BALLS_PER_OVER || wickets >= WICKETS_TO_END_INNINGS);

  return {
    ...target,
    deliveries: overDeliveries.length,
    legalBalls,
    wickets,
    totalRuns: overDeliveries.reduce((total, ball) => total + ball.totalRuns, 0),
    isComplete,
  };
}

/**
 * Derives the only eligible prediction target from persisted, sequence-ordered
 * deliveries. Any delivery starts an over; the next over is offered while that
 * over is in progress. A completed innings advances to the next innings.
 */
export function getNextPredictionTarget(
  deliveries: readonly Pick<
    Ball,
    "innings" | "overNumber" | "isLegal" | "isWicket" | "totalRuns"
  >[],
): PredictionTarget {
  if (deliveries.length === 0) return { innings: 1, over: 1 };

  const latest = deliveries.at(-1);
  if (!latest) return { innings: 1, over: 1 };

  const inningsDeliveries = deliveries.filter((ball) => ball.innings === latest.innings);
  const currentOver = summarizeOver(inningsDeliveries, {
    innings: latest.innings,
    over: latest.overNumber,
  });
  const nextOverIsInNextInnings =
    currentOver.wickets >= WICKETS_TO_END_INNINGS ||
    latest.overNumber >= OVERS_PER_INNINGS;

  if (nextOverIsInNextInnings) return { innings: latest.innings + 1, over: 1 };

  return {
    innings: latest.innings,
    over: latest.overNumber + 1,
  };
}
