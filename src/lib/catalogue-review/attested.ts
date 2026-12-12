/**
 * EBATT-711 Sprint 3 (spec §4.4, amendment A8): the canonical form of one row's attested values and
 * its fingerprint.
 *
 * A8 is binding where it and §4.4 disagree: keys are in the descriptor's fixed order (no `.sort()`),
 * only Web Crypto is used (never Node `crypto`), and numbers serialise through `JSON.stringify`.
 * No stored hash depends on the ordering — nothing is hashed before this sprint.
 */
import { attestedColumnNames } from "./descriptors";
import type { AttestedValues, ReviewableTable } from "./types";

/** Canonical JSON of one row's attested values: every descriptor column present, in descriptor
 *  order (amendment A8), a missing key null. Deterministic for equal input. */
export function canonicalAttestedJson(table: ReviewableTable, values: AttestedValues): string {
  return JSON.stringify(Object.fromEntries(attestedColumnNames(table).map((c) => [c, values[c] ?? null])));
}

/** Lower-case hex SHA-256 (the review-queue.ts:72-75 shape). */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
