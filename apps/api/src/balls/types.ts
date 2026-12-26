import type { DeliveryDetail } from "./delivery-detail.js";

/** Extra runs that are recorded separately from the batter's runs. */
export type ExtraType = "wide" | "no_ball" | "bye" | "leg_bye";

/**
 * Public, persisted representation of one delivery.
 *
 * `seq` is unique and increasing within a match, not across all matches.
 * `ballInOver` is the delivery's display position; `isLegal` determines
 * whether it counts toward the six legal balls in an over.
 */
export type Ball = {
  id: string;
  matchId: string;
  seq: number;
  innings: number;
  overNumber: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  batterRuns: number;
  extras: number;
  extraType: ExtraType | null;
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  dismissedBatter: string | null;
  createdAt: Date;
  commentary?: string | null;
  commentarySource?: "ai" | "fallback" | null;
  deliveryDetail?: DeliveryDetail | null;
};

/** Fields needed to create a delivery before the API assigns its identity. */
export type NewBallInput = {
  innings: number;
  overNumber: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  batterRuns: number;
  extras: number;
  extraType: ExtraType | null;
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  dismissedBatter: string | null;
  deliveryDetail?: DeliveryDetail | null;
};
