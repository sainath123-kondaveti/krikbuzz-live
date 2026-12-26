export function Spinner() {
  return <span aria-hidden="true" className="mr-2 inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent align-[-0.15em] motion-reduce:animate-none" />;
}

export function Skeleton({ kind, label }: { kind: "match" | "score" | "timeline" | "panel" | "rows" | "answer"; label: string }) {
  const line = "rounded-md bg-zinc-200 dark:bg-zinc-700";
  const rows = (count: number) => Array.from({ length: count }, (_, i) => (
    <div key={i} className="flex gap-3 py-3">
      <div className={`h-9 w-9 shrink-0 rounded-full ${line}`} />
      <div className="flex-1 space-y-2 pt-1">
        <div className={`h-3 w-1/3 ${line}`} />
        <div className={`h-3 w-4/5 ${line}`} />
      </div>
    </div>
  ));
  return (
    <div role="status" aria-label={label} aria-busy="true" className="animate-pulse motion-reduce:animate-none">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true">
        {kind === "match" ? <div className="overflow-hidden rounded-3xl border border-zinc-200 dark:border-zinc-800">
          <div className="space-y-4 bg-[#17383a] p-8">
            <div className="h-3 w-28 rounded bg-white/20" />
            <div className="h-7 w-2/3 rounded bg-white/20" />
            <div className="h-14 w-36 rounded bg-white/20" />
            <div className="h-9 w-48 rounded bg-white/15" />
          </div>
          <div className="p-6">{rows(3)}</div>
        </div> : kind === "score" ? <div className="space-y-4 rounded-xl bg-[#17383a] p-6">
          <div className="h-5 w-2/3 rounded bg-white/20" /><div className="h-12 w-32 rounded bg-white/20" />
          <div className="h-8 w-44 rounded bg-white/15" />
        </div> : kind === "rows" ? <div className="px-3">{rows(3)}</div> : kind === "timeline" ? <div className="px-2">{rows(4)}</div> :
          kind === "answer" ? <div className="mt-3 space-y-2"><div className={`h-3 w-full ${line}`} /><div className={`h-3 w-3/4 ${line}`} /></div> :
            <div className="mt-4 space-y-3"><div className={`h-4 w-2/3 ${line}`} /><div className={`h-10 w-full ${line}`} /><div className={`h-9 w-1/2 ${line}`} /></div>}
      </div>
    </div>
  );
}
