/**
 * Client-safe extraction of the display message from an API failure body
 * (EBATT-BUGFIX-1520). No `server-only`: the project context provider and the
 * §8.A probe both import it.
 */

/** `v` trimmed when it is a non-empty string, otherwise null. */
function nonEmpty(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const trimmed = v.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * The human-readable message in an API failure body, for display. Never returns "[object Object]".
 *
 * Returns the first non-empty trimmed string among, in order:
 * 1. `body.error.message` — the shipped `apiError` envelope (`src/lib/api/response.ts`);
 * 2. `body.error`, when it is a string (legacy routes);
 * 3. `body.detail` (RFC 7807-style, kept for safety);
 * 4. `body.message`.
 *
 * Otherwise returns `Request failed (HTTP <status>)`. Accepts any input (null, a
 * string, an array, a number) without throwing. Every returned value has passed a
 * `typeof === "string"` check, so an object is never stringified.
 */
export function apiErrorMessage(body: unknown, status: number): string {
  if (typeof body === "object" && body !== null && !Array.isArray(body)) {
    const b = body as Record<string, unknown>;
    const err = b.error;
    const envelopeMessage =
      typeof err === "object" && err !== null
        ? nonEmpty((err as Record<string, unknown>).message)
        : null;
    const found = envelopeMessage ?? nonEmpty(err) ?? nonEmpty(b.detail) ?? nonEmpty(b.message);
    if (found !== null) return found;
  }
  return `Request failed (HTTP ${status})`;
}
