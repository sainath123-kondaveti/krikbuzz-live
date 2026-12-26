import { asc, eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { db } from "../db/client.js";
import { balls, matches } from "../db/schema.js";
import { publishBall } from "./event-hub.js";
import { persistBall } from "./persist-ball.js";
import {
  createNextDemoDelivery,
  restoreDemoGeneratorState,
  type DemoGeneratorState,
} from "./demo-generator.js";
import type { Ball } from "./types.js";

const DEMO_MATCH_ID = "demo";
const TICK_INTERVAL_MS = 2_500;

export type DemoSimulator = {
  start: () => void;
  stop: () => void;
  simulateOnce: (matchId: string) => Promise<Ball | null>;
};

export function createDemoSimulator(logger: FastifyBaseLogger): DemoSimulator {
  const states = new Map<string, DemoGeneratorState>();
  let stopped = true;
  let timer: NodeJS.Timeout | undefined;
  let operation: Promise<void> = Promise.resolve();

  const loadState = async (matchId: string): Promise<DemoGeneratorState | null> => {
    const [match] = await db
      .select({ id: matches.id })
      .from(matches)
      .where(eq(matches.id, matchId))
      .limit(1);

    if (!match) {
      return null;
    }

    const history = await db
      .select({
        seq: balls.seq,
        innings: balls.innings,
        overNumber: balls.overNumber,
        ballInOver: balls.ballInOver,
        isLegal: balls.isLegal,
        isWicket: balls.isWicket,
      })
      .from(balls)
      .where(eq(balls.matchId, matchId))
      .orderBy(asc(balls.seq));

    const restoredState = restoreDemoGeneratorState(history);
    logger.info(
      { matchId, lastSeq: history.at(-1)?.seq ?? 0 },
      "Demo simulator state restored",
    );
    return restoredState;
  };

  const persistNextBall = async (matchId: string): Promise<Ball | null> => {
    let state = states.get(matchId);

    if (!state) {
      state = await loadState(matchId) ?? undefined;
      if (!state) return null;
      states.set(matchId, state);
    }

    const generated = createNextDemoDelivery(state);
    const savedBall = await persistBall(matchId, generated.delivery);

    if (!savedBall) {
      states.delete(matchId);
      return null;
    }

    // Advance counters only after persistence succeeds. Failed writes leave the
    // generator at the same delivery position for its next attempt.
    states.set(matchId, generated.nextState);
    publishBall(savedBall);
    logger.info(
      { matchId: savedBall.matchId, seq: savedBall.seq, totalRuns: savedBall.totalRuns },
      "Demo ball persisted",
    );
    return savedBall;
  };

  const simulateOnce = (matchId: string): Promise<Ball | null> => {
    const currentOperation = operation.then(() => persistNextBall(matchId));
    operation = currentOperation.then(
      () => undefined,
      () => undefined,
    );
    return currentOperation;
  };

  const scheduleNextTick = (): void => {
    if (stopped) return;
    timer = setTimeout(() => void runTick(), TICK_INTERVAL_MS);
  };

  const runTick = async (): Promise<void> => {
    if (stopped) return;

    try {
      await simulateOnce(DEMO_MATCH_ID);
    } catch (error) {
      logger.error({ err: error, matchId: DEMO_MATCH_ID }, "Demo simulator tick failed");
    } finally {
      scheduleNextTick();
    }
  };

  return {
    start() {
      if (!stopped) return;
      stopped = false;
      void runTick();
    },
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
    simulateOnce,
  };
}
