import type { Ball } from "./use-live-feed";

export function describeBall(ball: Ball): string {
  if (ball.isWicket) return `Wicket: ${ball.dismissedBatter ?? ball.batter} out`;
  if (ball.extraType === "wide") return `Wide, ${ball.extras} extra run${ball.extras === 1 ? "" : "s"}`;
  if (ball.extraType === "no_ball") return `No-ball, ${ball.totalRuns} total run${ball.totalRuns === 1 ? "" : "s"}`;
  if (ball.extraType === "bye" || ball.extraType === "leg_bye") return `${ball.extras} ${ball.extraType.replace("_", "-")} run${ball.extras === 1 ? "" : "s"}`;
  if (ball.batterRuns === 4) return "Four runs";
  if (ball.batterRuns === 6) return "Six runs";
  if (ball.batterRuns === 0) return "Dot ball";
  return `${ball.batterRuns} run${ball.batterRuns === 1 ? "" : "s"}`;
}

export function commentaryText(ball: Ball): string {
  if (ball.commentary) return ball.commentary;
  const detail = ball.deliveryDetail;
  if (!detail) return `${ball.bowler} to ${ball.batter}. ${describeBall(ball)}.`;
  if (ball.isWicket && detail.dismissal) {
    const dismissal = detail.dismissal === "lbw" ? "trapped lbw" : detail.dismissal;
    return `${ball.bowler} to ${ball.batter}, ${detail.lineLength}. Wicket! ${ball.dismissedBatter ?? ball.batter} is ${dismissal}.`;
  }
  return `${ball.bowler} to ${ball.batter}, ${detail.lineLength}. ${ball.batter} ${detail.shot ?? "plays it"}. ${describeBall(ball)}.`;
}
