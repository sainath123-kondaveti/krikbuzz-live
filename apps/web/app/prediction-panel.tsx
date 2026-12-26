"use client";

import { useEffect, useRef, useState } from "react";
import { getPublicJson, invalidatePublicData } from "./public-data-cache";
import { Skeleton, Spinner } from "./skeleton";

const buckets = ["0-5", "6-10", "11+"] as const;
type Bucket = (typeof buckets)[number];
type Target = { innings: number; over: number };
type Prediction = Target & {
  id: string;
  matchId: string;
  bucket: Bucket;
  status: "pending" | "scored" | "void";
  actualRuns: number | null;
  actualBucket: Bucket | null;
  points: number | null;
};
type LeaderboardEntry = {
  rank: number;
  userId: string;
  name: string;
  points: number;
  predictionsScored: number;
  correctBuckets: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isBucket(value: unknown): value is Bucket {
  return value === "0-5" || value === "6-10" || value === "11+";
}

function parseTarget(value: unknown): Target {
  if (!isRecord(value) || !isRecord(value.target)) {
    throw new Error("The API returned an invalid prediction target.");
  }
  const target = value.target;
  if (!Number.isSafeInteger(target.innings) || !Number.isSafeInteger(target.over)) {
    throw new Error("The API returned an invalid prediction target.");
  }
  return { innings: target.innings as number, over: target.over as number };
}

function parsePrediction(value: unknown): Prediction | null {
  if (!isRecord(value) || !("prediction" in value)) {
    throw new Error("The API returned an invalid prediction response.");
  }
  if (value.prediction === null) return null;
  if (!isRecord(value.prediction)) throw new Error("The API returned an invalid prediction response.");
  const prediction = value.prediction;
  if (
    typeof prediction.id !== "string" ||
    typeof prediction.matchId !== "string" ||
    !Number.isSafeInteger(prediction.innings) ||
    !Number.isSafeInteger(prediction.over) ||
    !isBucket(prediction.bucket) ||
    (prediction.status !== "pending" && prediction.status !== "scored" && prediction.status !== "void") ||
    !(prediction.actualRuns === null || Number.isSafeInteger(prediction.actualRuns)) ||
    !(prediction.actualBucket === null || isBucket(prediction.actualBucket)) ||
    !(prediction.points === null || Number.isSafeInteger(prediction.points))
  ) {
    throw new Error("The API returned an invalid prediction response.");
  }

  return {
    id: prediction.id,
    matchId: prediction.matchId,
    innings: prediction.innings as number,
    over: prediction.over as number,
    bucket: prediction.bucket,
    status: prediction.status,
    actualRuns: prediction.actualRuns as number | null,
    actualBucket: prediction.actualBucket,
    points: prediction.points as number | null,
  };
}

function parseLeaderboard(value: unknown): LeaderboardEntry[] {
  if (!isRecord(value) || !Array.isArray(value.leaderboard)) {
    throw new Error("The API returned an invalid leaderboard response.");
  }

  return value.leaderboard.map((entry): LeaderboardEntry => {
    if (
      !isRecord(entry) ||
      !Number.isSafeInteger(entry.rank) ||
      typeof entry.userId !== "string" ||
      typeof entry.name !== "string" ||
      !Number.isSafeInteger(entry.points) ||
      !Number.isSafeInteger(entry.predictionsScored) ||
      !Number.isSafeInteger(entry.correctBuckets)
    ) {
      throw new Error("The API returned an invalid leaderboard row.");
    }
    return {
      rank: entry.rank as number,
      userId: entry.userId,
      name: entry.name,
      points: entry.points as number,
      predictionsScored: entry.predictionsScored as number,
      correctBuckets: entry.correctBuckets as number,
    };
  });
}

async function readResponse(response: Response): Promise<unknown> {
  const value: unknown = await response.json();
  if (!response.ok) {
    const message =
      isRecord(value) && typeof value.message === "string"
        ? value.message
        : `Request failed (${response.status}).`;
    throw new Error(message);
  }
  return value;
}

export function PredictionPanel({
  matchId,
  token,
  currentUserId,
  refreshVersion,
}: {
  matchId: string;
  token: string | null;
  currentUserId: string | null;
  refreshVersion: number;
}) {
  const [target, setTarget] = useState<Target | null>(null);
  const [latestPrediction, setLatestPrediction] = useState<Prediction | null>(null);
  const [latestScoredPrediction, setLatestScoredPrediction] = useState<Prediction | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [selection, setSelection] = useState<{ targetKey: string; bucket: Bucket } | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const loadedKey = useRef<{ matchId: string; token: string | null } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);
  const [retryVersion, setRetryVersion] = useState(0);
  const targetKey = target ? `${target.innings}:${target.over}` : "";
  const selectedBucket = selection?.targetKey === targetKey ? selection.bucket : null;

  useEffect(() => {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
    const controller = new AbortController();
    const headers = token ? { Authorization: `Bearer ${token}` } : undefined;

    const load = async () => {
      try {
        if (!apiUrl) throw new Error("The API address is not configured.");
        const force = refreshVersion > 0 || retryVersion > 0;
        const [targetData, leaderboardData, predictionResponse] = await Promise.all([
          getPublicJson(`${apiUrl}/api/matches/${encodeURIComponent(matchId)}/predictions/target`, 1_000, controller.signal, force),
          getPublicJson(`${apiUrl}/api/matches/${encodeURIComponent(matchId)}/leaderboard`, 5_000, controller.signal, force),
          token
            ? fetch(`${apiUrl}/api/matches/${encodeURIComponent(matchId)}/predictions/me/latest`, {
                headers,
                signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
                cache: "no-store",
              })
            : Promise.resolve(null),
        ]);

        const privateData = predictionResponse ? await readResponse(predictionResponse) : null;
        if (privateData !== null && !isRecord(privateData)) throw new Error("The API returned an invalid prediction response.");
        const nextTarget = parseTarget(targetData);
        const nextLeaderboard = parseLeaderboard(leaderboardData);
        const nextPrediction = privateData ? parsePrediction(privateData) : null;
        const nextScored = privateData ? parsePrediction({ prediction: privateData.latestScoredPrediction }) : null;
        if (controller.signal.aborted) return;
        setTarget(nextTarget);
        setLeaderboard(nextLeaderboard);
        setLatestPrediction(nextPrediction);
        setLatestScoredPrediction(nextScored);
        loadedKey.current = { matchId, token };
      } catch (loadError) {
        if (controller.signal.aborted) return;
        setError(loadError instanceof Error ? loadError.message : "Could not load prediction details.");
      } finally {
        if (!controller.signal.aborted) { setIsLoading(false); setIsRefreshing(false); }
      }
    };

    void Promise.resolve().then(() => {
      if (controller.signal.aborted) return;
      const sameData = loadedKey.current?.matchId === matchId && loadedKey.current.token === token;
      setIsLoading(!sameData);
      setIsRefreshing(sameData);
      setError(null);
      return load();
    });
    return () => controller.abort();
  }, [matchId, refreshVersion, retryVersion, token]);

  async function submitPrediction() {
    if (!target || !selectedBucket || !token) return;
    const apiUrl = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
    if (!apiUrl) {
      setError("The API address is not configured.");
      return;
    }

    setIsSubmitting(true);
    setSubmitMessage(null);
    setError(null);
    try {
      const response = await fetch(`${apiUrl}/api/matches/${encodeURIComponent(matchId)}/predictions`, {
        method: "POST",
        signal: AbortSignal.timeout(15_000),
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          innings: target.innings,
          over: target.over,
          bucket: selectedBucket,
        }),
      });
      const prediction = parsePrediction(await readResponse(response));
      if (!prediction) throw new Error("The API did not return the saved prediction.");
      setLatestPrediction(prediction);
      invalidatePublicData(`${apiUrl}/api/matches/${encodeURIComponent(matchId)}/leaderboard`);
      setSubmitMessage(`Saved: ${prediction.bucket} runs for innings ${prediction.innings}, over ${prediction.over}.`);
    } catch (submitError) {
      setError(submitError instanceof Error && submitError.name === "TimeoutError"
        ? "The request timed out. Refresh prediction data to check whether your pick was saved."
        : submitError instanceof Error ? submitError.message : "Could not submit your prediction.");
    } finally {
      setIsSubmitting(false);
    }
  }

  const predictionForTarget =
    target && latestPrediction?.innings === target.innings && latestPrediction.over === target.over
      ? latestPrediction
      : null;

  return (
    <section className="mt-5 grid gap-4 border-t border-zinc-100 pt-5 dark:border-zinc-800 lg:grid-cols-[1.15fr_0.85fr]">
      <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-700 dark:bg-zinc-950/60 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">
              Over prediction
            </p>
            <h3 className="mt-1 text-lg font-bold">Pick the next over</h3>
          </div>
          {target && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-zinc-300 bg-white px-3 py-1 text-sm font-semibold dark:border-zinc-700 dark:bg-zinc-900">
                Innings {target.innings} · Over {target.over}
              </span>
              <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
                Open
              </span>
            </div>
          )}
        </div>

        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">
          Choose the total runs, including extras. Your pick locks when the first delivery begins.
        </p>

        {isLoading && <Skeleton kind="panel" label="Loading prediction" />}
        {isRefreshing && <p role="status" className="mt-2 text-xs text-zinc-500">Updating prediction…</p>}
        {error && (
          <div className="mt-4" role="alert">
            <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
            <button
              type="button"
              onClick={() => setRetryVersion((value) => value + 1)}
              className="mt-2 rounded-lg border border-zinc-300 px-3 py-2 text-sm font-semibold hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 dark:border-zinc-700 dark:hover:bg-zinc-900"
            >
              Retry prediction data
            </button>
          </div>
        )}

        {!isLoading && !error && target && (
          <>
            {predictionForTarget ? (
              <div className="mt-4 rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100">
                <p className="font-semibold">Your pick: {predictionForTarget.bucket} runs</p>
                <p className="mt-1">
                  {predictionForTarget.status === "void" ? "Voided because the over did not take place. No points awarded." : predictionForTarget.status === "scored"
                    ? `Over total: ${predictionForTarget.actualRuns} (${predictionForTarget.actualBucket}). You earned ${predictionForTarget.points} points.`
                    : "Submitted. It locks as soon as this over begins."}
                </p>
              </div>
            ) : (
              <>
                <div role="group" aria-label="Choose the total runs in the over" className="mt-4 grid grid-cols-3 gap-2">
                  {buckets.map((bucket) => (
                    <button
                      key={bucket}
                      type="button"
                      aria-pressed={selectedBucket === bucket}
                      disabled={!token || isSubmitting}
                      onClick={() => setSelection({ targetKey, bucket })}
                      className={`min-h-14 rounded-lg border px-2 py-3 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${
                        selectedBucket === bucket
                          ? "border-emerald-700 bg-emerald-700 text-white"
                          : "border-zinc-300 bg-white hover:border-emerald-600 hover:bg-emerald-50 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800"
                      }`}
                    >
                      {bucket}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={!token || !selectedBucket || isSubmitting || isRefreshing}
                  onClick={() => void submitPrediction()}
                  className="mt-3 min-h-11 w-full rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isSubmitting && <Spinner />}{isSubmitting ? "Submitting…" : "Submit prediction"}
                </button>
                {!token && (
                  <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">
                    Sign in above to submit a pick.
                  </p>
                )}
                {submitMessage && <p role="status" aria-live="polite" className="mt-2 text-sm text-emerald-800 dark:text-emerald-300">{submitMessage}</p>}
              </>
            )}

            {latestPrediction && !predictionForTarget && (
              <div className="mt-4 rounded-lg border border-zinc-200 bg-white p-3 text-sm dark:border-zinc-700 dark:bg-zinc-900">
                <p className="font-semibold">Previous pick · Innings {latestPrediction.innings}, over {latestPrediction.over}</p>
                <p className="mt-1">
                  {latestPrediction.status === "void" ? "Voided because the over did not take place. No points awarded." : latestPrediction.status === "scored"
                    ? `${latestPrediction.bucket} guessed; actual ${latestPrediction.actualRuns} (${latestPrediction.actualBucket}); ${latestPrediction.points} points.`
                    : `Locked · ${latestPrediction.bucket} runs selected; waiting for the over result.`}
                </p>
              </div>
            )}

            {latestScoredPrediction && latestScoredPrediction.id !== latestPrediction?.id && (
              <div className="mt-4 rounded-lg border border-zinc-200 bg-white p-3 text-sm dark:border-zinc-700 dark:bg-zinc-900">
                <p className="font-semibold">
                  Latest result · Innings {latestScoredPrediction.innings}, over {latestScoredPrediction.over}
                </p>
                <p className="mt-1">
                  {latestScoredPrediction.bucket} guessed, actual {latestScoredPrediction.actualRuns} ({latestScoredPrediction.actualBucket}), {latestScoredPrediction.points} points.
                </p>
              </div>
            )}
          </>
        )}
      </div>

      <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-700 dark:bg-zinc-900 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">Live standings</p>
            <h3 className="mt-1 text-lg font-bold">Leaderboard</h3>
          </div>
          <button
            type="button"
            onClick={() => setRetryVersion((value) => value + 1)}
            className="rounded-lg border border-zinc-300 px-3 py-2 text-sm font-semibold hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            Refresh
          </button>
        </div>

        {isLoading ? (
          <Skeleton kind="rows" label="Loading leaderboard" />
        ) : leaderboard.length === 0 ? (
          <p className="mt-4 rounded-lg bg-zinc-50 p-3 text-sm text-zinc-600 dark:bg-zinc-950/60 dark:text-zinc-300">
            No scored predictions yet. Standings appear after the first over is completed.
          </p>
        ) : (
          <ol aria-label="Match prediction leaderboard" className="mt-4 divide-y divide-zinc-100 dark:divide-zinc-800">
            {leaderboard.map((entry) => (
              <li
                key={entry.userId}
                className={`flex items-center justify-between gap-3 rounded-lg py-3 first:pt-0 last:pb-0 ${entry.userId === currentUserId ? "bg-emerald-50 px-2 dark:bg-emerald-950/40" : ""}`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span aria-label={`Rank ${entry.rank}`} className="grid size-8 shrink-0 place-items-center rounded-full border border-zinc-300 text-sm font-bold tabular-nums dark:border-zinc-700">
                    {entry.rank}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">
                      {entry.name}
                      {entry.userId === currentUserId && <span className="ml-2 text-xs font-bold text-emerald-800 dark:text-emerald-300">You</span>}
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {entry.correctBuckets} correct · {entry.predictionsScored} scored
                    </p>
                  </div>
                </div>
                <p className="shrink-0 text-sm font-bold tabular-nums">{entry.points} pts</p>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
