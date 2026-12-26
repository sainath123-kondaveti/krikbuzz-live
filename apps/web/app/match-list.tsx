"use client";

import { useEffect, useState } from "react";
import { calculateInningsScore } from "./scoring";
import { useLiveFeed, type Ball } from "./use-live-feed";

type Match = {
  id: string;
  homeTeam: string;
  awayTeam: string;
  status: "scheduled" | "live" | "completed";
};

function describeBall(ball: Ball): string {
  if (ball.isWicket) {
    return `Wicket: ${ball.dismissedBatter} out`;
  }

  if (ball.extraType === "wide") return `${ball.extras} wide run${ball.extras === 1 ? "" : "s"}`;
  if (ball.extraType === "no_ball") {
    return `No-ball, ${ball.totalRuns} total run${ball.totalRuns === 1 ? "" : "s"}`;
  }
  if (ball.extraType === "bye" || ball.extraType === "leg_bye") {
    return `${ball.extras} ${ball.extraType.replace("_", "-")} run${ball.extras === 1 ? "" : "s"}`;
  }
  if (ball.batterRuns === 4) return "Four runs, boundary";
  if (ball.batterRuns === 6) return "Six runs, boundary";
  if (ball.batterRuns === 0) return "Dot ball";
  return `${ball.batterRuns} run${ball.batterRuns === 1 ? "" : "s"}`;
}

function MatchCard({ match }: { match: Match }) {
  const feed = useLiveFeed(match.id);
  const recentBalls = feed.balls.slice(-12);
  const score = calculateInningsScore(feed.balls);

  const connectionLabel = {
    connecting: "Connecting",
    live: "Connected",
    reconnecting: "Reconnecting",
    offline: "Offline",
    error: "Unavailable",
  }[feed.status];

  return (
    <article className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-medium text-zinc-500 dark:text-zinc-400">
          Match
        </p>
        <div className="flex items-center gap-2">
          <span
            role="status"
            aria-live="polite"
            className={`rounded-full px-3 py-1 text-xs font-semibold ${
              feed.status === "live"
                ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
                : "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
            }`}
          >
            {connectionLabel}
          </span>
          <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold capitalize text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            {match.status}
          </span>
        </div>
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
        <p className="text-xl font-bold sm:text-2xl">{match.homeTeam}</p>
        <span
          aria-label="versus"
          className="text-sm font-semibold text-zinc-400"
        >
          VS
        </span>
        <p className="text-xl font-bold sm:text-2xl sm:text-right">
          {match.awayTeam}
        </p>
      </div>

      <section
        aria-label={`Innings ${score.innings} score`}
        className="mt-5 grid grid-cols-2 gap-3 rounded-xl bg-zinc-50 p-4 dark:bg-zinc-800/60 sm:grid-cols-4"
      >
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            Score
          </p>
          <p className="mt-1 text-2xl font-bold tabular-nums">
            {score.runs}/{score.wickets}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            Overs
          </p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{score.overs}</p>
        </div>
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            Run rate
          </p>
          <p className="mt-1 text-2xl font-bold tabular-nums">
            {score.runRate === null ? "—" : score.runRate.toFixed(2)}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            Innings
          </p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{score.innings}</p>
        </div>
      </section>

      <section
        aria-label="Ball-by-ball feed"
        className="mt-5 border-t border-zinc-100 pt-4 dark:border-zinc-800"
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="font-semibold">Ball-by-ball</h3>
          {feed.lastAppliedSeq > 0 && (
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              Sequence {feed.lastAppliedSeq}
            </span>
          )}
        </div>

        {feed.error && (
          <p role="alert" className="mb-3 text-sm text-red-700 dark:text-red-300">
            {feed.error}
          </p>
        )}

        {recentBalls.length === 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-300">
            {feed.status === "live" ? "Waiting for the first delivery…" : "Loading ball history…"}
          </p>
        ) : (
          <div className="max-h-64 overflow-y-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
            <ol aria-label="Recent deliveries" className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {recentBalls.map((ball) => (
                <li
                  key={ball.seq}
                  className="flex items-start justify-between gap-4 px-4 py-3 text-sm"
                >
                  <span className="min-w-0">
                    <span className="font-medium">{describeBall(ball)}</span>
                    <span className="mt-1 block text-xs text-zinc-500 dark:text-zinc-400">
                      {ball.batter} vs {ball.bowler}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-zinc-500 dark:text-zinc-400">
                    Over {ball.overNumber}, delivery {ball.ballInOver}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </section>
    </article>
  );
}

export default function MatchList() {
  const [matches, setMatches] = useState<Match[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 5_000);

    async function loadMatches() {
      setIsLoading(true);
      setError(null);

      try {
        const apiUrl = process.env.NEXT_PUBLIC_API_URL;

        if (!apiUrl) {
          throw new Error("The API address is not configured.");
        }

        const response = await fetch(`${apiUrl}/api/matches`, {
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(`The server returned an error (${response.status}).`);
        }

        const data: unknown = await response.json();

        if (!Array.isArray(data)) {
          throw new Error("The server returned an unexpected response.");
        }

        setMatches(data as Match[]);
      } catch (requestError) {
        if (
          requestError instanceof Error &&
          requestError.name === "AbortError"
        ) {
          if (timedOut) {
            setError("The API did not respond within 5 seconds. Please try again.");
            setIsLoading(false);
          }
          return;
        }

        setError(
          requestError instanceof Error
            ? requestError.message
            : "Could not load matches.",
        );
      } finally {
        clearTimeout(timeoutId);
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    }

    void loadMatches();

    return () => {
      controller.abort();
    };
  }, [retryCount]);

  return (
    <section aria-labelledby="matches-heading" className="mt-10">
      <div className="mb-4 flex items-end justify-between gap-4">
        <h2 id="matches-heading" className="text-xl font-semibold">
          Matches
        </h2>
        <span className="text-sm text-zinc-500 dark:text-zinc-400">
          From the local API
        </span>
      </div>

      {isLoading && (
        <p
          role="status"
          className="rounded-2xl border border-zinc-200 bg-white p-6 text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
        >
          Loading matches…
        </p>
      )}

      {!isLoading && error && (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-white p-6 dark:border-red-900 dark:bg-zinc-900"
        >
          <p className="font-medium text-red-800 dark:text-red-300">
            We couldn’t load the matches.
          </p>
          <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">
            {error}
          </p>
          <button
            type="button"
            onClick={() => setRetryCount((count) => count + 1)}
            className="mt-4 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2"
          >
            Try again
          </button>
        </div>
      )}

      {!isLoading && !error && matches.length === 0 && (
        <p className="rounded-2xl border border-zinc-200 bg-white p-6 text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300">
          No matches are available right now.
        </p>
      )}

      {!isLoading && !error && matches.length > 0 && (
        <div className="space-y-4">
          {matches.map((match) => (
            <MatchCard key={match.id} match={match} />
          ))}
        </div>
      )}
    </section>
  );
}
