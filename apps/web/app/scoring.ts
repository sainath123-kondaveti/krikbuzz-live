import type { Ball } from "./use-live-feed";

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

/** Applies cricket scoring semantics to the delivered event history. */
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

  return {
    innings,
    runs,
    wickets,
    legalBalls,
    overs: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
    runRate: legalBalls === 0 ? null : Number(((runs * 6) / legalBalls).toFixed(2)),
    currentOverNumber,
    currentOverDeliveries,
  };
}
