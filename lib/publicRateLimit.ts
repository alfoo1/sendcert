// Rate limit for routes anyone can call (test emails). In memory per server
// instance: best effort on serverless.

type Window = { start: number; hits: number };
const windows: Map<string, Window> = ((globalThis as { __sendcertPublicRl?: Map<string, Window> }).__sendcertPublicRl ??=
  new Map());

/**
 * True when `key` (e.g. "send-test|<ip hash>") is still under `limit` hits per
 * `windowMs`. Counts the hit.
 */
export function allowPublicHit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const w = windows.get(key);
  if (!w || now - w.start > windowMs) {
    windows.set(key, { start: now, hits: 1 });
    if (windows.size > 20_000) windows.clear();
    return true;
  }
  w.hits += 1;
  return w.hits <= limit;
}

/** Hits counted for `key` in its current window, without counting a new one. */
export function hitsSoFar(key: string, windowMs: number): number {
  const w = windows.get(key);
  if (!w || Date.now() - w.start > windowMs) return 0;
  return w.hits;
}
