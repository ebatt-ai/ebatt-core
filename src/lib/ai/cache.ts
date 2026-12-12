/**
 * KV cache helpers for AI tool results.
 * Cache-first pattern: check KV, on miss call fetcher, store result.
 * Graceful degradation: if KV unavailable, fetcher runs directly.
 */

/** TTL constants in seconds. */
export const CACHE_TTL = {
  BATTERY_SEARCH: 3600,      // 1 hour — catalog changes rarely
  BATTERY_DETAIL: 3600,      // 1 hour
  COMPARE_BATTERIES: 3600,   // 1 hour — delegates to detail
  MANUFACTURERS: 86400,      // 24 hours — almost never changes
  CALCULATION: 300,           // 5 min — same inputs same result
  DISCHARGE_RATE: 3600,      // 1 hour — static data
} as const;

/** KV key prefix for AI tool cache entries. */
const KEY_PREFIX = "ai:tool:";

/** Max key length before auto-hashing (KV limit is 512 bytes). */
const MAX_KEY_LENGTH = 400;

/**
 * SHA-256 hash a string via Web Crypto API. Returns hex string.
 * Available in CF Workers runtime (confirmed in api-keys/generate.ts).
 */
export async function hashString(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const hashBuffer = await crypto.subtle.digest("SHA-256", encoded);
  const hashArray = new Uint8Array(hashBuffer);
  return Array.from(hashArray, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Generate a deterministic cache key from tool name and sorted params.
 * Uses JSON.stringify with sorted keys for consistency.
 * Returns a sync key string. For long keys, use ensureCacheKey() instead.
 */
export function generateCacheKey(toolName: string, params: Record<string, unknown>): string {
  const sortedKeys = Object.keys(params).filter((k) => params[k] !== undefined).sort();
  const normalized: Record<string, unknown> = {};
  for (const key of sortedKeys) {
    normalized[key] = params[key];
  }
  return `${KEY_PREFIX}${toolName}:${JSON.stringify(normalized)}`;
}

/**
 * Generate a cache key, auto-hashing if it exceeds MAX_KEY_LENGTH.
 * Short keys remain human-readable. Long keys get SHA-256 hashed.
 */
export async function ensureCacheKey(toolName: string, params: Record<string, unknown>): Promise<string> {
  const key = generateCacheKey(toolName, params);
  if (key.length <= MAX_KEY_LENGTH) return key;
  const paramJson = JSON.stringify(
    Object.fromEntries(
      Object.keys(params).filter((k) => params[k] !== undefined).sort().map((k) => [k, params[k]]),
    ),
  );
  const hash = await hashString(paramJson);
  return `${KEY_PREFIX}${toolName}:sha256:${hash}`;
}

/**
 * Shorten a key if it exceeds MAX_KEY_LENGTH by hashing it.
 * Short keys remain human-readable. Long keys get SHA-256 hashed.
 */
async function shortenKeyIfNeeded(key: string): Promise<string> {
  if (key.length <= MAX_KEY_LENGTH) return key;
  const hash = await hashString(key);
  // Preserve the tool prefix for debuggability: "ai:tool:calculateIEEE485:sha256:abcd..."
  const prefixEnd = key.indexOf(":", KEY_PREFIX.length);
  const toolPrefix = prefixEnd > 0 ? key.slice(0, prefixEnd) : KEY_PREFIX.slice(0, -1);
  return `${toolPrefix}:sha256:${hash}`;
}

/**
 * Cache-first lookup. Returns cached result on hit, calls fetcher on miss.
 * If kv is null/undefined, calls fetcher directly (no caching).
 * If KV operations throw, falls through to fetcher.
 * Auto-hashes keys exceeding 400 bytes (KV limit is 512).
 */
export async function getCached<T>(
  kv: KVNamespace | null | undefined,
  key: string,
  ttlSeconds: number,
  fetcher: () => Promise<T>,
): Promise<T> {
  if (!kv) {
    return fetcher();
  }

  const effectiveKey = await shortenKeyIfNeeded(key);

  try {
    const cached = await kv.get(effectiveKey, "json");
    if (cached !== null) {
      return cached as T;
    }
  } catch {
    // KV read failed — fall through to fetcher
  }

  const result = await fetcher();

  try {
    await kv.put(effectiveKey, JSON.stringify(result), { expirationTtl: ttlSeconds });
  } catch {
    // KV write failed — result is still valid
  }

  return result;
}

/**
 * KV key for the global catalog-version counter (integer, default 0).
 * Mixed into battery-tool cache-key params so a promotion can bust stale
 * cached tool results immediately instead of waiting out the TTL.
 */
export const CATALOG_VERSION_KEY = "catalog:version";

/**
 * Read the current catalog version. Missing key, null/undefined KV, or any KV
 * read error all degrade to 0 ("unversioned" — safe: identical for every reader
 * until something bumps it). Never throws — it runs inside tool `execute`
 * try/catch and must not turn a KV blip into a tool error.
 * Signature widened to `KVNamespace | null | undefined` to match `getCached`
 * and the optional `AIEnv.AI_CACHE`.
 */
export async function getCatalogVersion(kv: KVNamespace | null | undefined): Promise<number> {
  if (!kv) return 0;
  try {
    const raw = await kv.get(CATALOG_VERSION_KEY);
    if (raw === null) return 0;
    const n = parseInt(raw, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  } catch {
    return 0;
  }
}

/**
 * Increment the catalog version and persist it (no TTL — a durable counter).
 * Returns the new value. Null/undefined KV → 0 (no-op). A write failure is
 * best-effort: the caches simply live out their TTL.
 *
 * NOTE (accepted, below-gate non-issue): the get-then-put is NOT atomic — KV
 * has no atomic increment, so two concurrent promotions could both read N and
 * write N+1 (a lost update), advancing the counter slower than the promotion
 * count. This is correct for the use case: the version only needs to *change*
 * to invalidate old keys, not to be an exact tally, and promotions are rare,
 * single-reviewer, super_admin. Do not add locking.
 */
export async function bumpCatalogVersion(kv: KVNamespace | null | undefined): Promise<number> {
  if (!kv) return 0;
  const next = (await getCatalogVersion(kv)) + 1;
  try {
    await kv.put(CATALOG_VERSION_KEY, String(next));
  } catch {
    // best-effort: on write failure the caches simply live out their TTL
  }
  return next;
}

/** Minimal KVNamespace interface for typing (subset of CF Workers KVNamespace). */
import type { KVNamespace } from "@/lib/cloudflare-types";
export type { KVNamespace };
