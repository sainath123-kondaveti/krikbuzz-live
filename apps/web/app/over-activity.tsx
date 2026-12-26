import type { Ball } from "./use-live-feed";

export function OverActivity({ balls }: { balls: readonly Ball[] }) {
  const innings = balls.at(-1)?.innings;
  const overs = new Map<number, { runs: number; wickets: number }>();
  for (const ball of balls) {
    if (ball.innings !== innings) continue;
    const over = overs.get(ball.overNumber) ?? { runs: 0, wickets: 0 };
    over.runs += ball.totalRuns;
    over.wickets += Number(ball.isWicket);
    overs.set(ball.overNumber, over);
  }
  const entries = [...overs.entries()].slice(-4);
  const maximum = Math.max(1, ...entries.map(([, over]) => over.runs));
  return (
    <figure className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/50">
      <figcaption>
        <h3 className="font-semibold">Recent over activity</h3>
        <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">Runs in the recent delivery window</p>
      </figcaption>
      {entries.length ? (
        <div className="mt-4 grid grid-cols-4 items-end gap-3">
          {entries.map(([number, over]) => (
            <div key={number} className="min-w-0 text-center">
              <div className="flex h-24 items-end justify-center">
                <div className="w-full max-w-12 rounded-t-lg bg-emerald-600 dark:bg-emerald-500"
                  style={{ height: `${Math.max(4, (over.runs / maximum) * 100)}%` }} />
              </div>
              <p className="mt-1 text-sm font-bold tabular-nums">{over.runs}</p>
              <p className="text-xs text-slate-600 dark:text-slate-300">Over {number}</p>
              {over.wickets > 0 && <p className="text-xs font-semibold text-rose-700 dark:text-rose-300">{over.wickets} W</p>}
            </div>
          ))}
        </div>
      ) : <p className="mt-4 text-sm text-slate-600 dark:text-slate-300">Waiting for deliveries.</p>}
    </figure>
  );
}
