/** Boundaries off the bat and wickets are worth the limited Groq budget. */
export function isCommentaryHighlight(ball: { isWicket: boolean; batterRuns: number }): boolean {
  return ball.isWicket || ball.batterRuns === 4 || ball.batterRuns === 6;
}
