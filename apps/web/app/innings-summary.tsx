"use client";

import { useEffect, useState } from "react";

type Summary = { innings: number; endSeq: number; highlights: string[]; source: "ai" | "fallback"; status: string };

function isSummary(value: unknown): value is Summary {
  if (!value || typeof value !== "object") return false;
  const row = value as Summary;
  return Number.isSafeInteger(row.innings) && Number.isSafeInteger(row.endSeq) &&
    (row.source === "ai" || row.source === "fallback") && typeof row.status === "string" &&
    Array.isArray(row.highlights) && row.highlights.length === 3 &&
    row.highlights.every((line) => typeof line === "string" && line.length > 0 && line.length <= 500);
}

export function InningsSummary({ matchId, innings, version }: { matchId: string; innings: number; version: number }) {
  const [summaries, setSummaries] = useState<Summary[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let busy = false;
    async function load() {
      if (busy) return;
      busy = true;
      try {
        const base = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
        if (!base) throw new Error("Missing API URL");
        const response = await fetch(`${base}/api/matches/${encodeURIComponent(matchId)}/innings-summaries`, {
          cache: "no-store", signal: controller.signal,
        });
        if (!response.ok) throw new Error("Request failed");
        const data: unknown = await response.json();
        if (!data || typeof data !== "object" || !Array.isArray((data as { summaries?: unknown }).summaries) ||
          !(data as { summaries: unknown[] }).summaries.every(isSummary)) throw new Error("Invalid response");
        if (!controller.signal.aborted) {
          setSummaries((data as { summaries: Summary[] }).summaries);
          setError(false);
        }
      } catch { if (!controller.signal.aborted) setError(true); }
      finally { busy = false; }
    }
    void load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 30000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [matchId, innings, version]);

  return <section aria-label="Innings summaries" className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900 sm:p-5">
    <h3 className="text-lg font-bold">Innings highlights</h3>
    {error && <p role="status" className="mt-2 text-sm text-zinc-500">Summary temporarily unavailable. Retrying.</p>}
    {!summaries && !error && <p role="status" className="mt-2 text-sm">Loading summaries…</p>}
    {summaries?.length === 0 && <p className="mt-2 text-sm text-zinc-500">Three highlights will appear when an innings ends.</p>}
    {summaries?.map((summary) => <div key={summary.innings} className="mt-3">
      <p className="text-sm font-semibold">Innings {summary.innings} · {summary.source === "ai" ? "AI-assisted" : "Recorded facts"}</p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{summary.highlights.map((line, index) => <li key={index}>{line}</li>)}</ul>
    </div>)}
  </section>;
}
