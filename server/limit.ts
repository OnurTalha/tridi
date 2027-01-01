import { HttpError } from './http.ts';

/**
 * At most `max` in `windowMs` per key (a visitor's address, an account), counted in memory.
 * `check` refuses once the limit is reached; `add` counts one.
 */
export function limiter(max: number, windowMs: number, message: string) {
  const seen = new Map<string, { count: number; resetAt: number }>();
  const full = (key: string) => {
    const now = Date.now();
    for (const [k, s] of seen) if (s.resetAt <= now) seen.delete(k);
    return (seen.get(key)?.count ?? 0) >= max;
  };
  const add = (key: string) => {
    const s = seen.get(key);
    if (s) s.count++;
    else seen.set(key, { count: 1, resetAt: Date.now() + windowMs });
  };
  return {
    full,
    add,
    check(key: string) {
      if (full(key)) throw new HttpError(429, message);
    },
    /** Refuses or counts, in one go. */
    take(key: string) {
      this.check(key);
      add(key);
    },
    forget: (key: string) => seen.delete(key),
  };
}
