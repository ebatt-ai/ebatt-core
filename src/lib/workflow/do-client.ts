/**
 * Durable Object client for workflow notifications (EBATT-023 Sprint 4).
 * Thin wrapper — fire-and-forget POST to DO, graceful no-op if unavailable.
 * DO provides concurrency control + future SSE (Sprint 7), not business logic.
 */
import type { Fetcher } from "@/lib/cloudflare-types";

/** Configuration for the DO client */
export interface DOClientConfig {
  /** Service binding to the ebatt-workflow-do Worker (may be undefined) */
  workflowDO?: Fetcher;
  /** Fallback URL for direct HTTP fetch (used if service binding unavailable) */
  fallbackUrl?: string;
}

/** Event types the DO accepts */
export type DOEvent =
  | { type: "phase-started"; phase: string }
  | { type: "phase-completed"; phase: string }
  | { type: "phase-failed"; phase: string; error: string }
  | { type: "approval-requested"; phase: string }
  | { type: "approval-decided"; phase: string; decision: string };

/**
 * Fire-and-forget notification to the Durable Object.
 * Silently catches all errors — DO is optional for API route correctness.
 */
export async function notifyDO(
  config: DOClientConfig,
  workflowId: string,
  event: DOEvent,
): Promise<void> {
  const fetcher = config.workflowDO;
  if (!fetcher && !config.fallbackUrl) return;

  try {
    const url = fetcher
      ? `https://do/workflow/${workflowId}/event`
      : `${config.fallbackUrl}/workflow/${workflowId}/event`;

    const request = new Request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(event),
    });

    if (fetcher) {
      await fetcher.fetch(request);
    } else {
      await fetch(request);
    }
  } catch {
    // Silent — DO notification is best-effort
  }
}

/**
 * Health check for the DO worker.
 * Returns true if reachable, false otherwise.
 */
export async function getDOHealth(
  config: DOClientConfig,
): Promise<{ healthy: boolean; latencyMs?: number }> {
  const fetcher = config.workflowDO;
  if (!fetcher && !config.fallbackUrl) {
    return { healthy: false };
  }

  try {
    const start = performance.now();
    const url = fetcher ? "https://do/health" : `${config.fallbackUrl}/health`;
    const request = new Request(url, { method: "GET" });

    const response = fetcher
      ? await fetcher.fetch(request)
      : await fetch(request);

    const latencyMs = Math.round(performance.now() - start);
    return { healthy: response.ok, latencyMs };
  } catch {
    return { healthy: false };
  }
}
