/**
 * Import feedback for the shared CSV import/export buttons (ebatt-ai/ebatt#947).
 *
 * Moved out of CsvImportExportButtons.tsx (EBATT-704 Sprint 3) so the
 * claim <-> effect rule is testable without React, and so the EBATT-704
 * review-status notice is derived where the import count is read.
 * Client-safe plain plumbing: no React import, no `server-only`.
 */
/** Outcome of an import, derived from the RESPONSE BODY — never from the status alone. */
export type ImportOutcome = "success" | "partial" | "failure";

interface ImportRowErrorLike {
  row?: number;
  field?: string;
  message: string;
}

interface ImportResultLike {
  totalRows?: number;
  imported?: number;
  updated?: number;
  errors?: ImportRowErrorLike[];
  /** EBATT-704: components, cabinets and dc_systems results; absent on battery imports. */
  ignoredReviewStatus?: number;
}

export interface ImportFeedback {
  outcome: ImportOutcome;
  message: string;
  reasons: string[];
  /** Row errors beyond MAX_SHOWN_ERRORS, reported as a count rather than hidden. */
  extraReasonCount: number;
  /** EBATT-704: says the file's review_status values did nothing; null when none were ignored. */
  notice: string | null;
}

/** Row reasons shown inline before collapsing to a count. */
const MAX_SHOWN_ERRORS = 10;

/** Map HTTP status to user-friendly import error message. */
export function getImportErrorMessage(
  status: number,
  body: string,
  noun = "battery",
): string {
  if (status === 403) return `Admin access required to import ${noun} data`;
  if (status === 429) return "Import rate limit reached (5 per hour)";
  try {
    const json = JSON.parse(body);
    if (json.error?.message) return json.error.message;
  } catch {
    // ignore parse failure
  }
  return "Import failed. Please check your CSV format and try again.";
}

/** Render one row error as a single operator-readable line. */
function formatRowError(e: ImportRowErrorLike): string {
  const where = e.row && e.row > 0 ? `Row ${e.row}` : "File";
  return e.field ? `${where} (${e.field}): ${e.message}` : `${where}: ${e.message}`;
}

/** Claim and effect (OD-36): the operator is told what the ignored column did and did not do.
 *  EBATT-711's lapse makes "never changes" false (migration 0102 returns a reviewed row to
 *  unreviewed when an import changes an attested value), so the notice states the raise rule and
 *  the lapse rule. */
export function reviewStatusNotice(ignored: number | undefined): string | null {
  if (!ignored || ignored <= 0) return null;
  const what = ignored === 1 ? "1 review_status value was" : `${ignored} review_status values were`;
  return `${what} ignored: an import never raises a review status; on components and cabinets a changed attested value returns a reviewed row to unreviewed.`;
}

/**
 * Turn an import response into feedback — ebatt-ai/ebatt#947.
 *
 * The previous implementation set `success` from `res.ok` alone, so an import
 * that wrote zero rows rendered green as "Import successful (0 records
 * processed)". Claim <-> effect parity: green requires rows to have been
 * written AND no row errors.
 *
 * Exported so the rule is testable on its own, and so a second caller cannot
 * re-derive it differently.
 */
export function deriveImportFeedback(
  ok: boolean,
  status: number,
  body: unknown,
  noun = "battery",
): ImportFeedback {
  const payload = body as
    | { result?: ImportResultLike; error?: { message?: string; details?: { result?: ImportResultLike } } }
    | undefined;
  const result = payload?.result ?? payload?.error?.details?.result;

  const written = (result?.imported ?? 0) + (result?.updated ?? 0);
  const total = result?.totalRows ?? 0;
  const rowErrors = result?.errors ?? [];
  const reasons = rowErrors.slice(0, MAX_SHOWN_ERRORS).map(formatRowError);
  const extraReasonCount = Math.max(0, rowErrors.length - MAX_SHOWN_ERRORS);
  // EBATT-704: every branch reports it; a failure result carries 0, so this is null there.
  const notice = reviewStatusNotice(result?.ignoredReviewStatus);

  if (!ok) {
    const serverMessage =
      payload?.error?.message ??
      getImportErrorMessage(status, JSON.stringify(body ?? {}), noun);
    return { outcome: "failure", message: serverMessage, reasons, extraReasonCount, notice };
  }

  if (written === 0) {
    return {
      outcome: "failure",
      message:
        total > 0
          ? `Import failed — 0 of ${total} rows were saved.`
          : "Import failed — no rows were saved.",
      reasons,
      extraReasonCount,
      notice,
    };
  }

  if (rowErrors.length > 0) {
    // The rejected count is `total - written`, NEVER `rowErrors.length`: a
    // report-only rule (DR-DUR-001) files an error against a row that still
    // imports, and several errors can attach to one row. Saying "36 of 36
    // saved, 4 rejected" is itself a claim <-> effect violation — caught on a
    // real preview while verifying this fix, not by any mock.
    const notSaved = Math.max(0, total - written);
    return {
      outcome: "partial",
      message:
        notSaved > 0
          ? `Partially imported — ${written} of ${total} rows saved, ${notSaved} not saved.`
          : `Imported all ${written} rows, with ${rowErrors.length} ${rowErrors.length === 1 ? "warning" : "warnings"} to review.`,
      reasons,
      extraReasonCount,
      notice,
    };
  }

  return {
    outcome: "success",
    message: `Import successful (${written} of ${total} records saved)`,
    reasons: [],
    extraReasonCount: 0,
    notice,
  };
}
