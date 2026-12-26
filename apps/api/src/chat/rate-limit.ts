import { and, eq, gt, lte, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { chatModerationAttempts, users } from "../db/schema.js";

// Reserve a slot before calling the paid moderation provider. The user lock
// makes the rolling window consistent across concurrent requests and replicas.
export async function reserveChatAttempt(userId: string) {
  return db.transaction(async (tx) => {
    const [user] = await tx.select({ id: users.id }).from(users)
      .where(eq(users.id, userId)).for("no key update");
    if (!user) return { kind: "not_found" as const };

    await tx.delete(chatModerationAttempts).where(and(
      eq(chatModerationAttempts.userId, userId),
      lte(chatModerationAttempts.createdAt, sql`clock_timestamp() - interval '10 seconds'`),
    ));
    const [recent] = await tx.select({
      count: sql<number>`count(*)::int`,
      retryAfter: sql<number>`greatest(1, ceil(extract(epoch from
        (min(${chatModerationAttempts.createdAt}) + interval '10 seconds' - clock_timestamp())
      )))::int`,
    }).from(chatModerationAttempts).where(and(
      eq(chatModerationAttempts.userId, userId),
      gt(chatModerationAttempts.createdAt, sql`clock_timestamp() - interval '10 seconds'`),
    ));
    if (recent.count >= 5) return { kind: "rate_limited" as const, retryAfter: recent.retryAfter };
    await tx.insert(chatModerationAttempts).values({ userId, createdAt: sql`clock_timestamp()` });
    return { kind: "reserved" as const };
  });
}
