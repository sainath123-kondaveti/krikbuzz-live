import { and, eq, gt, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { chatMessages, matches, users } from "../db/schema.js";
import type { ChatMessage } from "./types.js";

const MAX_MESSAGES = 5;

type SubmitResult =
  | { kind: "created"; message: ChatMessage }
  | { kind: "not_found" }
  | { kind: "rate_limited"; retryAfter: number };

export async function saveApprovedMessage(input: {
  matchId: string;
  userId: string;
  text: string;
}): Promise<SubmitResult> {
  return db.transaction(async (transaction) => {
    // Serialize submissions for this user across all matches.
    const [user] = await transaction
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(eq(users.id, input.userId))
      .for("no key update");

    if (!user) return { kind: "not_found" };

    // Prevent a concurrent deletion while inserting the message.
    const [match] = await transaction
      .select({ id: matches.id })
      .from(matches)
      .where(eq(matches.id, input.matchId))
      .for("key share");

    if (!match) return { kind: "not_found" };

    // Keep each match's chat cursor ordered by commit. The lock is held
    // until commit and does not block ball persistence's match row lock.
    await transaction.execute(sql`select pg_advisory_xact_lock(71423, hashtext(${match.id}))`);

    // statement_timestamp() is evaluated after acquiring the user lock.
    const [recent] = await transaction
      .select({
        count: sql<number>`count(*)::int`,
        retryAfter: sql<number>`greatest(1, ceil(extract(epoch from
          (min(${chatMessages.createdAt}) + interval '10 seconds' - statement_timestamp())
        )))::int`,
      })
      .from(chatMessages)
      .where(and(
        eq(chatMessages.userId, user.id),
        gt(chatMessages.createdAt, sql`statement_timestamp() - interval '10 seconds'`),
      ));

    if (recent.count >= MAX_MESSAGES) {
      return { kind: "rate_limited", retryAfter: recent.retryAfter };
    }

    const [saved] = await transaction
      .insert(chatMessages)
      .values({
        matchId: match.id,
        userId: user.id,
        text: input.text,
        createdAt: sql`greatest(clock_timestamp(), coalesce(
          (select max(${chatMessages.createdAt}) + interval '1 microsecond'
           from ${chatMessages} where ${chatMessages.matchId} = ${match.id}),
          clock_timestamp()
        ))`,
      })
      .returning();

    return {
      kind: "created",
      message: {
        id: saved.id,
        matchId: saved.matchId,
        user: { id: user.id, name: user.name },
        text: saved.text,
        createdAt: saved.createdAt.toISOString(),
      },
    };
  });
}
