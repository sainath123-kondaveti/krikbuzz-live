import type { Ball } from "../balls/types.js";

export type CommentaryBall = Pick<Ball,
  "batter" | "bowler" | "batterRuns" | "extras" | "extraType" | "totalRuns" |
  "isLegal" | "isWicket" | "dismissedBatter" | "deliveryDetail"
>;

export function commentaryOptions(ball: CommentaryBall): string[] {
  const detail = ball.deliveryDetail;
  if (detail) {
    const { batter, bowler, totalRuns } = ball;
    const length = detail.lineLength;
    if (ball.isWicket && detail.dismissal && ball.dismissedBatter) {
      const dismissal = detail.dismissal === "lbw" ? "trapped lbw" : detail.dismissal === "bowled" ? "bowled" : "caught";
      const options = [
        `${bowler} to ${batter}, ${length}. Wicket! ${ball.dismissedBatter} is ${dismissal}.`,
        `Wicket for ${bowler}! ${ball.dismissedBatter} is ${dismissal} on a delivery ${length}.`,
      ].filter((text) => text.length <= 200);
      if (options.length) return options;
    }
    if (detail.shot && !ball.extraType && !ball.isWicket) {
      const result = totalRuns === 0 ? "No run." : totalRuns === 4 ? "Four runs!" : totalRuns === 6 ? "Six runs!"
        : `${totalRuns} run${totalRuns === 1 ? "" : "s"}.`;
      const options = [
        `${bowler} to ${batter}, ${length}. ${batter} ${detail.shot}. ${result}`,
        `${batter} ${detail.shot} off ${bowler}, ${length}. ${result}`,
      ].filter((text) => text.length <= 200);
      if (options.length) return options;
    }
  }
  const runs = ball.totalRuns;
  const runLabel = `${runs} run${runs === 1 ? "" : "s"}`;
  const options: string[] = [];
  if (ball.isWicket) {
    options.push("Wicket!");
    if (ball.dismissedBatter) options.push(`Wicket! ${ball.dismissedBatter} is dismissed.`);
  } else {
    if (runs === 0) options.push("No runs.");
    if (runs === 4 && ball.extras === 0) options.push("Four runs.");
    if (runs === 6 && ball.extras === 0) options.push("Six runs.");
    options.push(`${runLabel} added.`);
    if (ball.extraType === "wide") options.push(`Wide ball, ${runLabel} added.`);
    if (ball.extraType === "no_ball") options.push(`No-ball, ${runLabel} added.`);
    if (ball.extraType === "bye") options.push(`Byes, ${runLabel} added.`);
    if (ball.extraType === "leg_bye") options.push(`Leg-byes, ${runLabel} added.`);
    if (ball.extras === 0 && ball.batterRuns > 0) {
      options.push(`${ball.batter} scores ${runLabel} off ${ball.bowler}.`);
    }
  }
  return [...new Set(options.filter((text) => text.length <= 200))];
}
