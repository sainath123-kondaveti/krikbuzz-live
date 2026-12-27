import { z } from "zod";

export type AiOperation = "moderation" | "commentary" | "summary" | "intent";
export type QuotaDecision = { allowed: true } | { allowed: false; retryAfterMs: number };
export interface AiQuota {
  reserve(operation: AiOperation): Promise<QuotaDecision>;
  defer(retryAfterMs: number): Promise<void>;
}

const quotaSchema = z.object({
  GROQ_REQUESTS_PER_DAY: z.coerce.number().int().min(1).max(1_000_000).default(100),
  GROQ_REQUESTS_PER_MINUTE: z.coerce.number().int().min(1).max(100_000).default(8),
  GROQ_COMMENTARY_PER_DAY: z.coerce.number().int().min(0).max(1_000_000).default(60),
  GROQ_COMMENTARY_PER_MINUTE: z.coerce.number().int().min(0).max(100_000).default(4),
});

export function getGroqQuotaConfig(env: NodeJS.ProcessEnv = process.env) {
  const q = quotaSchema.parse(env);
  if (q.GROQ_COMMENTARY_PER_DAY > q.GROQ_REQUESTS_PER_DAY ||
    q.GROQ_COMMENTARY_PER_MINUTE > q.GROQ_REQUESTS_PER_MINUTE) {
    throw new Error("Groq commentary limits must not exceed total limits");
  }
  return { day: q.GROQ_REQUESTS_PER_DAY, minute: q.GROQ_REQUESTS_PER_MINUTE,
    commentaryDay: q.GROQ_COMMENTARY_PER_DAY, commentaryMinute: q.GROQ_COMMENTARY_PER_MINUTE };
}

/** Groq supplies Retry-After in seconds. Accept HTTP dates as well. */
export function retryAfterMs(value: string | null, now = Date.now()): number {
  if (!value) return 60_000;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) ? Math.max(1_000, Math.min(7 * 86_400_000, Math.ceil(ms))) : 60_000;
}
