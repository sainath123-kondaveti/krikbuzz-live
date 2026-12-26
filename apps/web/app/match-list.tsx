"use client";

import { useEffect, useState } from "react";

type Match = {
  id: string;
  homeTeam: string;
  awayTeam: string;
  status: "scheduled" | "live" | "completed";
};

export default function MatchList() {
  const [matches, setMatches] = useState<Match[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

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
          return;
        }

        setError(
          requestError instanceof Error
            ? requestError.message
            : "Could not load matches.",
        );
      } finally {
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
            <article
              key={match.id}
              className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900 sm:p-7"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm font-medium text-zinc-500 dark:text-zinc-400">
                  Match
                </p>
                <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold capitalize text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                  {match.status}
                </span>
              </div>

              <div className="mt-6 grid gap-4 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
                <p className="text-xl font-bold sm:text-2xl">
                  {match.homeTeam}
                </p>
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

              <p className="mt-5 border-t border-zinc-100 pt-4 text-sm text-zinc-600 dark:border-zinc-800 dark:text-zinc-300">
                Ball-by-ball updates will appear once the match feed is
                running.
              </p>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
