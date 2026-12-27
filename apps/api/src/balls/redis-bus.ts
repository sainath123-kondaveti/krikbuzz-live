import { randomUUID } from "node:crypto";
import { createClient } from "redis";
import { z } from "zod";
import type { FastifyBaseLogger } from "fastify";
import type { MatchEvent } from "./event-hub.js";

const channel = "krikbuzz:match-events:v1";
const envelope = z.object({
  origin: z.string().uuid(),
  event: z.record(z.string(), z.unknown()),
});

// Redis is a trusted, private service. Validate routing fields before dispatch.
export function parseBusMessage(raw: string, origin: string): MatchEvent | null {
  try {
    const parsed = envelope.safeParse(JSON.parse(raw));
    if (!parsed.success || parsed.data.origin === origin) return null;
    const event = parsed.data.event;
    if (event.type === "ball") {
      const ball = z.object({ matchId: z.string().min(1), seq: z.number().int().positive(),
        id: z.string().uuid() }).passthrough().safeParse(event.ball);
      return ball.success ? event as unknown as MatchEvent : null;
    }
    if (!["prediction_scored", "commentary_ready", "chat_message", "innings_summary_ready"].includes(String(event.type)) ||
      typeof event.matchId !== "string" || !event.matchId.length) return null;
    return event as unknown as MatchEvent;
  } catch { return null; }
}

export type RedisMatchBus = ReturnType<typeof createRedisMatchBus>;

export function createRedisMatchBus(url: string, logger: FastifyBaseLogger,
  receive: (event: MatchEvent) => void, onDisconnect: () => void) {
  const origin = randomUUID();
  let started = false;
  const publisher = createClient({ url, disableOfflineQueue: true, socket: {
    connectTimeout: 5000,
    reconnectStrategy: (retries) => started ? Math.min(5000, 100 * 2 ** Math.min(retries, 6)) : false,
  } });
  const subscriber = publisher.duplicate();
  let stopping = false;
  const disconnected = (error: Error) => {
    if (!stopping) {
      logger.warn({ errorName: error.name }, "Redis connection interrupted");
      onDisconnect();
    }
  };
  publisher.on("error", disconnected);
  subscriber.on("error", disconnected);
  return {
    async start() {
      await Promise.all([publisher.connect(), subscriber.connect()]);
      await subscriber.subscribe(channel, (raw) => {
        const event = parseBusMessage(raw, origin);
        if (event) receive(event);
      });
      started = true;
      logger.info("Redis match pub/sub connected");
    },
    publish(event: MatchEvent) {
      // Local delivery happens immediately. Redis preserves command order on
      // this connection and the origin prevents duplicate local delivery.
      void publisher.publish(channel, JSON.stringify({ origin, event })).catch((error: Error) => {
        if (!stopping) {
          logger.error({ errorName: error.name }, "Redis event publish failed");
          onDisconnect();
        }
      });
    },
    async stop() {
      stopping = true;
      await Promise.all([subscriber, publisher].map(async (client) => {
        if (client.isOpen) await client.close().catch(() => client.destroy());
      }));
    },
  };
}
