/**
 * Schedule work that must outlive the HTTP response (#1388).
 *
 * Workers drop un-awaited work once the response is sent. When the OpenNext
 * Cloudflare execution context is present, `promise` goes to its waitUntil;
 * otherwise (next dev, vitest) it runs fire-and-forget. Never throws, never
 * delays the caller, and absorbs a rejection of `promise`.
 *
 * Moved from src/lib/lead-pipeline/crm-alert.ts (EBATT-591) so the signup
 * route shares it instead of growing a third copy. The chat route adopted it
 * in #1425 (EBATT-598).
 *
 * `failureEvent` names the single console line written when waitUntil itself
 * throws. That line carries the event and an error class only, never PII.
 */
type ExecutionContext = { waitUntil?: (promise: Promise<unknown>) => void };

export function scheduleBackground(promise: Promise<unknown>, failureEvent: string): void {
  const settled = promise.catch(() => undefined);
  const ctx = (globalThis as unknown as Record<symbol, { ctx?: ExecutionContext } | undefined>)[
    Symbol.for("__cloudflare-context__")
  ]?.ctx;
  if (!ctx || typeof ctx.waitUntil !== "function") return; // no context: fire-and-forget
  try {
    ctx.waitUntil(settled);
  } catch (error) {
    console.error(JSON.stringify({
      event: failureEvent,
      code: error instanceof Error ? error.name : typeof error,
    }));
  }
}
