import { and, desc, eq, lte, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { balls, matches } from "../db/schema.js";

export async function getScorecard(matchId: string) {
  return db.transaction(async (tx) => {
    const [match] = await tx.select({ id: matches.id }).from(matches).where(eq(matches.id, matchId)).limit(1);
    if (!match) return null;
    const [latest] = await tx.select({ seq: balls.seq, innings: balls.innings }).from(balls)
      .where(eq(balls.matchId, matchId)).orderBy(desc(balls.seq)).limit(1);
    if (!latest) return { innings: 1, lastSeq: 0, batting: [], bowling: [] };
    const scope = and(eq(balls.matchId, matchId), eq(balls.innings, latest.innings), lte(balls.seq, latest.seq));
    const batting = await tx.select({
      name: balls.batter,
      runs: sql<number>`sum(${balls.batterRuns})::int`,
      balls: sql<number>`count(*) filter (where ${balls.isLegal})::int`,
      fours: sql<number>`count(*) filter (where ${balls.batterRuns} = 4)::int`,
      sixes: sql<number>`count(*) filter (where ${balls.batterRuns} = 6)::int`,
      firstSeq: sql<number>`min(${balls.seq})`,
    }).from(balls).where(scope).groupBy(balls.batter).orderBy(sql`min(${balls.seq})`);
    const dismissals = await tx.select({ name: balls.dismissedBatter }).from(balls)
      .where(and(scope, eq(balls.isWicket, true)));
    const bowling = await tx.select({
      name: balls.bowler,
      legalBalls: sql<number>`count(*) filter (where ${balls.isLegal})::int`,
      runs: sql<number>`sum(case when ${balls.extraType} in ('bye', 'leg_bye') then ${balls.batterRuns} else ${balls.totalRuns} end)::int`,
      wickets: sql<number>`count(*) filter (where ${balls.isWicket})::int`,
    }).from(balls).where(scope).groupBy(balls.bowler).orderBy(sql`min(${balls.seq})`);
    const out = new Set(dismissals.map((row) => row.name));
    return { innings: latest.innings, lastSeq: latest.seq,
      batting: batting.map(({ firstSeq: _firstSeq, ...row }) => ({ ...row, dismissed: out.has(row.name) })), bowling };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
