import { commentaryOptions, type CommentaryBall } from "../ai/commentary-facts.js";

// This factual line is available immediately, even while the AI job is down.
export function fallbackCommentary(ball: CommentaryBall): string {
  const options = commentaryOptions(ball);
  return options[0] ?? `${ball.isWicket ? "Wicket" : `${ball.totalRuns} runs added`}.`;
}
