import { and, asc, desc, eq, gt, lte } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { subscribeToMatch } from "../balls/event-hub.js";
import type { Ball } from "../balls/types.js";
import { db } from "../db/client.js";
import { balls, matches } from "../db/schema.js";

const querySchema = z.object({
  matchId: z.string().trim().min(1).max(100),
  since: z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .refine(Number.isSafeInteger)
    .optional(),
});

const REPLAY_PAGE_SIZE = 1_000;
const MAX_BUFFERED_EVENTS = 1_000;
const MAX_SOCKET_BUFFER_BYTES = 1_048_576;

const liveRoutes: FastifyPluginAsync = async (app) => {
  app.get("/ws", { websocket: true }, (socket, request) => {
    // Attach handlers synchronously before any database work begins.
    let active = true;
    let replaying = true;
    let lastSentSeq = 0;
    let unsubscribe = () => {};
    const bufferedEvents: Ball[] = [];

    const cleanup = () => {
      if (!active) return;
      active = false;
      unsubscribe();
    };

    socket.once("close", cleanup);
    socket.once("error", cleanup);
    socket.on("message", () => {
      socket.close(1008, "Client messages are not supported");
      cleanup();
    });

    const query = querySchema.safeParse(request.query);
    if (!query.success) {
      socket.close(1008, "Invalid matchId or since query");
      cleanup();
      return;
    }

    const matchId = query.data.matchId;
    lastSentSeq = query.data.since ?? 0;

    const sendBall = (ball: Ball): void => {
      if (!active || ball.seq <= lastSentSeq) return;

      if (socket.readyState !== socket.OPEN || socket.bufferedAmount > MAX_SOCKET_BUFFER_BYTES) {
        socket.close(1013, "Slow consumer; reconnect to replay");
        cleanup();
        return;
      }

      const message = JSON.stringify({ type: "ball", seq: ball.seq, ball });

      try {
        socket.send(message, (error) => {
          if (error) {
            socket.terminate();
            cleanup();
          }
        });
        // send() accepted the message for transmission; the client still
        // deduplicates by sequence after reconnect in case delivery is retried.
        lastSentSeq = ball.seq;
      } catch {
        socket.terminate();
        cleanup();
      }
    };

    unsubscribe = subscribeToMatch(matchId, (ball) => {
      if (!active || ball.seq <= lastSentSeq) return;

      if (replaying) {
        if (bufferedEvents.length >= MAX_BUFFERED_EVENTS) {
          socket.close(1013, "Replay buffer is full; reconnect to replay");
          cleanup();
          return;
        }
        bufferedEvents.push(ball);
        return;
      }

      sendBall(ball);
    });

    const replay = async (): Promise<void> => {
      const [match] = await db
        .select({ id: matches.id })
        .from(matches)
        .where(eq(matches.id, matchId))
        .limit(1);

      if (!match) {
        socket.close(1008, "Unknown match");
        cleanup();
        return;
      }

      const [latestBall] = await db
        .select({ seq: balls.seq })
        .from(balls)
        .where(eq(balls.matchId, matchId))
        .orderBy(desc(balls.seq))
        .limit(1);
      const highWaterSeq = latestBall?.seq ?? 0;
      let cursor = lastSentSeq;

      while (active && cursor < highWaterSeq) {
        const rows = await db
          .select()
          .from(balls)
          .where(
            and(
              eq(balls.matchId, matchId),
              gt(balls.seq, cursor),
              lte(balls.seq, highWaterSeq),
            ),
          )
          .orderBy(asc(balls.seq))
          .limit(REPLAY_PAGE_SIZE);

        if (rows.length === 0) break;

        for (const row of rows) {
          sendBall({ ...row, extraType: row.extraType as Ball["extraType"] });
          cursor = row.seq;
          if (!active) return;
        }

        if (rows.length < REPLAY_PAGE_SIZE) break;
      }

      // A live event can also be present in persisted replay. Sorting and the
      // lastSentSeq check merge both sources without duplicates or reordering.
      bufferedEvents.sort((left, right) => left.seq - right.seq);
      for (const ball of bufferedEvents) {
        sendBall(ball);
        if (!active) return;
      }
      bufferedEvents.length = 0;
      replaying = false;
    };

    void replay().catch((error: unknown) => {
      app.log.error({ err: error, matchId }, "WebSocket replay failed");
      socket.close(1011, "Unable to replay match history");
      cleanup();
    });
  });
};

export default liveRoutes;
