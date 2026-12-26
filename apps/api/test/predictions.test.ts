import assert from "node:assert/strict";
import test from "node:test";
import { bucketRuns, getNextPredictionTarget, predictionBuckets, scorePrediction, summarizeOver } from "../src/predictions/rules.js";

const ball = (innings: number, overNumber: number, isLegal = true, isWicket = false, totalRuns = 1) =>
  ({ innings, overNumber, isLegal, isWicket, totalRuns });

test("run buckets include boundaries and score exact and adjacent guesses", () => {
  assert.deepEqual([0, 5, 6, 10, 11, 30].map(bucketRuns), ["0-5", "0-5", "6-10", "6-10", "11+", "11+"]);
  assert.throws(() => bucketRuns(-1), RangeError);
  assert.throws(() => bucketRuns(1.5), RangeError);
  assert.deepEqual(predictionBuckets.map((pick) => predictionBuckets.map((actual) => scorePrediction(pick, actual))),
    [[10, 3, 0], [3, 10, 3], [0, 3, 10]]);
});

test("the first delivery locks an over even if it is a wide", () => {
  assert.deepEqual(getNextPredictionTarget([]), { innings: 1, over: 1 });
  const history = [ball(1, 1, false, false, 2), ...Array.from({ length: 5 }, () => ball(1, 1))];
  assert.deepEqual(getNextPredictionTarget(history), { innings: 1, over: 2 });
  const summary = summarizeOver(history, { innings: 1, over: 1 });
  assert.equal(summary.isComplete, false);
  assert.equal(summary.totalRuns, 7);
  history.push(ball(1, 1));
  assert.equal(summarizeOver(history, { innings: 1, over: 1 }).isComplete, true);
  history.push(ball(1, 2, false, false, 1));
  assert.deepEqual(getNextPredictionTarget(history), { innings: 1, over: 3 });
});

test("the tenth wicket ends an over and the final over advances the innings", () => {
  const wickets = Array.from({ length: 10 }, (_, i) => ball(1, Math.floor(i / 6) + 1, true, true, 0));
  assert.equal(summarizeOver(wickets, { innings: 1, over: 2 }).isComplete, true);
  assert.deepEqual(getNextPredictionTarget(wickets), { innings: 2, over: 1 });
  const lastOver = Array.from({ length: 6 }, () => ball(2, 20));
  assert.deepEqual(getNextPredictionTarget(lastOver.slice(0, 1)), { innings: 3, over: 1 });
  assert.deepEqual(getNextPredictionTarget(lastOver), { innings: 3, over: 1 });
});
