/**
 * EBATT-719 Sprint 1 (spec §4.1): battery review status as a surface or document
 * prints it. Pure and browser-safe — the one import is the review vocabulary,
 * which imports nothing itself — so client components, Worker modules and the
 * Sprint 6 probe can all share the exact wording.
 *
 * Read at build time, never stored: the status a project names is whatever the
 * catalogue says when the surface or document is rendered (MT_DV_S12).
 */
import { REVIEW_STATUSES, type ReviewStatus } from "@/lib/catalogue-review/types";

/** A battery's review status as read when a surface or document is built (EBATT-719, DV-8).
 *  'unavailable': the project names a catalogue battery whose status could not be read. */
export type BatteryReviewState = ReviewStatus | "unavailable";

const LABEL = "Battery data review status";

const SHOWN: Readonly<Record<BatteryReviewState, string>> = {
  unreviewed: "unreviewed",
  verified: "verified",
  flagged: "flagged",
  unavailable: "not available",
};

/** A positive integer catalogue id, as a stored `batteryId` may hold it. */
const CATALOGUE_ID = /^[1-9][0-9]{0,15}$/;

/** `review_status` from a payload, or null for anything outside REVIEW_STATUSES. */
export function parseReviewStatus(value: unknown): ReviewStatus | null {
  return typeof value === "string" && (REVIEW_STATUSES as readonly string[]).includes(value)
    ? (value as ReviewStatus)
    : null;
}

/** A positive integer catalogue battery id from a stored `batteryId` (string or number), else null. */
export function catalogueBatteryId(value: unknown): number | null {
  const text = typeof value === "number" ? String(value) : value;
  if (typeof text !== "string" || !CATALOGUE_ID.test(text)) return null;
  const id = Number(text);
  return Number.isSafeInteger(id) ? id : null;
}

/** Surfaces: `Battery data review status: <status>` (`not available` for 'unavailable'). */
export function batteryReviewStatusLine(state: BatteryReviewState): string {
  return `${LABEL}: ${SHOWN[state]}`;
}

/** Documents: null when `verified` or no state; otherwise
 *  `Battery data review status: <status> - verify against the manufacturer datasheet`. */
export function batteryReviewCaveat(state: BatteryReviewState | null | undefined): string | null {
  if (!state || state === "verified") return null;
  return `${batteryReviewStatusLine(state)} - verify against the manufacturer datasheet`;
}

/** Browser read through GET /api/v1/batteries/{id}: null when `batteryId` is not a catalogue id,
 *  'unavailable' on a non-2xx, a network error or an unknown value. Never throws. */
export async function fetchBatteryReviewStatus(
  batteryId: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<BatteryReviewState | null> {
  const id = catalogueBatteryId(batteryId);
  if (id === null) return null;
  try {
    const res = await fetchImpl(`/api/v1/batteries/${id}`, { credentials: "include", cache: "no-store" });
    if (!res.ok) return "unavailable";
    const body = (await res.json()) as { result?: { battery?: { review_status?: unknown } } };
    return parseReviewStatus(body.result?.battery?.review_status) ?? "unavailable";
  } catch (error) {
    // Fail closed: a document that names a catalogue battery still prints the caveat.
    console.warn(
      JSON.stringify({ event: "battery_review_status_fetch_failed", batteryId: id, error: String(error) }),
    );
    return "unavailable";
  }
}
