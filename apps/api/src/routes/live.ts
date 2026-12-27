import { and, asc, desc, eq, gt, lte } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import {
  subscribeToMatch,
  subscribeToHubReset,
  type MatchEvent,
} from "../balls/event-hub.js";
import type { Ball } from "../balls/types.js";
import { db } from "../db/client.js";
import { ballCommentary, balls, matches } from "../db/schema.js";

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
    let unsubscribeReset = () => {};
    let delivery = Promise.resolve();
    const bufferedEvents: MatchEvent[] = [];

    const cleanup = () => {
      if (!active) return;
      active = false;
      unsubscribe();
      unsubscribeReset();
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

    const sendNonBallEvent = (event: Exclude<MatchEvent, { type: "ball" }>): void => {
      if (!active) return;

      if (socket.readyState !== socket.OPEN || socket.bufferedAmount > MAX_SOCKET_BUFFER_BYTES) {
        socket.close(1013, "Slow consumer; reconnect to refresh");
        cleanup();
        return;
      }

      try {
        socket.send(JSON.stringify(event), (error) => {
          if (error) {
            socket.terminate();
            cleanup();
          }
        });
      } catch {
        socket.terminate();
        cleanup();
      }
    };

    const sendEvent = async (event: MatchEvent): Promise<void> => {
      if (event.type === "ball") {
        // Pub/sub can lose a message during a connection interruption or
        // deliver events from different publishers out of sequence.
        while (active && lastSentSeq + 1 < event.ball.seq) {
          const rows = await db.select({ ball: balls, commentary: ballCommentary.text,
            commentarySource: ballCommentary.source }).from(balls)
            .leftJoin(ballCommentary, eq(ballCommentary.ballId, balls.id))
            .where(and(eq(balls.matchId, matchId), gt(balls.seq, lastSentSeq), lte(balls.seq, event.ball.seq)))
            .orderBy(asc(balls.seq)).limit(REPLAY_PAGE_SIZE);
          if (!rows.length || rows[0].ball.seq !== lastSentSeq + 1) {
            socket.close(1013, "Sequence gap; reconnect to replay");
            cleanup();
            return;
          }
          for (const row of rows) sendBall({ ...row.ball, extraType: row.ball.extraType as Ball["extraType"],
            commentary: row.commentary, commentarySource: row.commentarySource as Ball["commentarySource"] });
        }
        sendBall(event.ball);
      } else {
        sendNonBallEvent(event);
      }
    };

    unsubscribeReset = subscribeToHubReset(() => {
      socket.close(1013, "Live connection interrupted; reconnect to replay");
      cleanup();
    });
    unsubscribe = subscribeToMatch(matchId, (event) => {
      if (!active) return;

      if (replaying) {
        if (bufferedEvents.length >= MAX_BUFFERED_EVENTS) {
          socket.close(1013, "Replay buffer is full; reconnect to replay");
          cleanup();
          return;
        }
        bufferedEvents.push(event);
        return;
      }

      delivery = delivery.then(() => sendEvent(event)).catch((error: unknown) => {
        app.log.error({ err: error, matchId }, "WebSocket event delivery failed");
        socket.close(1011, "Reconnect to replay");
        cleanup();
      });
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
          .select({ ball: balls, commentary: ballCommentary.text, commentarySource: ballCommentary.source })
          .from(balls)
          .leftJoin(ballCommentary, eq(ballCommentary.ballId, balls.id))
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

        for (const { ball, commentary, commentarySource } of rows) {
          sendBall({ ...ball, extraType: ball.extraType as Ball["extraType"], commentary,
            commentarySource: commentarySource as Ball["commentarySource"] });
          cursor = ball.seq;
          if (!active) return;
        }

        if (rows.length < REPLAY_PAGE_SIZE) break;
      }

      // Balls can also appear in persisted replay; sendBall deduplicates them
      // by sequence. Non-ball events are sent in their published order.
      for (const event of bufferedEvents) {
        await sendEvent(event);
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
