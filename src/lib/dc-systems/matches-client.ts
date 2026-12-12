/**
 * EBATT-686 §4.7: the studio card's one fetch. Same request/parse idiom as
 * src/lib/project-context/ieee485-sizing-write.ts:51-70: the envelope's `success` and `result`
 * decide `ok`, and a non-2xx or malformed body becomes a message, never a throw.
 */
import type { StandardSystemMatchesResult } from "./match-types";

export type MatchesFetchOutcome =
  | { ok: true; result: StandardSystemMatchesResult }
  | { ok: false; message: string };

/** GET /api/v1/standard-systems/matches for one project; resolves to an outcome, never rejects. */
export async function fetchStandardSystemMatches(
  projectId: string,
  signal?: AbortSignal,
): Promise<MatchesFetchOutcome> {
  try {
    const res = await fetch(`/api/v1/standard-systems/matches?projectId=${encodeURIComponent(projectId)}`, {
      credentials: "include",
      cache: "no-store",
      signal,
    });
    const json = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      result?: StandardSystemMatchesResult;
      error?: { message?: string };
    };
    if (res.ok && json.success === true && json.result) return { ok: true, result: json.result };
    return { ok: false, message: json.error?.message ?? `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Network error" };
  }
}
