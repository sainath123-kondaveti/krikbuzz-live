import assert from "node:assert/strict";
import test from "node:test";
import { commentaryOptions } from "../src/ai/commentary-facts.js";
import { retryDelayMs } from "../src/commentary/worker.js";
import { isCommentaryHighlight } from "../src/commentary/priority.js";
import { publishCommentaryReady, subscribeToMatch, type MatchEvent } from "../src/balls/event-hub.js";
import { deliveryDetailSchema, simulateDeliveryDetail } from "../src/balls/delivery-detail.js";

const ball = {
  batter: "Batter A", bowler: "Bowler B", batterRuns: 4, extras: 0,
  extraType: null, totalRuns: 4, isLegal: true, isWicket: false, dismissedBatter: null,
} as const;

test("Groq commentary prioritizes wickets and batter boundaries", () => {
  assert.equal(isCommentaryHighlight({ isWicket: true, batterRuns: 0 }), true);
  assert.equal(isCommentaryHighlight({ isWicket: false, batterRuns: 4 }), true);
  assert.equal(isCommentaryHighlight({ isWicket: false, batterRuns: 6 }), true);
  assert.equal(isCommentaryHighlight({ isWicket: false, batterRuns: 1 }), false);
  // Four extras alone are not a boundary off the bat.
  assert.equal(isCommentaryHighlight({ isWicket: false, batterRuns: 0 }), false);
});

test("commentary choices use recorded runs and dismissal facts", () => {
  assert.ok(commentaryOptions(ball).includes("Four runs."));
  const wide = commentaryOptions({ ...ball, batterRuns: 0, extras: 1, totalRuns: 1, extraType: "wide", isLegal: false });
  assert.ok(wide.includes("Wide ball, 1 run added."));
  assert.ok(!wide.includes("Four runs."));
  const wicket = commentaryOptions({ ...ball, batterRuns: 0, totalRuns: 0, isWicket: true, dismissedBatter: "Batter A" });
  assert.ok(wicket.includes("Wicket! Batter A is dismissed."));
  assert.ok(!wicket.includes("No runs."));
});

test("simulated detail produces grounded shot and dismissal commentary", () => {
  const detail = simulateDeliveryDetail(4, false, () => 0);
  assert.ok(deliveryDetailSchema.safeParse(detail).success);
  const options = commentaryOptions({ ...ball, deliveryDetail: detail });
  assert.ok(options.every((line) => line.includes("drives through cover") && line.includes("Four runs")));
  const dismissal = simulateDeliveryDetail(0, true, () => 0);
  const wicket = commentaryOptions({ ...ball, batterRuns: 0, totalRuns: 0, isWicket: true,
    dismissedBatter: "Batter A", deliveryDetail: dismissal });
  assert.ok(wicket.every((line) => line.includes("bowled")));
  assert.equal(dismissal.shot, null);
});

test("retries use bounded exponential backoff", () => {
  assert.deepEqual([1, 2, 3, 6, 20].map(retryDelayMs), [1000, 2000, 4000, 30000, 30000]);
});

test("commentary events stay in the matching room", () => {
  const events: MatchEvent[] = [];
  const other: MatchEvent[] = [];
  const stop = subscribeToMatch("demo", (event) => events.push(event));
  const stopOther = subscribeToMatch("other", (event) => other.push(event));
  const event = { type: "commentary_ready", matchId: "demo", ballId: "ball", seq: 42, text: "Four runs." } as const;
  try {
    publishCommentaryReady(event);
    assert.deepEqual(events, [event]);
    assert.deepEqual(other, []);
  } finally {
    stop();
    stopOther();
  }
});
