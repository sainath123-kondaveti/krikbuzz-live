import { eq, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { aiQuotas } from "../db/schema.js";
import { getGroqQuotaConfig, type AiQuota, type QuotaDecision } from "./quota.js";

export function createGroqQuota(model: string, limits = getGroqQuotaConfig()): AiQuota {
  const key = `groq:${model}`;
  if (key.length > 150) throw new Error("AI model name is too long");

  return {
    async reserve(operation): Promise<QuotaDecision> {
      const background = operation === "commentary" || operation === "summary";
      return db.transaction(async (tx) => {
        await tx.insert(aiQuotas).values({ key }).onConflictDoNothing();
        const [row] = await tx.select().from(aiQuotas).where(eq(aiQuotas.key, key)).for("update");
        const [clock] = await tx.execute(sql`select (extract(epoch from clock_timestamp()) * 1000)::float8 as ms`);
        const now = Number(clock.ms);
        const day = Math.floor(now / 86_400_000);
        const minute = Math.floor(now / 60_000);
        const dayRequests = row.day === day ? row.dayRequests : 0;
        const dayCommentary = row.day === day ? row.dayCommentary : 0;
        const minuteRequests = row.minute === minute ? row.minuteRequests : 0;
        const minuteCommentary = row.minute === minute ? row.minuteCommentary : 0;
        let wait = Math.max(0, (row.cooldownUntil?.getTime() ?? 0) - now);
        if (dayRequests >= limits.day || (background && dayCommentary >= limits.commentaryDay)) {
          wait = Math.max(wait, (day + 1) * 86_400_000 - now);
        }
        if (minuteRequests >= limits.minute || (background && minuteCommentary >= limits.commentaryMinute)) {
          wait = Math.max(wait, (minute + 1) * 60_000 - now);
        }
        if (wait > 0) return { allowed: false, retryAfterMs: Math.ceil(wait) };
        await tx.update(aiQuotas).set({
          day, minute, dayRequests: dayRequests + 1, minuteRequests: minuteRequests + 1,
          dayCommentary: dayCommentary + Number(background),
          minuteCommentary: minuteCommentary + Number(background),
        }).where(eq(aiQuotas.key, key));
        return { allowed: true };
      });
    },
    async defer(ms) {
      await db.insert(aiQuotas).values({ key, cooldownUntil: new Date(Date.now() + ms) })
        .onConflictDoUpdate({ target: aiQuotas.key, set: {
          cooldownUntil: sql`greatest(coalesce(${aiQuotas.cooldownUntil}, '-infinity'::timestamptz), clock_timestamp() + ${ms} * interval '1 millisecond')`,
        } });
    },
  };
}
