import { setTimeout as delay } from "node:timers/promises";
import { and, asc, eq, lt, or, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import * as webPush from "web-push";
import { db } from "../db/client.js";
import { balls, matches, pushSubscriptions, wicketPushJobs } from "../db/schema.js";
import { getPushConfig, isAllowedPushEndpoint } from "./config.js";

export function createWicketPushWorker(logger: FastifyBaseLogger, options: {
  send?: (subscription: webPush.PushSubscription, payload: string, options: webPush.RequestOptions) => Promise<unknown>;
} = {}) {
  const config = getPushConfig();
  const controller = new AbortController();
  let running: Promise<void> | null = null;
  let cleanupTimer: NodeJS.Timeout | undefined;

  async function cleanup() {
    try {
      await db.update(wicketPushJobs).set({ status: "failed", leaseUntil: null }).where(and(
        eq(wicketPushJobs.status, "processing"), sql`${wicketPushJobs.attempts} >= 3`,
        sql`${wicketPushJobs.leaseUntil} < clock_timestamp()`,
      ));
      await db.delete(wicketPushJobs).where(lt(wicketPushJobs.createdAt, sql`clock_timestamp() - interval '1 day'`));
    } catch { logger.warn("Wicket push cleanup failed"); }
  }

  async function processOne() {
    if (!config) return false;
    const job = await db.transaction(async (tx) => {
      const [row] = await tx.select({ id: wicketPushJobs.id, attempts: wicketPushJobs.attempts,
        createdAt: wicketPushJobs.createdAt, subscriptionId: pushSubscriptions.id,
        endpoint: pushSubscriptions.endpoint, p256dh: pushSubscriptions.p256dh, auth: pushSubscriptions.auth,
        matchId: balls.matchId, seq: balls.seq, dismissed: balls.dismissedBatter,
        home: matches.homeTeam, away: matches.awayTeam,
      }).from(wicketPushJobs).innerJoin(pushSubscriptions, eq(wicketPushJobs.subscriptionId, pushSubscriptions.id))
        .innerJoin(balls, eq(wicketPushJobs.ballId, balls.id)).innerJoin(matches, eq(balls.matchId, matches.id))
        .where(and(sql`${wicketPushJobs.attempts} < 3`, or(
          and(eq(wicketPushJobs.status, "pending"), sql`${wicketPushJobs.nextAttemptAt} <= clock_timestamp()`),
          and(eq(wicketPushJobs.status, "processing"), sql`${wicketPushJobs.leaseUntil} < clock_timestamp()`),
        ))).orderBy(asc(wicketPushJobs.createdAt)).limit(1).for("update", { skipLocked: true, of: wicketPushJobs });
      if (!row) return null;
      await tx.update(wicketPushJobs).set({ status: "processing", attempts: row.attempts + 1,
        leaseUntil: sql`clock_timestamp() + interval '30 seconds'` }).where(eq(wicketPushJobs.id, row.id));
      return { ...row, attempt: row.attempts + 1 };
    });
    if (!job) return false;
    const claim = and(eq(wicketPushJobs.id, job.id), eq(wicketPushJobs.status, "processing"),
      eq(wicketPushJobs.attempts, job.attempt));
    if (Date.now() - job.createdAt.getTime() > 120_000 || !isAllowedPushEndpoint(job.endpoint)) {
      await db.update(wicketPushJobs).set({ status: "failed", leaseUntil: null }).where(claim);
      return true;
    }
    try {
      await (options.send ?? webPush.sendNotification)({ endpoint: job.endpoint, keys: { p256dh: job.p256dh, auth: job.auth } },
        JSON.stringify({ title: "Wicket!", body: `${job.dismissed ?? "A batter"} is out · ${job.home} vs ${job.away}`,
          tag: `wicket-${job.matchId}-${job.seq}` }),
        { vapidDetails: { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey },
          TTL: 90, timeout: 10_000, urgency: "high" });
      await db.update(wicketPushJobs).set({ status: "sent", leaseUntil: null }).where(claim);
    } catch (error) {
      const status = typeof error === "object" && error !== null && "statusCode" in error ? Number(error.statusCode) : 0;
      if (status === 404 || status === 410) {
        await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, job.subscriptionId));
      } else {
        const terminal = job.attempt >= 3 || (status >= 400 && status < 500 && status !== 429);
        await db.update(wicketPushJobs).set({ status: terminal ? "failed" : "pending", leaseUntil: null,
          nextAttemptAt: sql`clock_timestamp() + interval '5 seconds'` }).where(claim);
      }
      logger.warn({ status, attempt: job.attempt }, "Wicket push delivery failed");
    }
    return true;
  }

  async function run() {
    while (!controller.signal.aborted) {
      let worked = false;
      try { worked = await processOne(); } catch { logger.error("Wicket push worker database error"); }
      if (!worked) {
        try { await delay(1_000, undefined, { signal: controller.signal }); } catch { /* shutdown */ }
      }
    }
  }
  return {
    processOne,
    start() {
      if (!config || running) return;
      running = Promise.all(Array.from({ length: 4 }, () => run())).then(() => undefined);
      void cleanup();
      cleanupTimer = setInterval(() => void cleanup(), 60_000);
      cleanupTimer.unref();
    },
    async stop() { controller.abort(); if (cleanupTimer) clearInterval(cleanupTimer); await running; },
  };
}
