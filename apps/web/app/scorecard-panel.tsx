"use client";

import { useEffect, useState } from "react";
import { getPublicJson } from "./public-data-cache";
import { Skeleton } from "./skeleton";

type Scorecard = {
  innings: number;
  lastSeq: number;
  batting: { name: string; runs: number; balls: number; fours: number; sixes: number; dismissed: boolean }[];
  bowling: { name: string; legalBalls: number; runs: number; wickets: number }[];
};

function isScorecard(value: unknown): value is Scorecard {
  if (!value || typeof value !== "object") return false;
  const card = value as Scorecard;
  return Number.isSafeInteger(card.innings) && Number.isSafeInteger(card.lastSeq) &&
    Array.isArray(card.batting) && card.batting.every((row) => typeof row.name === "string" &&
      typeof row.dismissed === "boolean" && [row.runs, row.balls, row.fours, row.sixes].every(Number.isSafeInteger)) &&
    Array.isArray(card.bowling) && card.bowling.every((row) => typeof row.name === "string" &&
      [row.legalBalls, row.runs, row.wickets].every(Number.isSafeInteger));
}

export function ScorecardPanel({ matchId, innings }: { matchId: string; innings: number }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"batting" | "bowling">("batting");
  const [card, setCard] = useState<Scorecard | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let busy = false;
    const load = async (force: boolean) => {
      const base = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
      if (busy) return;
      busy = true;
      try {
        if (!base) throw new Error("The API URL is not configured.");
        const data = await getPublicJson(`${base}/api/matches/${encodeURIComponent(matchId)}/scorecard`, 5_000, controller.signal, force);
        if (!isScorecard(data)) throw new Error("Invalid scorecard response.");
        if (!controller.signal.aborted) { setCard(data); setError(null); }
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load scorecard.");
      } finally { busy = false; }
    };
    void load(false);
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(true); }, 10_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [open, matchId, innings]);

  const current = card?.innings === innings ? card : null;
  return <section className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900 sm:p-5">
    <button type="button" aria-expanded={open} aria-controls="match-scorecard" onClick={() => setOpen((value) => !value)}
      className="flex w-full items-center justify-between gap-3 text-left focus-visible:outline-2 focus-visible:outline-emerald-600">
      <span><span className="block text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">Match statistics</span>
        <span className="mt-1 block text-lg font-bold">Innings scorecard</span></span>
      <span className="rounded-lg border border-zinc-300 px-3 py-2 text-sm font-semibold dark:border-zinc-700">{open ? "Close" : "View scorecard"}</span>
    </button>
    {open && <div id="match-scorecard" className="mt-4">
      {error && <p role="alert" className="mb-3 text-sm text-red-700 dark:text-red-300">{error} Retrying automatically.</p>}
      {!current ? (error ? null : <Skeleton kind="rows" label="Loading scorecard" />) : <>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {(["batting", "bowling"] as const).map((value) => <button key={value} type="button" aria-pressed={tab === value}
            onClick={() => setTab(value)} className={`rounded-lg px-3 py-2 text-sm font-semibold capitalize ${tab === value ? "bg-emerald-700 text-white" : "bg-zinc-100 dark:bg-zinc-800"}`}>{value}</button>)}
          <span className="ml-auto text-xs text-zinc-500">Innings {current.innings} · Seq {current.lastSeq}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm tabular-nums">
            <thead className="border-b border-zinc-200 text-xs text-zinc-500 dark:border-zinc-700">
              <tr><th scope="col" className="py-2">Player</th>{(tab === "batting" ? ["R", "B", "4s", "6s", "SR"] : ["O", "R", "W", "Econ"]).map((label) =>
                <th key={label} scope="col" className="px-2 text-right">{label}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {tab === "batting" ? current.batting.map((row) => <tr key={row.name}>
                <th scope="row" className="py-2 font-semibold">{row.name}<span className="block text-xs font-normal text-zinc-500">{row.dismissed ? "Dismissed" : "Not out"}</span></th>
                {[row.runs, row.balls, row.fours, row.sixes, row.balls ? (row.runs * 100 / row.balls).toFixed(1) : "—"].map((n, i) => <td key={i} className="px-2 text-right">{n}</td>)}
              </tr>) : current.bowling.map((row) => <tr key={row.name}>
                <th scope="row" className="py-2 font-semibold">{row.name}</th>
                {[`${Math.floor(row.legalBalls / 6)}.${row.legalBalls % 6}`, row.runs, row.wickets,
                  row.legalBalls ? (row.runs * 6 / row.legalBalls).toFixed(2) : "—"].map((n, i) => <td key={i} className="px-2 text-right">{n}</td>)}
              </tr>)}
            </tbody>
          </table>
          {!current.batting.length && <p className="py-3 text-sm text-zinc-500">No deliveries recorded yet.</p>}
        </div>
      </>}
    </div>}
  </section>;
}
