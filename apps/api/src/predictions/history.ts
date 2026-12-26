import { asc, desc, eq, and } from "drizzle-orm";
import type { db } from "../db/client.js";
import { balls } from "../db/schema.js";
import { getNextPredictionTarget } from "./rules.js";

// Only the latest innings can affect the next prediction target. This keeps
// lookups bounded as the always-live demo accumulates historical innings.
export async function getPredictionTarget(database: Pick<typeof db, "select">, matchId: string) {
  const [latest] = await database.select({ innings: balls.innings }).from(balls)
    .where(eq(balls.matchId, matchId)).orderBy(desc(balls.seq)).limit(1);
  if (!latest) return getNextPredictionTarget([]);

  const history = await database.select({
    innings: balls.innings,
    overNumber: balls.overNumber,
    isLegal: balls.isLegal,
    isWicket: balls.isWicket,
    totalRuns: balls.totalRuns,
  }).from(balls).where(and(eq(balls.matchId, matchId), eq(balls.innings, latest.innings)))
    .orderBy(asc(balls.seq));
  return getNextPredictionTarget(history);
}
