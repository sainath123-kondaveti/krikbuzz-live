import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/client.js";
import { chatMessages, users } from "../db/schema.js";
import type { ChatMessage } from "./types.js";

const cursorSchema = z.object({
  matchId: z.string().min(1).max(100),
  time: z.iso.datetime({ precision: 6 }),
  id: z.uuid(),
}).strict();

type Cursor = z.infer<typeof cursorSchema>;

function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

export function decodeChatCursor(value: string, matchId: string): Cursor | null {
  if (value.length > 500 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const bytes = Buffer.from(value, "base64url");
    if (bytes.toString("base64url") !== value) return null;
    const parsed = cursorSchema.safeParse(JSON.parse(bytes.toString("utf8")));
    return parsed.success && parsed.data.matchId === matchId ? parsed.data : null;
  } catch {
    return null;
  }
}

export const chatHistoryQuerySchema = z.object({
  limit: z.string().regex(/^\d+$/).transform(Number)
    .refine((n) => Number.isSafeInteger(n) && n >= 1 && n <= 100)
    .optional(),
  before: z.string().min(1).max(500).optional(),
  after: z.string().min(1).max(500).optional(),
}).strict().refine((query) => !(query.before && query.after));

export async function getChatHistory(input: {
  matchId: string;
  limit: number;
  direction: "older" | "newer";
  cursor: Cursor | null;
}) {
  const { matchId, limit, direction, cursor } = input;
  const boundary = cursor
    ? direction === "older"
      ? sql`(${chatMessages.createdAt}, ${chatMessages.id}) < (${cursor.time}::timestamptz, ${cursor.id}::uuid)`
      : sql`(${chatMessages.createdAt}, ${chatMessages.id}) > (${cursor.time}::timestamptz, ${cursor.id}::uuid)`
    : undefined;

  const rows = await db.select({
    id: chatMessages.id,
    matchId: chatMessages.matchId,
    userId: users.id,
    name: users.name,
    text: chatMessages.text,
    createdAt: chatMessages.createdAt,
    // Preserve PostgreSQL's microseconds in cursors.
    cursorTime: sql<string>`to_char(${chatMessages.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
  })
    .from(chatMessages)
    .innerJoin(users, eq(chatMessages.userId, users.id))
    .where(and(eq(chatMessages.matchId, matchId), boundary))
    .orderBy(
      direction === "older" ? desc(chatMessages.createdAt) : asc(chatMessages.createdAt),
      direction === "older" ? desc(chatMessages.id) : asc(chatMessages.id),
    )
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  if (direction === "older") page.reverse();

  const cursorFor = (row: (typeof page)[number]) => encodeCursor({
    matchId, time: row.cursorTime, id: row.id,
  });
  const messages: ChatMessage[] = page.map((row) => ({
    id: row.id,
    matchId: row.matchId,
    user: { id: row.userId, name: row.name },
    text: row.text,
    createdAt: row.createdAt.toISOString(),
  }));

  return {
    messages,
    hasMore,
    nextCursor: direction === "older" && hasMore && page.length ? cursorFor(page[0]) : null,
    latestCursor: page.length ? cursorFor(page[page.length - 1]) : null,
  };
}
