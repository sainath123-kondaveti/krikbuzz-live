import { and, desc, eq, isNotNull, lte, sql } from "drizzle-orm";
import type { MatchIntent } from "../ai/adapter.js";
import { db } from "../db/client.js";
import { balls, matches } from "../db/schema.js";

export const unsupportedAnswer =
  "I can answer questions about the current score, top scorer, legal balls, last completed over, or last dismissal in this innings.";

export function formatTopScorers(rows: { batter: string; runs: number }[]): string {
  if (!rows.length) return "No batter runs have been recorded in this innings.";
  const highest = Math.max(...rows.map((row) => row.runs));
  const names = rows.filter((row) => row.runs === highest).map((row) => row.batter);
  return names.length === 1
    ? `${names[0]} is the top scorer with ${highest} runs in the current innings.`
    : `${names.join(", ")} are tied as top scorers with ${highest} runs each in the current innings.`;
}

export async function getGroundedAnswer(matchId: string, intent: MatchIntent) {
  // All queries see the same snapshot, even as new deliveries arrive.
  return db.transaction(async (transaction) => {
    const [match] = await transaction.select({ id: matches.id }).from(matches)
      .where(eq(matches.id, matchId)).limit(1);
    if (!match) return null;

    const [latest] = await transaction.select({ seq: balls.seq, innings: balls.innings })
      .from(balls).where(eq(balls.matchId, matchId)).orderBy(desc(balls.seq)).limit(1);
    const snapshotSeq = latest?.seq ?? 0;
    if (intent === "unsupported") return { answer: unsupportedAnswer, snapshotSeq };
    if (!latest) return { answer: "No deliveries have been recorded for this match yet.", snapshotSeq };

    const scope = and(
      eq(balls.matchId, matchId), eq(balls.innings, latest.innings), lte(balls.seq, snapshotSeq),
    );

    if (intent === "current_score" || intent === "legal_balls") {
      const [score] = await transaction.select({
        runs: sql<number>`coalesce(sum(${balls.totalRuns}), 0)::int`,
        wickets: sql<number>`count(*) filter (where ${balls.isWicket})::int`,
        legalBalls: sql<number>`count(*) filter (where ${balls.isLegal})::int`,
      }).from(balls).where(scope);
      const answer = intent === "current_score"
        ? `The current innings score is ${score.runs}/${score.wickets} after ${Math.floor(score.legalBalls / 6)}.${score.legalBalls % 6} overs.`
        : `${score.legalBalls} legal balls have been bowled in the current innings.`;
      return { answer, snapshotSeq };
    }

    if (intent === "top_scorer") {
      const rows = await transaction.select({
        batter: balls.batter, runs: sql<number>`sum(${balls.batterRuns})::int`,
      }).from(balls).where(scope).groupBy(balls.batter).orderBy(balls.batter);
      return { answer: formatTopScorers(rows), snapshotSeq };
    }

    if (intent === "last_over") {
      const [innings] = await transaction.select({
        wickets: sql<number>`count(*) filter (where ${balls.isWicket})::int`,
      }).from(balls).where(scope);
      const [over] = await transaction.select({
        over: balls.overNumber,
        runs: sql<number>`sum(${balls.totalRuns})::int`,
      }).from(balls).where(scope).groupBy(balls.overNumber)
        .having(sql`count(*) filter (where ${balls.isLegal}) >= 6
          or (max(${balls.seq}) = ${snapshotSeq} and ${innings.wickets} >= 10)`)
        .orderBy(desc(sql`max(${balls.seq})`)).limit(1);
      return {
        answer: over
          ? `Over ${over.over} was the last completed over and produced ${over.runs} runs, including extras.`
          : "No over has been completed in the current innings yet.",
        snapshotSeq,
      };
    }

    const [dismissal] = await transaction.select({ batter: balls.dismissedBatter })
      .from(balls).where(and(scope, eq(balls.isWicket, true), isNotNull(balls.dismissedBatter)))
      .orderBy(desc(balls.seq)).limit(1);
    return {
      answer: dismissal?.batter
        ? `${dismissal.batter} was the last batter dismissed in the current innings.`
        : "No dismissal has been recorded in the current innings yet.",
      snapshotSeq,
    };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
