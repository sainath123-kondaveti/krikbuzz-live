import { and, desc, eq, lte, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { ballCommentary, balls, matches } from "../db/schema.js";
import { calculateInningsScore, formatInningsScore } from "./scoring.js";

// A consistent snapshot gives the browser a score and replay cursor from the same moment.
export async function getMatchSnapshot(matchId: string) {
  return db.transaction(async (tx) => {
    const [match] = await tx.select({ id: matches.id }).from(matches)
      .where(eq(matches.id, matchId)).limit(1);
    if (!match) return null;

    const [latest] = await tx.select({ seq: balls.seq, innings: balls.innings, over: balls.overNumber })
      .from(balls).where(eq(balls.matchId, matchId)).orderBy(desc(balls.seq)).limit(1);
    if (!latest) return { score: calculateInningsScore([]), lastSeq: 0, balls: [] };

    const [totals] = await tx.select({
      runs: sql<number>`coalesce(sum(${balls.totalRuns}), 0)::int`,
      wickets: sql<number>`count(*) filter (where ${balls.isWicket})::int`,
      legalBalls: sql<number>`count(*) filter (where ${balls.isLegal})::int`,
      overDeliveries: sql<number>`count(*) filter (where ${balls.overNumber} = ${latest.over})::int`,
    }).from(balls).where(and(eq(balls.matchId, matchId), eq(balls.innings, latest.innings), lte(balls.seq, latest.seq)));
    const recent = await tx.select({ ball: balls, commentary: ballCommentary.text, commentarySource: ballCommentary.source }).from(balls)
      .leftJoin(ballCommentary, eq(ballCommentary.ballId, balls.id))
      .where(and(eq(balls.matchId, matchId), lte(balls.seq, latest.seq)))
      .orderBy(desc(balls.seq)).limit(24);
    return {
      lastSeq: latest.seq,
      score: formatInningsScore({ innings: latest.innings, runs: totals.runs, wickets: totals.wickets,
        legalBalls: totals.legalBalls, currentOverNumber: latest.over, currentOverDeliveries: totals.overDeliveries }),
      balls: recent.reverse().map(({ ball, commentary, commentarySource }) => ({ ...ball, commentary, commentarySource })),
    };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
