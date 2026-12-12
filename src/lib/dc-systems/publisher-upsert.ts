/**
 * Publisher catalogue preview/confirm orchestration (EBATT-671 Sprint 4, spec
 * §4.7 as amended by drift 1): read the state, diff, hash, warn, and — only on
 * a confirm whose hash matches — apply the diff in one guarded batch. Writes
 * nothing on a preview, a stale hash, a refusal or a rolled-back batch.
 * OD-39 (EBATT-725): a new or changed row without all three rating-basis fields
 * is refused on preview and confirm, before the hash check.
 * `server-only`: it imports the server-only plausibility module.
 */
import "server-only";
import type { D1Database } from "@/lib/cloudflare-types";
import type { MembershipRole } from "@/lib/orgs/types";
import {
  checkDcSystemPlausibility,
  type DcPlausibilityInput,
  type DcPlausibilityWarning,
} from "@/lib/calculations/server/dc-system/plausibility";
import {
  diffPublisherRows,
  hashPublisherDiff,
  type PublisherDiff,
  type PublisherDiffScope,
} from "./publisher-diff";
import {
  applyPublisherDiff,
  loadPublisherState,
  type PublisherApplyOutcome,
  type PublisherApplyResult,
} from "./publisher-queries";
import type { PublisherDcSystemRow } from "./publisher-rows";
import {
  missingRatingBasisFields,
  type RatingBasisField,
} from "./rating-basis";

/** Catalogue writes are org-level: owner and admin members only. */
export const CATALOGUE_WRITE_ROLES: readonly MembershipRole[] = ["owner", "admin"];

export type PublisherUpsertMode = "preview" | "confirm";

export interface PublisherUpsertInput {
  orgId: string;
  /** The acting user; the A1 SQL guard re-checks this user's membership in the write. */
  userId: string;
  rows: PublisherDcSystemRow[];
  scope: PublisherDiffScope;
  dataVintage: string;
  mode: PublisherUpsertMode;
  /** Required when mode is "confirm". */
  previewHash?: string;
}

export interface PublisherUpsertResult {
  mode: PublisherUpsertMode;
  orgId: string;
  dataVintage: string;
  counts: { new: number; changed: number; unchanged: number; withdrawn: number };
  diff: PublisherDiff;
  warnings: DcPlausibilityWarning[];
  /** true → new/changed rows are (preview: would be) written pending_review. */
  firstPublication: boolean;
  previewHash: string;
  /** false on every preview; true only after applyPublisherDiff committed completely. */
  written: boolean;
  applied: PublisherApplyResult | null;
}

export type PublisherUpsertOutcome =
  | { ok: true; result: PublisherUpsertResult }
  | { ok: false; kind: "stale_preview"; previewHash: string }
  | { ok: false; kind: "forbidden" }
  | { ok: false; kind: "conflict"; reason: "state" | "unique" }
  | { ok: false; kind: "incomplete"; applied: PublisherApplyResult }
  | { ok: false; kind: "basis_missing"; errors: BasisFieldError[] };

/** One missing basis field of one new or changed row. `row` is 1-based in the upload. */
export interface BasisFieldError {
  row: number;
  systemCode: string;
  field: RatingBasisField;
  message: string;
}

/** How many system codes the refusal message names before "and N more". */
const BASIS_MESSAGE_CODES = 5;

/** OD-39: every new or changed row states all three basis fields. Unchanged rows are not checked,
 *  so an already published row without a basis stays valid. */
export function basisFieldErrors(
  rows: readonly PublisherDcSystemRow[],
  diff: PublisherDiff,
): BasisFieldError[] {
  const position = new Map(rows.map((row, index) => [row.system_code, index + 1]));
  return [...diff.new, ...diff.changed].flatMap((entry) =>
    missingRatingBasisFields(entry.row).map((field) => ({
      row: position.get(entry.systemCode) ?? 0,
      systemCode: entry.systemCode,
      field,
      message: `${field} is required on a new or changed row (OD-39)`,
    })),
  );
}

/** The route's message names every missing field, because the console shows only the message. */
export function basisMissingMessage(errors: readonly BasisFieldError[]): string {
  const fields = [...new Set(errors.map((error) => error.field))];
  const codes = [...new Set(errors.map((error) => error.systemCode))];
  const listed = codes.slice(0, BASIS_MESSAGE_CODES).join(", ");
  const more =
    codes.length > BASIS_MESSAGE_CODES ? ` and ${codes.length - BASIS_MESSAGE_CODES} more` : "";
  return (
    `Rating basis required on every new or changed row (OD-39) — nothing written. ` +
    `Missing ${fields.join(", ")} on ${listed}${more}`
  );
}

/** Row → the plausibility module's camelCase input (warnings only, never blocking). */
function toPlausibilityInput(row: PublisherDcSystemRow): DcPlausibilityInput {
  return {
    systemCode: row.system_code,
    batteryVoltage: row.battery_voltage,
    chargerAmps: row.charger_amps,
    batteryCapacityAmpHours: row.battery_capacity_amp_hours,
    batteryEnclosureHeightMm: row.battery_enclosure_height_mm,
    batteryEnclosureWidthMm: row.battery_enclosure_width_mm,
    batteryEnclosureDepthMm: row.battery_enclosure_depth_mm,
    heatOutputW: row.heat_output_w ?? null,
  };
}

/** A1: `written` is true only for a committed batch whose every statement
 *  changed exactly the rows it planned. */
function mapApplyOutcome(
  outcome: PublisherApplyOutcome,
  result: PublisherUpsertResult,
): PublisherUpsertOutcome {
  switch (outcome.kind) {
    case "forbidden":
      return { ok: false, kind: "forbidden" };
    case "conflict":
      return { ok: false, kind: "conflict", reason: outcome.reason };
    case "applied":
      return outcome.result.complete
        ? { ok: true, result: { ...result, written: true, applied: outcome.result } }
        : { ok: false, kind: "incomplete", applied: outcome.result };
  }
}

export async function runPublisherUpsert(
  db: D1Database,
  input: PublisherUpsertInput,
): Promise<PublisherUpsertOutcome> {
  const state = await loadPublisherState(db, input.orgId);
  const diff = diffPublisherRows(input.rows, state, {
    scope: input.scope,
    dataVintage: input.dataVintage,
  });
  const missing = basisFieldErrors(input.rows, diff);
  if (missing.length > 0) return { ok: false, kind: "basis_missing", errors: missing };
  const previewHash = await hashPublisherDiff(diff, input.dataVintage);
  const warnings = [...diff.new, ...diff.changed].flatMap((entry) =>
    checkDcSystemPlausibility(toPlausibilityInput(entry.row)),
  );
  const result: PublisherUpsertResult = {
    mode: input.mode,
    orgId: input.orgId,
    dataVintage: input.dataVintage,
    counts: {
      new: diff.new.length,
      changed: diff.changed.length,
      unchanged: diff.unchanged.length,
      withdrawn: diff.withdrawn.length,
    },
    diff,
    warnings,
    firstPublication: !state.hasPublication,
    previewHash,
    written: false,
    applied: null,
  };
  if (input.mode === "preview") return { ok: true, result };
  if (input.previewHash !== previewHash) return { ok: false, kind: "stale_preview", previewHash };
  const applied = await applyPublisherDiff(
    db,
    { orgId: input.orgId, userId: input.userId },
    diff,
    { dataVintage: input.dataVintage, publish: state.hasPublication },
  );
  return mapApplyOutcome(applied, result);
}
