import type { MatchIntent } from "../ai/adapter.js";

// A narrow, complete-question grammar keeps an LLM from silently turning a
// question about another match, player, or time period into a current statistic.
export function supportedQuestionIntent(question: string): Exclude<MatchIntent, "unsupported"> | null {
  const text = question.toLowerCase().trim().replace(/[?.!]+$/, "").replace(/\s+/g, " ");
  const patterns: [Exclude<MatchIntent, "unsupported">, RegExp][] = [
    ["current_score", /^(?:what is|what's|tell me|show me) (?:the )?(?:current |live )?score(?: right now| now| in this innings)?$|^(?:current|live) score$/],
    ["top_scorer", /^(?:who is|who's|who was) (?:the )?(?:top scorer|highest scorer)(?: in (?:this|the current) innings)?$|^who has scored the most runs(?: in (?:this|the current) innings)?$/],
    ["legal_balls", /^how many legal balls (?:have been bowled|has been bowled|are bowled)(?: in (?:this|the current) innings)?$/],
    ["last_over", /^how many runs (?:came|were scored) in (?:the )?last completed over$/],
    ["last_dismissal", /^who (?:was|is) (?:the )?last (?:dismissed|batter dismissed)$|^who was dismissed last$/],
  ];
  return patterns.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}
