export function createAskRateLimiter(limit = 10, windowMs = 60_000, maxKeys = 10_000) {
  const windows = new Map<string, { count: number; expires: number }>();

  return function check(key: string, now = Date.now()): { allowed: boolean; retryAfter: number } {
    let window = windows.get(key);
    if (window && window.expires <= now) {
      windows.delete(key);
      window = undefined;
    }
    if (!window) {
      if (windows.size >= maxKeys) {
        for (const [id, entry] of windows) {
          if (entry.expires <= now) windows.delete(id);
        }
      }
      if (windows.size >= maxKeys) return { allowed: false, retryAfter: Math.ceil(windowMs / 1000) };
      window = { count: 0, expires: now + windowMs };
      windows.set(key, window);
    }
    if (window.count >= limit) {
      return { allowed: false, retryAfter: Math.max(1, Math.ceil((window.expires - now) / 1000)) };
    }
    window.count += 1;
    return { allowed: true, retryAfter: 0 };
  };
}
