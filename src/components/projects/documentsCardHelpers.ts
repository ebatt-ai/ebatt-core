/**
 * Pure helpers extracted from DocumentsCard (EBATT-219 Sprint 2, FR-housekeep-2).
 *
 * Module-level filter groupings, sessionStorage persistence, and date/label
 * formatting lifted verbatim from DocumentsCard.tsx to bring that file under the
 * 300-line gate. No React; pure functions and constants only. No behaviour change.
 */
import { DOC_TYPE_V2_LABELS, type DocTypeV2 } from "@/lib/doc-register/types";
import type { DocumentsFilter } from "@/components/projects/DocumentsCardFilterPills";

/**
 * EBATT-224 Sprint 4 (FR-quote-5): pill→DocType groupings.
 *
 * Per SPEC §2.6 (the explicit groupings table), CONTAINER + LOGISTICS belong
 * under "Manuals" (operations docs). The 'all' filter holds an empty array
 * which the parent treats as "no filter" — every row passes through.
 *
 * Typed as `readonly string[]` (not `DocTypeV2[]`) because three of the
 * referenced doc_types — FLOOR3D, ELEVATION_2D, CHAT_TRANSCRIPT — are not
 * yet in the DocTypeV2 TypeScript union (predecessor specs EBATT-221/223
 * deferred the type-side append). Storage-side rows still carry those
 * strings, so .includes() against the row's docType (a string at runtime)
 * works regardless. Tightening the type is post-EBATT-224 follow-up.
 */
export const FILTER_GROUPS: Record<DocumentsFilter, readonly string[]> = {
  all: [],
  calculations: ["IEEE485", "H2VENT", "HYBRID"],
  drawings: ["FLOOR", "FLOOR3D", "ELEVATION_2D", "SLD"],
  manuals: [
    "INSTALL",
    "MAINT",
    "CERT485",
    "CERT50272",
    "SDS",
    "HAZMAT",
    "SHIP",
    "CONTAINER",
    "LOGISTICS",
  ],
  "quotes-comms": [
    "QUOTE_RFQ",
    "QUOTE_RESPONSE",
    "PO",
    "VENDOR_CLARIFICATION",
    "CHAT_TRANSCRIPT",
  ],
} as const;

export function sessionStorageKeyFor(projectId: string): string {
  return `ebatt:documents-filter:${projectId}`;
}

export const VALID_FILTERS: ReadonlySet<DocumentsFilter> = new Set([
  "all",
  "calculations",
  "drawings",
  "manuals",
  "quotes-comms",
]);

export function readPersistedFilter(projectId: string): DocumentsFilter {
  if (typeof window === "undefined") return "all";
  try {
    const raw = window.sessionStorage.getItem(sessionStorageKeyFor(projectId));
    if (raw && VALID_FILTERS.has(raw as DocumentsFilter)) {
      return raw as DocumentsFilter;
    }
  } catch {
    // sessionStorage may throw in private mode — fall through to default.
  }
  return "all";
}

export function formatDate(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function getDocTypeLabel(type: string): string {
  return DOC_TYPE_V2_LABELS[type as DocTypeV2] ?? type;
}
