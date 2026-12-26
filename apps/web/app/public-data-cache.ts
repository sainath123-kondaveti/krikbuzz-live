// Only use for unauthenticated GET responses. Live recovery and private data bypass this cache.
type Entry = { value: unknown; expires: number };
const entries = new Map<string, Entry>();
const pending = new Map<string, { promise: Promise<unknown>; identity: object }>();
const MAX_ENTRIES = 64;

function withAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

export function invalidatePublicData(prefix: string) {
  for (const key of entries.keys()) if (key.startsWith(prefix)) entries.delete(key);
  for (const key of pending.keys()) if (key.startsWith(prefix)) pending.delete(key);
}

export function getPublicJson(url: string, ttlMs: number, signal?: AbortSignal, force = false): Promise<unknown> {
  if (signal?.aborted) return Promise.reject(signal.reason);
  const cached = entries.get(url);
  if (!force && cached && cached.expires > Date.now()) {
    entries.delete(url);
    entries.set(url, cached);
    return withAbort(Promise.resolve(cached.value), signal);
  }
  let request = pending.get(url)?.promise;
  if (!request) {
    const identity = {};
    const task = (async () => {
      const response = await fetch(url, { cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error(`Request failed (${response.status}).`);
      const value: unknown = await response.json();
      // An invalidated in-flight request must not repopulate the cache.
      if (pending.get(url)?.identity === identity) {
        entries.delete(url);
        entries.set(url, { value, expires: Date.now() + ttlMs });
        while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
      }
      return value;
    })();
    request = task;
    pending.set(url, { promise: task, identity });
    void task.then(() => { if (pending.get(url)?.identity === identity) pending.delete(url); },
      () => { if (pending.get(url)?.identity === identity) pending.delete(url); });
  }
  return withAbort(request, signal);
}
