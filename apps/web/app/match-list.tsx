"use client";

import { memo, useEffect, useState } from "react";
import { useLiveFeed } from "./use-live-feed";
import { type AuthMode, type useFanSession } from "./fan-session";
import { PredictionPanel } from "./prediction-panel";
import { ChatPanel } from "./chat-panel";
import { AskPanel } from "./ask-panel";
import { OverActivity } from "./over-activity";
import { CommentaryTimeline } from "./commentary-timeline";
import { describeBall } from "./ball-commentary";
import { getPublicJson } from "./public-data-cache";
import { Skeleton, Spinner } from "./skeleton";
import { ScorecardPanel } from "./scorecard-panel";
import { InningsSummary } from "./innings-summary";
import { OfflineScoreSync, WicketNotifications } from "./pwa-client";

const MemoPredictionPanel = memo(PredictionPanel);
const MemoAskPanel = memo(AskPanel);

type Match = {
  id: string;
  homeTeam: string;
  awayTeam: string;
  status: "scheduled" | "live" | "completed";
};

function MatchCard({
  match,
  token,
  userId,
  onSignIn,
}: {
  match: Match;
  token: string | null;
  userId: string | null;
  onSignIn: () => void;
}) {
  const feed = useLiveFeed(match.id);
  const score = feed.score;
  if (!feed.hasSnapshot) {
    return <article className="space-y-4 rounded-3xl border border-zinc-200 p-4 dark:border-zinc-800">
      {feed.error ? <p role="alert" className="text-sm text-red-700 dark:text-red-300">{feed.error}</p>
        : feed.status === "offline" ? <p role="status" className="text-sm">Offline. Reconnect to load the match.</p>
          : <><Skeleton kind="score" label="Loading live scoreboard" /><Skeleton kind="timeline" label="Loading commentary" /></>}
    </article>;
  }
  const isIplDemo = match.id === "demo" && match.homeTeam === "Chennai Super Kings" &&
    match.awayTeam === "Royal Challengers Bengaluru";
  const connectionLabel = {
    connecting: "Connecting",
    live: "Connected",
    reconnecting: "Reconnecting",
    offline: "Offline",
    error: "Unavailable",
  }[feed.status];

  return (
    <article className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="relative overflow-hidden bg-[#102c30] px-5 py-6 text-white sm:px-8 sm:py-8">
        <div aria-hidden="true" className="pitch-lines pointer-events-none absolute inset-0" />
        <div className="relative">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-300">{isIplDemo ? "IPL · Simulated match" : "Match centre"}</p>
            <span role="status" aria-live="polite" className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold">
              {(feed.status === "connecting" || feed.status === "reconnecting") && <Spinner />}
              <span aria-hidden="true" className={`h-2 w-2 rounded-full ${feed.status === "live" ? "bg-emerald-400" : "bg-amber-300"}`} />
              {connectionLabel}
            </span>
          </div>
          <div className="mt-6 flex flex-wrap items-end justify-between gap-5">
            <div>
              {isIplDemo ? (
                <h2 className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xl font-bold tracking-tight sm:text-3xl">
                  <span className="inline-flex flex-wrap items-center gap-2">{match.homeTeam}
                    <span className="rounded-md bg-white/10 px-2 py-1 text-xs font-semibold text-emerald-200">CSK</span>
                  </span>
                  <span className="text-sm font-medium text-emerald-300">vs</span>
                  <span className="inline-flex flex-wrap items-center gap-2">{match.awayTeam}
                    <span className="rounded-md bg-white/10 px-2 py-1 text-xs font-semibold text-emerald-200">RCB</span>
                  </span>
                </h2>
              ) : (
                <h2 className="text-xl font-bold tracking-tight sm:text-3xl">{match.homeTeam} <span className="text-emerald-300">vs</span> {match.awayTeam}</h2>
              )}
              <div className="mt-2 flex items-baseline gap-3">
                <span className="text-5xl font-bold tracking-tight tabular-nums sm:text-7xl">{score.runs}/{score.wickets}</span>
                <span className="text-sm font-medium text-emerald-100">Innings {score.innings}</span>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-5 sm:gap-8">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-emerald-100/70">Overs</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{score.overs}</p>
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-emerald-100/70">Run rate</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{score.runRate === null ? "—" : score.runRate.toFixed(2)}</p>
              </div>
            </div>
          </div>
          <div className="mt-6 border-t border-white/15 pt-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-emerald-100/70">Latest deliveries</p>
            <div className="mt-3 flex flex-wrap gap-2" aria-label="Latest deliveries">
              {feed.balls.slice(-6).map((ball) => (
                <span key={ball.seq} title={describeBall(ball)} aria-label={describeBall(ball)}
                  className={`flex h-9 min-w-9 items-center justify-center rounded-full border px-2 text-sm font-bold tabular-nums ${ball.isWicket ? "border-rose-400 bg-rose-500 text-white" : ball.totalRuns >= 4 ? "border-emerald-300 bg-emerald-300 text-[#102c30]" : "border-white/25 bg-white/10 text-white"}`}>
                  {ball.isWicket ? "W" : ball.extraType === "wide" ? "Wd" : ball.extraType === "no_ball" ? "Nb" : ball.totalRuns}
                </span>
              ))}
              {feed.balls.length === 0 && <span className="text-sm text-emerald-100/80">Waiting for deliveries</span>}
            </div>
          </div>
        </div>
      </div>
      <div className="grid gap-5 p-5 sm:p-8">
        <OfflineScoreSync matchId={match.id} homeTeam={match.homeTeam} awayTeam={match.awayTeam} score={score} />
        <WicketNotifications matchId={match.id} token={token} />
        <ScorecardPanel matchId={match.id} innings={score.innings} />
        <InningsSummary matchId={match.id} innings={score.innings} version={feed.summaryUpdateVersion} />
        <div className="grid gap-5 lg:grid-cols-[1.5fr_1fr]">
          <CommentaryTimeline matchId={match.id} balls={feed.balls} lastSeq={feed.lastAppliedSeq}
            status={feed.status} error={feed.error} />
        <OverActivity balls={feed.balls} />
        </div>
        <MemoPredictionPanel
          matchId={match.id}
          token={token}
          currentUserId={userId}
          refreshVersion={feed.predictionUpdateVersion}
        />

        <div className="grid gap-5 lg:grid-cols-2">
          <ChatPanel
            matchId={match.id}
            token={token}
            status={feed.status}
            chat={feed.chat}
            onSignIn={onSignIn}
          />

          <MemoAskPanel matchId={match.id} status={feed.status} />

        </div>
      </div>
    </article>
  );
}

export default function MatchList({
  session,
  onOpenAccount,
}: {
  session: ReturnType<typeof useFanSession>;
  onOpenAccount: (mode: AuthMode) => void;
}) {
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

        const data = await getPublicJson(`${apiUrl}/api/matches`, 15_000, controller.signal, retryCount > 0);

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

    // Match metadata can change while the live socket remains connected.
    let refreshing = false;
    const refreshMatches = async () => {
      const apiUrl = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
      if (!apiUrl || refreshing || document.visibilityState !== "visible") return;
      refreshing = true;
      try {
        const data = await getPublicJson(`${apiUrl}/api/matches`, 15_000,
          AbortSignal.any([controller.signal, AbortSignal.timeout(5_000)]), true);
        if (Array.isArray(data) && !controller.signal.aborted) setMatches(data as Match[]);
      } catch {
        // Keep the current match visible during a temporary refresh failure.
      } finally {
        refreshing = false;
      }
    };
    const refreshOnFocus = () => void refreshMatches();
    const refreshTimer = setInterval(refreshOnFocus, 30_000);
    window.addEventListener("focus", refreshOnFocus);
    document.addEventListener("visibilitychange", refreshOnFocus);

    return () => {
      controller.abort();
      clearInterval(refreshTimer);
      window.removeEventListener("focus", refreshOnFocus);
      document.removeEventListener("visibilitychange", refreshOnFocus);
    };
  }, [retryCount]);

  return (
    <section aria-labelledby="matches-heading" className="mt-10">
      <div className="mb-4 flex items-end justify-between gap-4">
        <h2 id="matches-heading" className="text-xl font-semibold">
          Matches
        </h2>
        <span className="text-sm text-zinc-500 dark:text-zinc-400">
          Live match coverage
        </span>
      </div>

      {isLoading && <Skeleton kind="match" label="Loading matches" />}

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
            <MatchCard
              key={match.id}
              match={match}
              token={session.token}
              userId={session.user?.id ?? null}
              onSignIn={() => {
                onOpenAccount("login");
              }}
            />
          ))}
        </div>
      )}
    </section>
  );
}
