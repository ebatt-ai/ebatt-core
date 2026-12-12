/**
 * Manufacturer snapshot extractor for the assistant-feedback API (EBATT-479 §4.4).
 *
 * Pure: no I/O, no D1, no network, no Atlas import (§7 offline-only). The only
 * input is the raw `tool_results_json` strings listToolResultsForTurn returns.
 */

/** Keys whose string values name a manufacturer. Verified against the three
 *  tools in spec §4.4's table; extend only with a verified fourth call site. */
const MANUFACTURER_KEYS = new Set(["manufacturer", "manufacturerName"]);

/** Cost ceilings. A recommendation turn surfaces <10 manufacturers in practice;
 *  these bound a corrupt or adversarial blob, they are not domain limits.
 *  MAX_NODES is a PER-BLOB budget — spec §7 frames the worst case as
 *  "50 blobs x 5,000 nodes", not 5,000 nodes shared across the whole input. */
const MAX_MANUFACTURERS = 25;
const MAX_DEPTH = 8;
const MAX_NODES = 5_000;

/**
 * Collect the manufacturer names one assistant turn surfaced (EBATT-479 §4.4).
 *
 * Input is the raw `tool_results_json` strings from listToolResultsForTurn.
 * Output is the value the route JSON-stringifies into
 * `ai_message_feedback.surfaced_manufacturers_json`.
 *
 * TOTAL by construction: a blob that fails JSON.parse is skipped, not thrown on.
 * A vote must never fail because a months-old tool result is unparseable —
 * the snapshot is a nice-to-have for P05, the vote is the product.
 *
 * Dedupe is case-insensitive, first-seen casing wins, insertion order preserved
 * (stable output makes the Sprint 2 tests and P05's aggregate deterministic).
 *
 * Deliberately over-collects in two ways, both consequences of walking rather
 * than pathing (§4.4's stated trade), both pinned by tests:
 *
 * - `excluded.sample[].manufacturer` (tools/battery-tools.ts:63-69, :513) is
 *   collected too, so the snapshot mixes manufacturers the engine RECOMMENDED
 *   with ones it REJECTED. Excluding that subtree would require knowing where
 *   `excluded` sits under the SDK wrapper — the exact guess this walker exists
 *   to avoid. The column means "manufacturers this turn surfaced".
 * - the stored blob is `JSON.stringify(tr)` for one SDK `toolResults` element
 *   (chat/route.ts:186-191), i.e. `{ type: 'tool-result', toolCallId, toolName,
 *   input, output }` in ai@6.0.69, so a manufacturer named in the tool's own
 *   INPUT arguments is collected alongside ones in its output.
 */
export function extractSurfacedManufacturers(
  toolResultsJson: readonly string[],
): string[] {
  // lowercased-trimmed -> first-seen trimmed casing. A Map preserves insertion
  // order, which is what makes the output stable for the tests and for P05.
  const found = new Map<string, string>();

  for (const blob of toolResultsJson) {
    if (found.size >= MAX_MANUFACTURERS) break;

    let parsed: unknown;
    try {
      parsed = JSON.parse(blob);
    } catch {
      // TOTAL by construction (§4.4): a months-old unparseable blob must never
      // fail a vote. Skip it; sibling blobs still contribute.
      continue;
    }

    // Explicit-stack DFS. Children are pushed in REVERSE so pop order matches
    // document order — that ordering is what "first-seen casing wins" and
    // "insertion order preserved" are defined against. Cycles are impossible
    // (the input came from JSON.parse), so there is no seen-set.
    const stack: Array<{ value: unknown; depth: number }> = [
      { value: parsed, depth: 0 },
    ];
    let nodes = 0;

    while (stack.length > 0) {
      if (nodes >= MAX_NODES || found.size >= MAX_MANUFACTURERS) break;
      const node = stack.pop();
      if (!node) break;
      nodes++;

      const { value, depth } = node;
      if (value === null || typeof value !== "object") continue;

      if (Array.isArray(value)) {
        if (depth + 1 <= MAX_DEPTH) {
          for (let i = value.length - 1; i >= 0; i--) {
            stack.push({ value: value[i], depth: depth + 1 });
          }
        }
        continue;
      }

      const entries = Object.entries(value as Record<string, unknown>);

      // Collect at this node first, in document order.
      for (const [key, child] of entries) {
        if (!MANUFACTURER_KEYS.has(key)) continue;
        // Non-strings are SKIPPED, never coerced. This covers
        // recommendProjectBatteries' `manufacturer: string | null`
        // (recommendation-tools.ts:176) AND user-battery-tools.ts:212, where
        // `manufacturer` holds an OBJECT — String()-ing that would write the
        // literal "[object Object]" into an eval-curation column.
        if (typeof child !== "string") continue;
        const trimmed = child.trim();
        if (trimmed === "") continue;
        const dedupeKey = trimmed.toLowerCase();
        if (!found.has(dedupeKey)) found.set(dedupeKey, trimmed);
        if (found.size >= MAX_MANUFACTURERS) break;
      }

      // Then descend.
      if (depth + 1 <= MAX_DEPTH) {
        for (let i = entries.length - 1; i >= 0; i--) {
          stack.push({ value: entries[i][1], depth: depth + 1 });
        }
      }
    }
  }

  return [...found.values()];
}
