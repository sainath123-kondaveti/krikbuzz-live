import type { Ball, NewBallInput } from "./types.js";

export type DemoGeneratorState = {
  innings: number;
  overNumber: number;
  legalBallsInOver: number;
  deliveriesInOver: number;
  wicketsInInnings: number;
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
    };
  }

  if (overComplete) {
    return {
      innings: state.innings,
      overNumber: state.overNumber + 1,
      legalBallsInOver: 0,
      deliveriesInOver: 0,
      wicketsInInnings,
    };
  }

  return {
    innings: state.innings,
    overNumber: state.overNumber,
    legalBallsInOver,
    deliveriesInOver,
    wicketsInInnings,
  };
}

/** Rebuilds generator counters from persisted history after an API restart. */
export function restoreDemoGeneratorState(
  history: readonly Pick<Ball, "seq" | "innings" | "overNumber" | "ballInOver" | "isLegal" | "isWicket">[],
): DemoGeneratorState {
  const orderedHistory = [...history].sort((left, right) => left.seq - right.seq);
  let state = { ...initialDemoGeneratorState };

  for (const [index, ball] of orderedHistory.entries()) {
    if (ball.seq !== index + 1) {
      throw new Error(`Stored demo ball history is missing sequence ${index + 1}`);
    }

    if (
      ball.innings !== state.innings ||
      ball.overNumber !== state.overNumber ||
      ball.ballInOver !== state.deliveriesInOver + 1
    ) {
      throw new Error(`Stored demo ball sequence ${ball.seq} has inconsistent over positions`);
    }

    state = advanceState(state, ball.isLegal, ball.isWicket);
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
  const currentBatter = `Demo Batter ${state.wicketsInInnings + 1}`;
  const currentBowler = `Demo Bowler ${((Math.floor((state.overNumber - 1) / 4)) % 5) + 1}`;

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
  };

  return { delivery, nextState: advanceState(state, isLegal, isWicket) };
}
