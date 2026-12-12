/**
 * EBATT-318 Sprint 3 — pure helpers for ProductPromotePanel (F-2 split, mirroring
 * curationFormHelpers.ts / dischargeGridHelpers.ts, keeping the panel under the
 * 300-line file gate). No React, no fetch: request-body building, readiness gating,
 * and non-2xx response classification — unit-tested in isolation via the panel test.
 */
import type { DocChoice, DocMode } from "./ProductDocumentsPicker";
import type { ProductReadiness } from "@/lib/atlas/promotion-readiness";

/** The promote route's 200 result payload (promote-product/route.ts). */
export interface PromoteResult {
  batteryId: number;
  dischargeRowsCopied: number;
  documentsMirrored: number;
  documentsLinked: number;
  stageFlipResult: string;
  overwrote: boolean;
}

/** One entry of the promote request `documents` array (route mode enum). */
export interface PromoteDocument {
  ref: string;
  mode: "mirror" | "link_only";
}

/** The apiError envelope this panel inspects for its 409/422 result states. */
export interface PromoteErrorBody {
  error?: {
    message?: string;
    details?: {
      code?: string;
      missing_fields?: string[];
      failed?: Array<{ ref: string; error: string }>;
    };
  };
}

/**
 * Build the promote request `documents`: apply per-ref link-only overrides (from a
 * 422 mirror-failure fix), then DROP the UI-only "exclude" rows — excluded docs are
 * simply omitted from the payload (the route's mode enum is mirror|link_only only).
 */
export function buildPromoteDocuments(
  docChoices: DocChoice[],
  overrides: Record<string, DocMode>,
): PromoteDocument[] {
  const out: PromoteDocument[] = [];
  for (const d of docChoices) {
    const mode = overrides[d.ref] ?? d.mode;
    if (mode === "exclude") continue;
    out.push({ ref: d.ref, mode });
  }
  return out;
}

/** SPEC §2 button enablement: required specs complete, chemistry confirmed, and
 *  at least one discharge row (EBATT-490 — mirrors the server's
 *  `discharge_rows_missing` gate; the UI must not offer a button that 409s). */
export function isPromotable(readiness: ProductReadiness): boolean {
  return (
    readiness.specs_complete &&
    readiness.chemistry_status === "confirmed" &&
    readiness.discharge_row_count > 0
  );
}

/** A non-2xx promote response classified into the panel's next result state. */
export type PromoteRejection =
  | { kind: "overwrite" }
  | { kind: "source_balance" }
  | { kind: "mirror_failures"; failed: Array<{ ref: string; error: string }> }
  | { kind: "error"; message: string };

/**
 * Classify a non-ok promote response. 409 exists_no_overwrite / source_balance and
 * 422 details.failed drive the reactive re-confirm / link-only flows; every other
 * status is a generic error carrying the server-supplied message.
 */
export function classifyRejection(
  status: number,
  data: PromoteErrorBody | null,
): PromoteRejection {
  const details = data?.error?.details;
  if (status === 409 && details?.code === "exists_no_overwrite") {
    return { kind: "overwrite" };
  }
  if (status === 409 && details?.code === "source_balance") {
    return { kind: "source_balance" };
  }
  if (status === 422 && Array.isArray(details?.failed)) {
    return { kind: "mirror_failures", failed: details.failed };
  }
  return { kind: "error", message: data?.error?.message ?? `Error ${status}` };
}
