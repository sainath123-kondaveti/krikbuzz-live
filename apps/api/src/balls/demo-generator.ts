import type { Ball, NewBallInput } from "./types.js";
import { demoTeams, getDemoPlayers } from "./ipl-teams.js";
import { simulateDeliveryDetail } from "./delivery-detail.js";

export type DemoGeneratorState = {
  innings: number;
  overNumber: number;
  legalBallsInOver: number;
  deliveriesInOver: number;
  wicketsInInnings: number;
  strikerIndex: number;
  nonStrikerIndex: number;
};

export type GeneratedDemoDelivery = {
  delivery: NewBallInput;
  nextState: DemoGeneratorState;
};

export const initialDemoGeneratorState: DemoGeneratorState = {
  innings: 1,
  overNumber: 1,
  legalBallsInOver: 0,
  deliveriesInOver: 0,
  wicketsInInnings: 0,
  strikerIndex: 0,
  nonStrikerIndex: 1,
};

/** A small deterministic PRNG for repeatable local simulator runs. */
export function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;

  if (state === 0) {
    state = 0x6d2b79f5;
  }

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function advanceState(
  state: DemoGeneratorState,
  isLegal: boolean,
  isWicket: boolean,
  runningRuns: number,
): DemoGeneratorState {
  const legalBallsInOver = state.legalBallsInOver + Number(isLegal);
  const wicketsInInnings = state.wicketsInInnings + Number(isWicket);
  const deliveriesInOver = state.deliveriesInOver + 1;
  const overComplete = legalBallsInOver >= 6;

  if (wicketsInInnings >= 10 || (state.overNumber >= 20 && overComplete)) {
    return {
      innings: state.innings + 1,
      overNumber: 1,
      legalBallsInOver: 0,
      deliveriesInOver: 0,
      wicketsInInnings: 0,
      strikerIndex: 0,
      nonStrikerIndex: 1,
    };
  }

  let strikerIndex = isWicket ? wicketsInInnings + 1 : state.strikerIndex;
  let nonStrikerIndex = state.nonStrikerIndex;
  // Odd runs and the end of an over each change the striker.
  if ((!isWicket && runningRuns % 2 === 1) !== overComplete) {
    [strikerIndex, nonStrikerIndex] = [nonStrikerIndex, strikerIndex];
  }

  if (overComplete) {
    return {
      innings: state.innings,
      overNumber: state.overNumber + 1,
      legalBallsInOver: 0,
      deliveriesInOver: 0,
      wicketsInInnings,
      strikerIndex,
      nonStrikerIndex,
    };
  }

  return {
    innings: state.innings,
    overNumber: state.overNumber,
    legalBallsInOver,
    deliveriesInOver,
    wicketsInInnings,
    strikerIndex,
    nonStrikerIndex,
  };
}

type RestoreBall = Pick<Ball, "seq" | "innings" | "overNumber" | "ballInOver" | "isLegal" | "isWicket" | "batter" | "batterRuns" | "extras"> & { extraType: string | null };

function getRunningRuns(ball: Pick<RestoreBall, "batterRuns" | "extras" | "extraType">) {
  return ball.batterRuns + ball.extras - Number(ball.extraType === "wide" || ball.extraType === "no_ball");
}

/** Rebuilds generator counters from persisted history after an API restart. */
export function restoreDemoGeneratorState(
  history: readonly RestoreBall[],
): DemoGeneratorState {
  const orderedHistory = [...history].sort((left, right) => left.seq - right.seq);
  return restoreDemoGeneratorPage(orderedHistory, initialDemoGeneratorState, 0);
}

export function restoreDemoGeneratorPage(
  history: readonly RestoreBall[],
  initial: DemoGeneratorState,
  previousSeq: number,
): DemoGeneratorState {
  let state = { ...initial };

  for (const ball of history) {
    if (ball.seq !== previousSeq + 1) {
      throw new Error(`Stored demo ball history is missing sequence ${previousSeq + 1}`);
    }

    // Older deployments could persist two deliveries at the same display
    // position. Keep both events in history, but use the repeated position
    // only once when reconstructing the over's legal-ball counter.
    const repeatedPosition = state.deliveriesInOver > 0 &&
      ball.innings === state.innings && ball.overNumber === state.overNumber &&
      ball.ballInOver === state.deliveriesInOver;

    if (
      ball.innings !== state.innings ||
      ball.overNumber !== state.overNumber ||
      (!repeatedPosition && ball.ballInOver !== state.deliveriesInOver + 1)
    ) {
      throw new Error(`Stored demo ball sequence ${ball.seq} has inconsistent over positions`);
    }

    // Older demo deliveries did not rotate strike. Reconcile the recorded
    // striker before advancing so existing history can still be restored.
    const lineup = (state.innings % 2 === 1 ? demoTeams.csk : demoTeams.rcb).batters as readonly string[];
    const recordedIndex = lineup.indexOf(ball.batter);
    if (recordedIndex >= 0 && recordedIndex !== state.strikerIndex) {
      if (recordedIndex === state.nonStrikerIndex) {
        [state.strikerIndex, state.nonStrikerIndex] = [state.nonStrikerIndex, state.strikerIndex];
      } else {
        state.strikerIndex = recordedIndex;
      }
    }
    const next = advanceState(state, repeatedPosition ? false : ball.isLegal, ball.isWicket, getRunningRuns(ball));
    if (repeatedPosition && next.innings === state.innings && next.overNumber === state.overNumber) {
      next.deliveriesInOver = state.deliveriesInOver;
    }
    state = next;
    previousSeq = ball.seq;
  }

  return state;
}

/**
 * Creates one valid delivery and advances the demo innings state.
 * `ballInOver` is the delivery ordinal, so wides and no-balls use a position
 * even though they do not advance `legalBallsInOver`.
 */
export function createNextDemoDelivery(
  state: DemoGeneratorState,
  random: () => number = Math.random,
): GeneratedDemoDelivery {
  const roll = Math.floor(random() * 100);
  const { bowler: currentBowler } = getDemoPlayers(
    state.innings, state.wicketsInInnings, state.overNumber,
  );
  const lineup = state.innings % 2 === 1 ? demoTeams.csk : demoTeams.rcb;
  const currentBatter = lineup.batters[state.strikerIndex];

  let batterRuns = 0;
  let extras = 0;
  let extraType: NewBallInput["extraType"] = null;
  let isLegal = true;
  let isWicket = false;

  if (roll < 2) {
    isWicket = true;
  } else if (roll < 6) {
    extras = 1;
    extraType = "wide";
    isLegal = false;
  } else if (roll < 8) {
    extras = 1;
    extraType = "no_ball";
    batterRuns = [0, 1, 4][Math.floor(random() * 3)] ?? 0;
    isLegal = false;
  } else if (roll < 33) {
    batterRuns = 0;
  } else if (roll < 68) {
    batterRuns = 1;
  } else if (roll < 85) {
    batterRuns = 2;
  } else if (roll < 89) {
    batterRuns = 3;
  } else if (roll < 97) {
    batterRuns = 4;
  } else {
    batterRuns = 6;
  }

  const delivery: NewBallInput = {
    innings: state.innings,
    overNumber: state.overNumber,
    ballInOver: state.deliveriesInOver + 1,
    batter: currentBatter,
    bowler: currentBowler,
    batterRuns,
    extras,
    extraType,
    totalRuns: batterRuns + extras,
    isLegal,
    isWicket,
    dismissedBatter: isWicket ? currentBatter : null,
    deliveryDetail: extraType ? null : simulateDeliveryDetail(batterRuns, isWicket, random),
  };

  return { delivery, nextState: advanceState(state, isLegal, isWicket, getRunningRuns(delivery)) };
}
