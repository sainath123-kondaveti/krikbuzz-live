"use client";

import { useState } from "react";
import { commentaryText, describeBall } from "./ball-commentary";
import type { Ball, LiveFeedStatus } from "./use-live-feed";
import { getPublicJson } from "./public-data-cache";
import { Skeleton } from "./skeleton";

export function CommentaryTimeline({ matchId, balls, lastSeq, status, error }: {
  matchId: string; balls: Ball[]; lastSeq: number; status: LiveFeedStatus; error: string | null;
}) {
  const [highlights, setHighlights] = useState(false);
  const [history, setHistory] = useState<Ball[] | null>(null);
  const [earliest, setEarliest] = useState(0);
  const [loading, setLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  async function loadHistory(end: number, append: boolean) {
    const base = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
    if (!base || loading || end < 1) return;
    setLoading(true);
    setHistoryError(null);
    const since = Math.max(0, end - 24);
    try {
      const page = await getPublicJson(`${base}/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}&limit=${end - since}`, 15_000) as { balls?: Ball[] };
      if (!Array.isArray(page.balls) || page.balls.some((ball) => ball.matchId !== matchId || ball.seq > end)) {
        throw new Error("Invalid commentary history.");
      }
      const reversed = [...page.balls].reverse();
      setHistory((current) => append && current ? [...current, ...reversed] : reversed);
      setEarliest(reversed.at(-1)?.seq ?? since);
    } catch (cause) {
      setHistoryError(cause instanceof Error ? cause.message : "Could not load earlier commentary.");
    } finally {
      setLoading(false);
    }
  }

  const source = history ?? [...balls.slice(-12)].reverse();
  const visible = highlights ? source.filter((ball) => ball.isWicket || ball.batterRuns >= 4) : source;

  return (
    <section aria-label="Ball-by-ball commentary" className="min-w-0">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-bold">Commentary</h3>
        <button type="button" disabled={loading || (!history && lastSeq === 0)}
          onClick={() => { if (history) { setHistory(null); setHistoryError(null); } else void loadHistory(lastSeq, false); }}
          className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-semibold hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-emerald-600 dark:border-zinc-700 dark:hover:bg-zinc-800 disabled:opacity-50">
          {history ? "Back to live" : "Full commentary"}
        </button>
      </div>
      <div className="mb-3 inline-flex rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
        {([false, true] as const).map((value) => (
          <button key={String(value)} type="button" aria-pressed={highlights === value} onClick={() => setHighlights(value)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-emerald-600 ${highlights === value ? "bg-white text-emerald-800 shadow-sm dark:bg-slate-700 dark:text-emerald-200" : "text-slate-600 dark:text-slate-300"}`}>
            {value ? "Highlights" : "All balls"}
          </button>
        ))}
      </div>
      {history && <p className="mb-2 text-xs text-zinc-500">History view · Return to live for new deliveries</p>}
      {loading && <Skeleton kind="timeline" label="Loading commentary history" />}
      {(error || historyError) && <p role="alert" className="mb-2 text-sm text-red-700 dark:text-red-300">{historyError || error}</p>}
      {visible.length === 0 ? <p className="text-sm text-zinc-600 dark:text-zinc-300">
        {highlights ? "No boundaries or wickets in this view." : status === "live" ? "Waiting for deliveries…" : "Loading commentary…"}
      </p> : (
        <ol aria-label="Delivery commentary" className="max-h-96 overflow-y-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
          {visible.map((ball, index) => {
            const previous = visible[index - 1];
            const newOver = !previous || previous.innings !== ball.innings || previous.overNumber !== ball.overNumber;
            const outcome = ball.isWicket ? "W" : ball.extraType === "wide" ? "Wd" : ball.extraType === "no_ball" ? "Nb" : String(ball.totalRuns);
            return <li key={ball.seq}>
              {newOver && <p className="border-y border-zinc-200 bg-zinc-100 px-4 py-1.5 text-xs font-bold text-zinc-700 dark:border-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
                Innings {ball.innings} · Over {ball.overNumber}
              </p>}
              <div className="flex gap-3 px-4 py-3">
                <span aria-label={describeBall(ball)} className={`flex h-9 min-w-9 shrink-0 items-center justify-center rounded-full px-2 text-xs font-bold ${ball.isWicket ? "bg-rose-600 text-white" : ball.batterRuns >= 4 ? "bg-emerald-700 text-white" : "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"}`}>{outcome}</span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">Delivery {ball.ballInOver}
                    <span className="ml-2 font-normal text-zinc-500">{ball.commentarySource === "ai" ? "AI-assisted" : "Match update"}</span>
                  </p>
                  <p className="mt-1 text-sm leading-6 text-zinc-800 dark:text-zinc-100">{commentaryText(ball)}</p>
                </div>
              </div>
            </li>;
          })}
        </ol>
      )}
      {history && earliest > 1 && <button type="button" disabled={loading} onClick={() => void loadHistory(earliest - 1, true)}
        className="mt-3 rounded-lg border border-zinc-300 px-3 py-2 text-sm font-semibold hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800">
        {loading ? "Loading…" : "Load earlier deliveries"}
      </button>}
    </section>
  );
}
