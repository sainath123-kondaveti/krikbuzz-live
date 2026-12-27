import type { Ball } from "./types.js";
import type { ChatMessage } from "../chat/types.js";
import type { RedisMatchBus } from "./redis-bus.js";

export type PredictionScoredEvent = { type: "prediction_scored"; matchId: string; innings: number; over: number };
export type CommentaryReadyEvent = { type: "commentary_ready"; matchId: string; ballId: string; seq: number; text: string };
export type SummaryReadyEvent = { type: "innings_summary_ready"; matchId: string; innings: number };
export type MatchEvent =
  | { type: "ball"; ball: Ball }
  | PredictionScoredEvent
  | CommentaryReadyEvent
  | SummaryReadyEvent
  | { type: "chat_message"; matchId: string; message: ChatMessage };
export type MatchEventListener = (event: MatchEvent) => void;

const listenersByMatch = new Map<string, Set<MatchEventListener>>();
const resetListeners = new Set<() => void>();
let bus: RedisMatchBus | undefined;

export function configureMatchBus(value: RedisMatchBus | undefined) { bus = value; }
export function subscribeToHubReset(listener: () => void) {
  resetListeners.add(listener);
  return () => { resetListeners.delete(listener); };
}
export function resetLocalSockets() {
  for (const listener of [...resetListeners]) listener();
}

export function subscribeToMatch(matchId: string, listener: MatchEventListener): () => void {
  let listeners = listenersByMatch.get(matchId);
  if (!listeners) {
    listeners = new Set();
    listenersByMatch.set(matchId, listeners);
  }
  listeners.add(listener);
  return () => {
    listeners?.delete(listener);
    if (listeners?.size === 0) listenersByMatch.delete(matchId);
  };
}

// Redis deliveries enter here without being published again.
export function receiveMatchEvent(event: MatchEvent): void {
  const matchId = event.type === "ball" ? event.ball.matchId : event.matchId;
  for (const listener of [...(listenersByMatch.get(matchId) ?? [])]) {
    try { listener(event); } catch { /* Isolate broken consumers. */ }
  }
}

function publish(event: MatchEvent): void {
  receiveMatchEvent(event);
  bus?.publish(event);
}

export function publishBall(ball: Ball): void { publish({ type: "ball", ball }); }
export function publishPredictionScored(event: PredictionScoredEvent): void { publish(event); }
export function publishChatMessage(message: ChatMessage): void {
  publish({ type: "chat_message", matchId: message.matchId, message });
}
export function publishCommentaryReady(event: CommentaryReadyEvent): void { publish(event); }
export function publishSummaryReady(event: SummaryReadyEvent): void { publish(event); }
