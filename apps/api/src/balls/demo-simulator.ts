import { and, asc, desc, eq, gt } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { db } from "../db/client.js";
import { balls, matches } from "../db/schema.js";
import { publishBall, publishPredictionScored, publishSummaryReady } from "./event-hub.js";
import { persistBall } from "./persist-ball.js";
import {
  createNextDemoDelivery,
  restoreDemoGeneratorPage,
  initialDemoGeneratorState,
  type DemoGeneratorState,
} from "./demo-generator.js";
import type { Ball } from "./types.js";
import { createSimulatorLease } from "./simulator-lease.js";

const DEMO_MATCH_ID = "demo";
const TICK_INTERVAL_MS = 2_500;

export type DemoSimulator = {
  start: () => void;
  stop: () => Promise<void>;
  simulateOnce: (matchId: string) => Promise<Ball | null>;
};

export function createDemoSimulator(logger: FastifyBaseLogger): DemoSimulator {
  const lease = createSimulatorLease();
  const states = new Map<string, { state: DemoGeneratorState; seq: number }>();
  let stopped = true;
  let timer: NodeJS.Timeout | undefined;
  let tick: Promise<void> = Promise.resolve();
  let operation: Promise<void> = Promise.resolve();

  const loadState = async (matchId: string): Promise<{ state: DemoGeneratorState; seq: number } | null> => {
    const [match] = await db
      .select({ id: matches.id })
      .from(matches)
      .where(eq(matches.id, matchId))
      .limit(1);

    if (!match) {
      return null;
    }

    let restoredState = { ...initialDemoGeneratorState };
    let lastSeq = 0;
    for (;;) {
      const page = await db.select({ seq: balls.seq, innings: balls.innings,
        overNumber: balls.overNumber, ballInOver: balls.ballInOver,
        isLegal: balls.isLegal, isWicket: balls.isWicket,
        batter: balls.batter, batterRuns: balls.batterRuns, extras: balls.extras, extraType: balls.extraType,
      }).from(balls).where(and(eq(balls.matchId, matchId), gt(balls.seq, lastSeq)))
        .orderBy(asc(balls.seq)).limit(1000);
      restoredState = restoreDemoGeneratorPage(page, restoredState, lastSeq);
      lastSeq = page.at(-1)?.seq ?? lastSeq;
      if (page.length < 1000) break;
    }
    logger.info(
      { matchId, lastSeq },
      "Demo simulator state restored",
    );
    return { state: restoredState, seq: lastSeq };
  };

  const persistNextBall = async (matchId: string, paced: boolean): Promise<Ball | null> => {
    let state = states.get(matchId);

    if (!state) {
      state = await loadState(matchId) ?? undefined;
      if (!state) return null;
      states.set(matchId, state);
    }

    const generated = createNextDemoDelivery(state.state);
    const result = await persistBall(matchId, generated.delivery, state.seq, paced ? 2400 : 0);

    if (!result) {
      // A paced tick can be skipped because another instance just wrote.
      // Reload only if our generator is actually behind.
      const [last] = await db.select({ seq: balls.seq }).from(balls)
        .where(eq(balls.matchId, matchId)).orderBy(desc(balls.seq)).limit(1);
      if ((last?.seq ?? 0) !== state.seq) states.delete(matchId);
      return null;
    }

    const savedBall = result.ball;

    // Advance counters only after persistence succeeds. Failed writes leave the
    // generator at the same delivery position for its next attempt.
    states.set(matchId, { state: generated.nextState, seq: savedBall.seq });
    publishBall(savedBall);
    if (result.inningsCompleted) publishSummaryReady({
      type: "innings_summary_ready", matchId, innings: savedBall.innings,
    });
    if (result.predictionScored) {
      publishPredictionScored({
        type: "prediction_scored",
        matchId,
        ...result.predictionScored,
      });
    }
    logger.info(
      { matchId: savedBall.matchId, seq: savedBall.seq, totalRuns: savedBall.totalRuns },
      "Demo ball persisted",
    );
    return savedBall;
  };

  const simulateOnce = (matchId: string, paced = false): Promise<Ball | null> => {
    const currentOperation = operation.then(() => persistNextBall(matchId, paced));
    operation = currentOperation.then(
      () => undefined,
      () => undefined,
    );
    return currentOperation;
  };

  const scheduleNextTick = (): void => {
    if (stopped) return;
    timer = setTimeout(() => { tick = runTick(); }, TICK_INTERVAL_MS);
  };

  const runTick = async (): Promise<void> => {
    if (stopped) return;

    try {
      if (await lease.acquire()) await simulateOnce(DEMO_MATCH_ID, true);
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
      tick = runTick();
    },
    async stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      await tick;
      await operation;
      await lease.release().catch(() => {});
    },
    simulateOnce,
  };
}
