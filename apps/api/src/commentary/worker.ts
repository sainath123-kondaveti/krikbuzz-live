import { setTimeout as delay } from "node:timers/promises";
import { and, asc, eq, gte, isNull, lte, or, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { AiError, createAiAdapter } from "../ai/adapter.js";
import { getAiConfig } from "../ai/config.js";
import type { AiQuota } from "../ai/quota.js";
import { publishCommentaryReady } from "../balls/event-hub.js";
import { db } from "../db/client.js";
import { ballCommentary, balls } from "../db/schema.js";

export function retryDelayMs(attempt: number): number {
  return Math.min(30_000, 1_000 * 2 ** Math.max(0, attempt - 1));
}

async function claimJob(maxAttempts: number, leaseMs: number, expireOldJobs: boolean) {
  return db.transaction(async (transaction) => {
    // Groq's free quota cannot cover every delivery. Retain the factual
    // commentary for ordinary balls, including jobs queued before deployment.
    if (expireOldJobs) {
      await transaction.update(ballCommentary).set({
        status: "ready", source: "fallback", leaseUntil: null,
        text: sql`coalesce(nullif(trim(${ballCommentary.text}), ''), 'Delivery recorded.')`,
        updatedAt: sql`clock_timestamp()`,
      }).where(and(or(eq(ballCommentary.status, "pending"), and(eq(ballCommentary.status, "processing"),
        or(isNull(ballCommentary.leaseUntil), lte(ballCommentary.leaseUntil, sql`clock_timestamp()`)))),
        sql`exists (select 1 from ${balls} where ${balls.id} = ${ballCommentary.ballId}
          and not (${balls.isWicket} or ${balls.batterRuns} in (4, 6)))`));
      // Old highlight jobs already have factual fallback text too.
      await transaction.update(ballCommentary).set({
        status: "failed", updatedAt: sql`clock_timestamp()`,
      }).where(and(eq(ballCommentary.status, "pending"),
        sql`${ballCommentary.createdAt} < clock_timestamp() - interval '2 minutes'`));
    }
    const expired = or(
      isNull(ballCommentary.leaseUntil),
      lte(ballCommentary.leaseUntil, sql`clock_timestamp()`),
    );
    // A crash during the final attempt must not leave a job stuck forever.
    await transaction.update(ballCommentary).set({
      status: "failed", leaseUntil: null, updatedAt: sql`clock_timestamp()`,
    }).where(and(
      gte(ballCommentary.attempts, maxAttempts),
      or(eq(ballCommentary.status, "pending"), and(eq(ballCommentary.status, "processing"), expired)),
    ));

    const [job] = await transaction.select({
      ballId: ballCommentary.ballId,
      attempts: ballCommentary.attempts,
      createdAt: ballCommentary.createdAt,
    }).from(ballCommentary).innerJoin(balls, eq(balls.id, ballCommentary.ballId)).where(and(
      sql`${ballCommentary.attempts} < ${maxAttempts}`,
      ...(expireOldJobs ? [sql`(${balls.isWicket} or ${balls.batterRuns} in (4, 6))`] : []),
      or(
        and(eq(ballCommentary.status, "pending"), lte(ballCommentary.nextAttemptAt, sql`clock_timestamp()`)),
        and(eq(ballCommentary.status, "processing"), expired),
      ),
    )).orderBy(
      ...(expireOldJobs ? [sql`case when ${balls.isWicket} then 0 when ${balls.batterRuns} in (4, 6) then 1 else 2 end`] : []),
      asc(ballCommentary.nextAttemptAt), asc(ballCommentary.createdAt),
    ).limit(1).for("update", { skipLocked: true, of: ballCommentary });

    if (!job) return null;
    const attempt = job.attempts + 1;
    await transaction.update(ballCommentary).set({
      status: "processing",
      attempts: attempt,
      leaseUntil: sql`clock_timestamp() + ${leaseMs} * interval '1 millisecond'`,
      updatedAt: sql`clock_timestamp()`,
    }).where(eq(ballCommentary.ballId, job.ballId));
    return { ballId: job.ballId, attempt, createdAt: job.createdAt };
  });
}

export function createCommentaryWorker(logger: FastifyBaseLogger, options: {
  config?: ReturnType<typeof getAiConfig>;
  commentate?: ReturnType<typeof createAiAdapter>["commentate"];
  quota?: AiQuota;
} = {}) {
  const config = options.config ?? getAiConfig();
  const ai = createAiAdapter({
    config,
    quota: options.quota,
    log: (entry) => logger.info({ ...entry }, "AI request"),
  });
  const controller = new AbortController();
  let running: Promise<void> | null = null;
  let pausedUntil = 0;
  const leaseMs = config.timeoutMs + 15_000;

  async function processOne(): Promise<boolean> {
    if (Date.now() < pausedUntil) return false;
    const job = await claimJob(config.maxAttempts, leaseMs, config.provider === "groq");
    if (!job) return false;

    logger.info({
      ballId: job.ballId,
      attempt: job.attempt,
      queueAgeMs: Math.max(0, Date.now() - job.createdAt.getTime()),
    }, "Commentary job claimed");

    // Fence updates by attempt so a worker with an expired lease cannot
    // overwrite a result produced by a later claimant.
    const ownsClaim = and(
      eq(ballCommentary.ballId, job.ballId),
      eq(ballCommentary.status, "processing"),
      eq(ballCommentary.attempts, job.attempt),
    );

    try {
      const [ball] = await db.select().from(balls).where(eq(balls.id, job.ballId)).limit(1);
      if (!ball) return true; // The job was deleted with its ball.
      const result = await (options.commentate ?? ai.commentate)({
        ...ball,
        extraType: ball.extraType as import("../balls/types.js").ExtraType | null,
      }, controller.signal);

      const [saved] = await db.update(ballCommentary).set({
        status: "ready", text: result.text, source: "ai", leaseUntil: null, updatedAt: sql`clock_timestamp()`,
      }).where(ownsClaim).returning({ ballId: ballCommentary.ballId });

      if (saved) {
        publishCommentaryReady({
          type: "commentary_ready", matchId: ball.matchId, ballId: ball.id,
          seq: ball.seq, text: result.text,
        });
      }
    } catch (error) {
      if (controller.signal.aborted) {
        await db.update(ballCommentary).set({
          status: "pending", attempts: job.attempt - 1, leaseUntil: null,
          nextAttemptAt: sql`clock_timestamp()`, updatedAt: sql`clock_timestamp()`,
        }).where(ownsClaim);
        return true;
      }

      if (error instanceof AiError && error.kind === "rate_limited") {
        pausedUntil = Math.max(pausedUntil, Date.now() + (error.retryAfterMs ?? 60_000));
        await db.update(ballCommentary).set({
          status: "failed", leaseUntil: null, updatedAt: sql`clock_timestamp()`,
        }).where(ownsClaim);
        logger.warn({ retryAfterMs: Math.max(0, pausedUntil - Date.now()) },
          "Commentary paused; factual fallback retained");
        return true;
      }

      const terminal = job.attempt >= config.maxAttempts;
      const waitMs = retryDelayMs(job.attempt);
      await db.update(ballCommentary).set({
        status: terminal ? "failed" : "pending",
        leaseUntil: null,
        nextAttemptAt: sql`clock_timestamp() + ${waitMs} * interval '1 millisecond'`,
        updatedAt: sql`clock_timestamp()`,
      }).where(ownsClaim);
      logger.warn({
        ballId: job.ballId, attempt: job.attempt, terminal,
        reason: error instanceof AiError ? error.kind : "processing_error",
      }, "Commentary attempt failed");
    }
    return true;
  }

  async function run(): Promise<void> {
    while (!controller.signal.aborted) {
      let worked = false;
      try {
        worked = await processOne();
      } catch {
        logger.error("Commentary worker database operation failed");
      }
      if (!worked && !controller.signal.aborted) {
        try {
          const wait = pausedUntil > Date.now() ? Math.min(60_000, pausedUntil - Date.now()) : 1_000;
          await delay(Math.max(1, wait), undefined, { signal: controller.signal });
        } catch {
          // Shutdown interrupts the polling delay.
        }
      }
    }
  }

  return {
    processOne,
    start() {
      if (running || controller.signal.aborted) return;
      if (!config.apiKey?.trim()) {
        logger.warn("Commentary worker paused: AI provider key is not configured");
        return;
      }
      running = Promise.all(Array.from({ length: 3 }, () => run())).then(() => undefined);
    },
    async stop() {
      controller.abort();
      await running;
    },
  };
}
