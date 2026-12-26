import type { Ball } from "./types.js";
import type { ChatMessage } from "../chat/types.js";

export type PredictionScoredEvent = {
  type: "prediction_scored";
  matchId: string;
  innings: number;
  over: number;
};
export type CommentaryReadyEvent = {
  type: "commentary_ready";
  matchId: string;
  ballId: string;
  seq: number;
  text: string;
};
export type MatchEvent =
  | { type: "ball"; ball: Ball }
  | PredictionScoredEvent
  | CommentaryReadyEvent
  | { type: "chat_message"; matchId: string; message: ChatMessage };
export type MatchEventListener = (event: MatchEvent) => void;

const listenersByMatch = new Map<string, Set<MatchEventListener>>();

export function subscribeToMatch(matchId: string, listener: MatchEventListener): () => void {
  let listeners = listenersByMatch.get(matchId);

  if (!listeners) {
    listeners = new Set<MatchEventListener>();
    listenersByMatch.set(matchId, listeners);
  }

  listeners.add(listener);

  return () => {
    listeners?.delete(listener);
    if (listeners?.size === 0) listenersByMatch.delete(matchId);
  };
}

function publishMatchEvent(matchId: string, event: MatchEvent): void {
  const listeners = listenersByMatch.get(matchId);
  if (!listeners) return;

  for (const listener of [...listeners]) {
    try {
      listener(event);
    } catch {
      // One broken socket must not prevent delivery to the other subscribers.
    }
  }
}

export function publishBall(ball: Ball): void {
  publishMatchEvent(ball.matchId, { type: "ball", ball });
}

export function publishPredictionScored(event: PredictionScoredEvent): void {
  publishMatchEvent(event.matchId, event);
}

export function publishChatMessage(message: ChatMessage): void {
  publishMatchEvent(message.matchId, { type: "chat_message", matchId: message.matchId, message });
}

export function publishCommentaryReady(event: CommentaryReadyEvent): void {
  publishMatchEvent(event.matchId, event);
}
