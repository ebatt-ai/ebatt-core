/**
 * Rolling-window rate limiter (EBATT-216 Sprint 2).
 *
 * Module-level Map of timestamp arrays per (scope, id) pair. Each call to
 * {@link checkRollingWindow} prunes timestamps older than `windowMs` and
 * returns whether the next hit would stay under `max`. A separate
 * {@link recordHit} appends the current timestamp — this split lets callers
 * decide/return 429 before incrementing the counter (avoids counting the
 * request that was just denied).
 *
 * Caveat (R1): in-memory Map resets on Worker isolate restart. Acceptable
 * for MVP per spec §11 KU 1. Fall back F1 (KV-backed) if post-deploy
 * monitoring shows isolate churn.
 */
const buckets = new Map<string, number[]>();

function keyOf(scope: string, id: string): string {
  return `${scope}:${id}`;
}

/**
 * Check whether a hit on (scope, id) within the trailing `windowMs` window
 * would stay under `max`. Does NOT mutate the bucket — call {@link recordHit}
 * separately when the request is admitted.
 */
export function checkRollingWindow(
  scope: string,
  id: string,
  max: number,
  windowMs: number,
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const key = keyOf(scope, id);
  const hits = buckets.get(key) ?? [];
  const fresh = hits.filter((t) => t > cutoff);
  if (fresh.length !== hits.length) buckets.set(key, fresh);
  if (fresh.length < max) {
    return { allowed: true, retryAfterSec: 0 };
  }
  // At or over limit. Retry-After = seconds until oldest hit ages out.
  const retryAfterMs = fresh[0] + windowMs - now;
  return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(retryAfterMs / 1000)) };
}

/** Append a timestamp to the (scope, id) bucket. */
export function recordHit(scope: string, id: string): void {
  const key = keyOf(scope, id);
  const hits = buckets.get(key) ?? [];
  hits.push(Date.now());
  buckets.set(key, hits);
}

/** Reset all buckets (test-only helper). */
export function _resetRollingWindow(): void {
  buckets.clear();
}
