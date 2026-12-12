/**
 * EBATT-317 Sprint 1 — pure promotion decision gate for Atlas products.
 *
 * `evaluatePromotionGates` composes EBATT-316's already-deployed `ProductReadiness`
 * (the single source of truth for "is this product's data promotable") with
 * overwrite-protection and manufacturer-stage inputs, returning either
 * `{ ok: true, readiness }` or a `{ ok: false, status: 409, code, message }`
 * rejection carrying the exact reviewer-facing reason.
 *
 * Pure leaf: no I/O, no runtime deps beyond EBATT-316's constant. DARK this sprint
 * (only its own test imports it) — the Sprint 5 promote-product route is its first
 * production consumer. Interface transcribed verbatim from SPEC.md §4.
 */
import { UNSUPPORTED_CHEMISTRY_MESSAGE } from "@/lib/atlas/promotion-readiness"; // EBATT-316
import type { ProductReadiness } from "@/lib/atlas/promotion-readiness";

/**
 * EBATT-490 — the gate promotion-readiness.ts:96-97 documented and EBATT-317
 * never implemented. Promoting a zero-row product writes a `batteries` row the
 * IEEE 485 engine cannot size. ADVISORY fields (discharge_anchor_480_missing)
 * must NEVER be read here — this gate is row-count only.
 */
export const DISCHARGE_ROWS_MISSING_MESSAGE =
  "No discharge-rate rows — IEEE 485 cannot size a battery without a discharge curve. Enter the datasheet's discharge table before promoting.";

/**
 * Result of the per-product promotion gate. On rejection the `status` is always
 * 409 and `code` is one of the six fixed §4 gate codes; `missing_fields` is
 * populated only for `specs_incomplete`.
 */
export type GateResult =
  | { ok: true; readiness: ProductReadiness }
  | {
      ok: false;
      status: 409;
      code:
        | "chemistry_unsupported"
        | "chemistry_unconfirmed"
        | "specs_incomplete"
        | "discharge_rows_missing" // EBATT-490
        | "exists_no_overwrite"
        | "source_balance";
      message: string;
      missing_fields?: string[];
    };

/**
 * Pinned message: mirrors the manufacturer decision route
 * (`review/[manufacturerId]/decision/route.ts:107-113`) so the per-product
 * promote gate enforces the SAME soft-block wording as manufacturer approval.
 */
const SOURCE_BALANCE_MESSAGE =
  "source_balance_satisfied=0 — /query will refuse this manufacturer; pass override to force";

type GateRejection = Extract<GateResult, { ok: false }>;

/** Build a 409 rejection; `missing_fields` is included only when provided. */
function reject(
  code: GateRejection["code"],
  message: string,
  missing_fields?: string[],
): GateRejection {
  return {
    ok: false,
    status: 409,
    code,
    message,
    ...(missing_fields ? { missing_fields } : {}),
  };
}

/**
 * Evaluate the promotion gates in deterministic order (chemistry legitimacy →
 * spec completeness → discharge-curve presence → overwrite protection → serving
 * legitimacy). The FIRST failing check short-circuits; falling through all checks
 * returns `{ ok: true }`.
 *
 * The `source_balance` gate is conditional on manufacturer stage: an already
 * `approved` manufacturer skips it entirely (its serving legitimacy is settled).
 */
export function evaluatePromotionGates(args: {
  readiness: ProductReadiness;
  existingBatteryId: number | null;
  overwriteExisting: boolean;
  manufacturerStage: string;
  sourceBalanceSatisfied: 0 | 1;
  overrideSourceBalance: boolean;
}): GateResult {
  const { readiness } = args;

  if (readiness.chemistry_status === "unsupported") {
    return reject("chemistry_unsupported", UNSUPPORTED_CHEMISTRY_MESSAGE);
  }

  if (readiness.chemistry_status === "unconfirmed") {
    return reject(
      "chemistry_unconfirmed",
      "Chemistry mapping not confirmed — a reviewer must confirm the mapped chemistry in curation before promotion.",
    );
  }

  if (!readiness.specs_complete) {
    return reject(
      "specs_incomplete",
      `Required battery specs incomplete — missing: ${readiness.missing_fields.join(", ")}`,
      readiness.missing_fields,
    );
  }

  // EBATT-490 — the gate promotion-readiness.ts:96-97 documented and EBATT-317
  // never implemented. Promoting a zero-row product writes a `batteries` row the
  // IEEE 485 engine cannot size. Row count ONLY: the 480-minute anchor is
  // advisory and must never be read here.
  if (readiness.discharge_row_count === 0) {
    return reject("discharge_rows_missing", DISCHARGE_ROWS_MISSING_MESSAGE);
  }

  if (args.existingBatteryId !== null && args.overwriteExisting !== true) {
    return reject(
      "exists_no_overwrite",
      "A catalog battery already exists for this manufacturer + model — pass overwriteExisting:true to replace it.",
    );
  }

  if (
    args.manufacturerStage !== "approved" &&
    args.sourceBalanceSatisfied === 0 &&
    !args.overrideSourceBalance
  ) {
    return reject("source_balance", SOURCE_BALANCE_MESSAGE);
  }

  return { ok: true, readiness };
}
