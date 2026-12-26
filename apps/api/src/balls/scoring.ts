import type { Ball } from "./types.js";

export type InningsScore = {
  innings: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number | null;
  currentOverNumber: number;
  currentOverDeliveries: number;
};

export function formatInningsScore(input: {
  innings: number; runs: number; wickets: number; legalBalls: number;
  currentOverNumber: number; currentOverDeliveries: number;
}): InningsScore {
  return {
    ...input,
    overs: `${Math.floor(input.legalBalls / 6)}.${input.legalBalls % 6}`,
    runRate: input.legalBalls === 0 ? null : Number(((input.runs * 6) / input.legalBalls).toFixed(2)),
  };
}

/** Calculates the current innings from persisted delivery events. */
export function calculateInningsScore(deliveries: readonly Ball[]): InningsScore {
  const lastDelivery = deliveries.at(-1);
  const innings = lastDelivery?.innings ?? 1;
  const inningsDeliveries = deliveries.filter((ball) => ball.innings === innings);
  const runs = inningsDeliveries.reduce((total, ball) => total + ball.totalRuns, 0);
  const wickets = inningsDeliveries.reduce(
    (total, ball) => total + Number(ball.isWicket),
    0,
  );
  const legalBalls = inningsDeliveries.reduce(
    (total, ball) => total + Number(ball.isLegal),
    0,
  );
  const currentOverNumber = inningsDeliveries.at(-1)?.overNumber ?? 1;
  const currentOverDeliveries = inningsDeliveries.filter(
    (ball) => ball.overNumber === currentOverNumber,
  ).length;

  return formatInningsScore({
    innings,
    runs,
    wickets,
    legalBalls,
    currentOverNumber,
    currentOverDeliveries,
  });
}
