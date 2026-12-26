import type { Ball } from "./types.js";

export type BallListener = (ball: Ball) => void;

const listenersByMatch = new Map<string, Set<BallListener>>();

export function subscribeToMatch(matchId: string, listener: BallListener): () => void {
  let listeners = listenersByMatch.get(matchId);

  if (!listeners) {
    listeners = new Set<BallListener>();
    listenersByMatch.set(matchId, listeners);
  }

  listeners.add(listener);

  return () => {
    listeners?.delete(listener);
    if (listeners?.size === 0) listenersByMatch.delete(matchId);
  };
}

export function publishBall(ball: Ball): void {
  const listeners = listenersByMatch.get(ball.matchId);
  if (!listeners) return;

  for (const listener of [...listeners]) {
    try {
      listener(ball);
    } catch {
      // One broken socket must not prevent delivery to the other subscribers.
    }
  }
}
