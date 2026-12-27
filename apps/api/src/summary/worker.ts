import { setTimeout as delay } from "node:timers/promises";
import { and, asc, eq, isNull, lte, or, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { AiError, createAiAdapter } from "../ai/adapter.js";
import { getAiConfig } from "../ai/config.js";
import type { AiQuota } from "../ai/quota.js";
import { publishSummaryReady } from "../balls/event-hub.js";
import { db } from "../db/client.js";
import { inningsSummaries } from "../db/schema.js";
import { getHighlightOptions } from "./facts.js";

export function createSummaryWorker(logger: FastifyBaseLogger, options: {
  config?: ReturnType<typeof getAiConfig>; quota?: AiQuota;
  summarize?: ReturnType<typeof createAiAdapter>["summarizeInnings"];
} = {}) {
  const config = options.config ?? getAiConfig();
  const ai = createAiAdapter({ config, quota: options.quota, log: (entry) => logger.info(entry, "AI request") });
  const controller = new AbortController();
  let running: Promise<void> | undefined;

  async function processOne(): Promise<boolean> {
    const job = await db.transaction(async (tx) => {
      const [row] = await tx.select().from(inningsSummaries).where(or(
        and(eq(inningsSummaries.status, "pending"), lte(inningsSummaries.nextAttemptAt, sql`clock_timestamp()`)),
        and(eq(inningsSummaries.status, "processing"), or(isNull(inningsSummaries.leaseUntil),
          lte(inningsSummaries.leaseUntil, sql`clock_timestamp()`))),
      )).orderBy(asc(inningsSummaries.nextAttemptAt)).limit(1).for("update", { skipLocked: true });
      if (!row) return null;
      const [claimed] = await tx.update(inningsSummaries).set({
        status: "processing", attempts: row.attempts + 1,
        leaseUntil: sql`clock_timestamp() + ${config.timeoutMs + 15000} * interval '1 millisecond'`,
        updatedAt: sql`clock_timestamp()`,
      }).where(eq(inningsSummaries.id, row.id)).returning();
      return claimed;
    });
    if (!job) return false;
    const claim = and(eq(inningsSummaries.id, job.id), eq(inningsSummaries.status, "processing"),
      eq(inningsSummaries.attempts, job.attempts));
    try {
      const facts = await getHighlightOptions(job.matchId, job.innings, job.endSeq);
      const highlights = await (options.summarize ?? ai.summarizeInnings)(facts, controller.signal);
      const [saved] = await db.update(inningsSummaries).set({
        highlights, source: "ai", status: "ready", leaseUntil: null, updatedAt: sql`clock_timestamp()`,
      }).where(claim).returning({ id: inningsSummaries.id });
      if (saved) publishSummaryReady({ type: "innings_summary_ready", matchId: job.matchId, innings: job.innings });
    } catch (error) {
      const limited = error instanceof AiError && error.kind === "rate_limited";
      const wait = limited ? error.retryAfterMs ?? 60000 : Math.min(60000, 1000 * 2 ** Math.min(job.attempts, 6));
      const terminal = !limited && !controller.signal.aborted && job.attempts >= config.maxAttempts;
      await db.update(inningsSummaries).set({
        status: terminal ? "failed" : "pending", leaseUntil: null,
        attempts: limited || controller.signal.aborted ? job.attempts - 1 : job.attempts,
        nextAttemptAt: sql`clock_timestamp() + ${wait} * interval '1 millisecond'`, updatedAt: sql`clock_timestamp()`,
      }).where(claim);
      logger.warn({ matchId: job.matchId, innings: job.innings, limited, terminal }, "Innings summary retained");
    }
    return true;
  }

  return {
    processOne,
    start() {
      if (running || !config.apiKey?.trim()) return;
      running = (async () => {
        while (!controller.signal.aborted) {
          try {
            if (await processOne()) continue;
          } catch { logger.error("Innings summary worker database operation failed"); }
          try { await delay(5000, undefined, { signal: controller.signal }); } catch { /* stopping */ }
        }
      })();
    },
    async stop() { controller.abort(); await running; },
  };
}
