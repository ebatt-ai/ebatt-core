/**
 * In-memory per-API-key rate limiter.
 * Matches the existing per-user pattern in AI chat route.
 * Resets on Worker restart — acceptable for Sprint 1.
 */
import { RATE_LIMITS } from "./schemas";

const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_WINDOW_MS = 60_000;

/** Check if an API key has exceeded its rate limit. Returns true if allowed. */
export function checkApiKeyRateLimit(
  apiKeyId: string,
  tier: "free" | "basic" | "pro" | "enterprise",
): boolean {
  const limit = RATE_LIMITS[tier] ?? RATE_LIMITS.free;
  const now = Date.now();
  const entry = rateLimitMap.get(apiKeyId);

  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(apiKeyId, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }

  entry.count++;
  return entry.count <= limit;
}

/** Get the rate limit for a tier. Exported for response headers. */
export function getRateLimit(
  tier: "free" | "basic" | "pro" | "enterprise",
): number {
  return RATE_LIMITS[tier] ?? RATE_LIMITS.free;
}

/** Reset rate limiter (for testing). */
export function _resetRateLimiter(): void {
  rateLimitMap.clear();
}
