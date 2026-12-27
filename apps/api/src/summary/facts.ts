import { and, desc, eq, lte, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { balls, inningsSummaries } from "../db/schema.js";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type HighlightOptions = [string[], string[], string[]];

// Called inside the delivery transaction, so the end sequence and all
// aggregates describe exactly the same completed innings.
async function calculateHighlightOptions(tx: Pick<Transaction, "select">, matchId: string, innings: number, endSeq: number) {
  const scope = and(eq(balls.matchId, matchId), eq(balls.innings, innings), lte(balls.seq, endSeq));
  const [score] = await tx.select({
    runs: sql<number>`coalesce(sum(${balls.totalRuns}), 0)::int`,
    wickets: sql<number>`count(*) filter (where ${balls.isWicket})::int`,
    legal: sql<number>`count(*) filter (where ${balls.isLegal})::int`,
  }).from(balls).where(scope);
  if (score.wickets < 10 && score.legal < 120) return null;

  const [top] = await tx.select({ name: balls.batter, runs: sql<number>`sum(${balls.batterRuns})::int` })
    .from(balls).where(scope).groupBy(balls.batter)
    .orderBy(desc(sql`sum(${balls.batterRuns})`), sql`min(${balls.seq})`).limit(1);
  const [over] = await tx.select({ number: balls.overNumber, runs: sql<number>`sum(${balls.totalRuns})::int` })
    .from(balls).where(scope).groupBy(balls.overNumber)
    .orderBy(desc(sql`sum(${balls.totalRuns})`), balls.overNumber).limit(1);
  const options: HighlightOptions = [
    [`Innings ${innings} closed at ${score.runs}/${score.wickets} after ${Math.floor(score.legal / 6)}.${score.legal % 6} overs.`,
      `The innings ended on ${score.runs}/${score.wickets} in ${Math.floor(score.legal / 6)}.${score.legal % 6} overs.`],
    top ? [`${top.name} led the scoring with ${top.runs} runs.`, `Top scorer ${top.name} made ${top.runs} runs.`] : ["No batter runs were recorded."],
    over ? [`Over ${over.number} produced ${over.runs} runs, the most in the innings.`,
      `The most expensive over was over ${over.number}, with ${over.runs} runs.`] : ["No overs were recorded."],
  ];
  return options;
}

export async function queueCompletedInnings(tx: Transaction, matchId: string, innings: number, endSeq: number) {
  const options = await calculateHighlightOptions(tx, matchId, innings, endSeq);
  if (!options) return false;
  const inserted = await tx.insert(inningsSummaries).values({
    matchId, innings, endSeq, highlights: options.map((choices) => choices[0]),
  }).onConflictDoNothing().returning({ id: inningsSummaries.id });
  return inserted.length > 0;
}

export async function getHighlightOptions(matchId: string, innings: number, endSeq: number): Promise<HighlightOptions> {
  const options = await calculateHighlightOptions(db, matchId, innings, endSeq);
  if (!options) throw new Error("Innings is not complete");
  return options;
}
