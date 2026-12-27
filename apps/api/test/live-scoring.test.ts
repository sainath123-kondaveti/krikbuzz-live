import assert from "node:assert/strict";
import test from "node:test";
import {
  createNextDemoDelivery, createSeededRandom, initialDemoGeneratorState,
  restoreDemoGeneratorPage, restoreDemoGeneratorState,
} from "../src/balls/demo-generator.js";
import { calculateInningsScore as serverScore } from "../src/balls/scoring.js";
import { addDeliveryToScore, calculateInningsScore } from "../../web/app/scoring.js";
import type { Ball } from "../src/balls/types.js";

test("strike rotates on singles and at the end of an over, and wickets introduce the next batter", () => {
  let state = { ...initialDemoGeneratorState };
  const single = createNextDemoDelivery(state, () => 0.4);
  assert.equal(single.delivery.batter, "Ruturaj Gaikwad");
  state = single.nextState;
  assert.equal(createNextDemoDelivery(state, () => 0.1).delivery.batter, "Sanju Samson");

  const lastBall = createNextDemoDelivery({ ...state, legalBallsInOver: 5 }, () => 0.1);
  assert.equal(lastBall.nextState.strikerIndex, 0);
  const wicket = createNextDemoDelivery(state, () => 0);
  assert.equal(wicket.nextState.strikerIndex, 2);
  assert.equal(wicket.nextState.nonStrikerIndex, 0);
  const wide = createNextDemoDelivery(state, () => 0.03);
  assert.equal(wide.nextState.strikerIndex, state.strikerIndex);
  assert.equal(wide.nextState.legalBallsInOver, state.legalBallsInOver);
});

test("incremental scores and paged restoration match full history across innings", () => {
  const random = createSeededRandom(42);
  let state = { ...initialDemoGeneratorState };
  let score = calculateInningsScore([]);
  const history: Ball[] = [];
  for (let seq = 1; seq <= 1500; seq++) {
    const generated = createNextDemoDelivery(state, random);
    state = generated.nextState;
    const ball: Ball = { ...generated.delivery, id: String(seq), matchId: "demo", seq, createdAt: new Date(0) };
    history.push(ball);
    score = addDeliveryToScore(score, { ...ball, createdAt: ball.createdAt.toISOString() });
    if (seq % 50 === 0) assert.deepEqual(score, serverScore(history));
  }
  let restored = { ...initialDemoGeneratorState };
  for (let offset = 0; offset < history.length; offset += 100) {
    restored = restoreDemoGeneratorPage(history.slice(offset, offset + 100), restored, offset);
  }
  assert.deepEqual(restored, state);
  assert.deepEqual(restoreDemoGeneratorState(history), state);
  assert.throws(() => restoreDemoGeneratorPage(history.slice(1, 2), initialDemoGeneratorState, 0));
});

test("restores legacy repeated display positions across page boundaries", () => {
  let state = { ...initialDemoGeneratorState };
  const history: Ball[] = [];
  for (let index = 0; index < 8; index++) {
    const generated = createNextDemoDelivery(state, () => 0.1);
    state = generated.nextState;
    history.push({ ...generated.delivery, id: String(index), matchId: "demo",
      seq: index + 1, createdAt: new Date(0) });
  }
  // A legacy writer recorded a second event at position 2.
  history.splice(2, 0, { ...history[1], id: "duplicate" });
  history.forEach((ball, index) => { ball.seq = index + 1; });
  const firstPage = restoreDemoGeneratorPage(history.slice(0, 3), initialDemoGeneratorState, 0);
  assert.deepEqual(restoreDemoGeneratorPage(history.slice(3), firstPage, 3), state);
  assert.deepEqual(restoreDemoGeneratorState(history), state);
  assert.throws(() => restoreDemoGeneratorPage([{ ...history[3], ballInOver: 9 }], firstPage, 3));
});
