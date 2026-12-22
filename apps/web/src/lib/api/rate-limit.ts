/**
 * Fixed-window rate limiter kept in memory. It is per server instance, so it only
 * dampens bursts; a shared limiter (Postgres or Vercel firewall) follows before launch.
 *
 * Memory is bounded: expired keys are swept at most once per window, and past
 * `maxKeys` the oldest keys are dropped (a flood of fresh keys cannot grow the map or
 * make every call scan it).
 */
export function createRateLimiter(
  limit: number,
  windowMs: number,
  now: () => number = Date.now,
  maxKeys = 10_000,
) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  let nextSweep = 0;
  return (key: string): boolean => {
    const t = now();
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= t) {
      if (entry) hits.delete(key);
      hits.set(key, { count: 1, resetAt: t + windowMs });
      if (hits.size > maxKeys && t >= nextSweep) {
        nextSweep = t + windowMs;
        for (const [k, v] of hits) if (v.resetAt <= t) hits.delete(k);
      }
      // Insertion order = oldest window first.
      while (hits.size > maxKeys) {
        const oldest = hits.keys().next().value as string;
        hits.delete(oldest);
      }
      return true;
    }
    entry.count += 1;
    return entry.count <= limit;
  };
}
