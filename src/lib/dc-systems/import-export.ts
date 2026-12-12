/**
 * Operator-custodian import orchestration (EBATT-717 Sprint 4, spec §4/§5;
 * replaces the EBATT-304 replace-shaped import). Parse the file, load the live
 * custodian state, diff it keyed on system_code, then preview the counts or
 * apply the diff in one batch. ALL-OR-NOTHING: a row error writes nothing — no
 * state read, no write. Nothing is deleted: a changed row is inserted as a new
 * published version and the old one superseded, a row missing from the file is
 * withdrawn, and the products of every touched code follow in the same batch.
 * Client-safe plain plumbing, no `server-only` (cabinets/import-export.ts
 * precedent, spec §2.5) — the route is the auth boundary. Sole runtime caller:
 * src/app/api/v1/dc-systems/import/route.ts.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { diffCustodianRows } from "./custodian-diff";
import { applyCustodianDiff } from "./custodian-queries";
import { loadCustodianState } from "./custodian-read";
import { parseDcSystemCsv } from "./csv-import";

/** §4 result. `applied` is false on a preview, a validation failure or a refused
 *  batch: nothing was written. Only an applied batch can be `complete` (every
 *  statement changed exactly the rows it planned); a preview runs no statement,
 *  so it returns `complete: false` even when its counts are exact (A8). */
export interface DcSystemImportResult {
  type: "dc_systems";
  format: "native" | "unknown";
  totalRows: number;
  inserted: number;
  superseded: number;
  withdrawn: number;
  unchanged: number;
  /** false on a preview, a validation failure or a refused batch: nothing was written. */
  applied: boolean;
  complete: boolean;
  errors: { row: number; field: string; message: string }[];
  ignoredReviewStatus: number;
}
export type DcSystemImportOutcome =
  | { kind: "invalid" | "preview" | "applied"; result: DcSystemImportResult }
  | { kind: "forbidden" }
  | { kind: "conflict" };

const ZERO = { inserted: 0, superseded: 0, withdrawn: 0, unchanged: 0 };

/** Parse → load state → diff → preview or apply. ALL-OR-NOTHING: a row error
 *  returns before any DB call, and an apply is one batch (applyCustodianDiff). */
export async function importDcSystems(
  db: D1Database,
  userId: string,
  csvText: string,
  options: { dataVintage?: string; preview: boolean },
): Promise<DcSystemImportOutcome> {
  const parsed = parseDcSystemCsv(csvText, { defaultDataVintage: options.dataVintage });
  const base = { type: "dc_systems" as const, format: parsed.format, totalRows: parsed.totalRows };
  if (parsed.errors.length > 0 || parsed.valid.length === 0) {
    const errors = parsed.errors.length > 0
      ? parsed.errors
      : [{ row: 0, field: "file", message: "No valid rows — nothing imported" }];
    return {
      kind: "invalid",
      result: { ...base, ...ZERO, applied: false, complete: false, errors, ignoredReviewStatus: 0 },
    };
  }
  const diff = diffCustodianRows(parsed.valid, await loadCustodianState(db));
  const counted = {
    ...base,
    unchanged: diff.unchanged.length,
    errors: [],
    ignoredReviewStatus: parsed.ignoredReviewStatus,
  };
  if (options.preview) {
    // A preview performs only loadCustodianState's two reads; it writes nothing (S12/A8).
    return {
      kind: "preview",
      result: {
        ...counted,
        inserted: diff.new.length + diff.changed.length,
        superseded: diff.changed.length,
        withdrawn: diff.withdrawn.length,
        applied: false,
        complete: false,
      },
    };
  }
  const outcome = await applyCustodianDiff(db, userId, diff);
  if (outcome.kind !== "applied") return outcome;
  return { kind: "applied", result: { ...counted, ...outcome.result, applied: true } };
}
