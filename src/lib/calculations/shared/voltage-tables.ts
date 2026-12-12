import type { IEEE485BatteryType } from "./types";

/**
 * ADR-019 ruling (a) — EODV is keyed to DUTY PROFILE, not a constant.
 * The `maxDurationMinutes` bound on the 1.67 row is ADR-019:46's
 * "must not be offered for run-times >= 3 h", expressed so it is enforceable
 * rather than advisory.
 */
export interface EodvApplicationClass {
  readonly voltsPerCell: number;
  readonly label: string;
  readonly maxDurationMinutes: number | null;
}

export const LEAD_ACID_EODV_CLASSES: readonly EodvApplicationClass[] = [
  { voltsPerCell: 1.67, label: "Short, sharp discharge (5-30 min, high-power AC UPS)", maxDurationMinutes: 180 },
  { voltsPerCell: 1.75, label: "Standby DC, discharged a few times per year", maxDurationMinutes: null },
  // ADR-019 addendum (a.5) — the FIFTH class. 1.80 is the second-most-common end voltage in the
  // catalogue (892 rows, 460 of them at >= 3 h) and is named in the vendor prose ADR-019 already
  // cites: the Modular Range's "normally terminate at 1.75/1.80 volts per cell", and the ST Range
  // hours tables' 1.85/1.80/1.75. Its absence from ruling (a)'s original table was an omission,
  // not an exclusion — and while absent, ruling (d)'s atypical tier fired on a value backed by 892
  // rows of our own datasheet data. The DEFAULT is unchanged at 1.85.
  { voltsPerCell: 1.8, label: "Long, low-rate standby (the vendor's long-discharge terminus)", maxDurationMinutes: null },
  { voltsPerCell: 1.85, label: "Normal industrial", maxDurationMinutes: null },
  { voltsPerCell: 1.9, label: "Solar / daily cycling", maxDurationMinutes: null },
];

/**
 * ADR-019 (a) "Default: 1.85 V/cell" (:51) and (a.2) (:71-79).
 *
 * NOTE the LiFePO4 entry: ADR-019 (a.2) SUPERSEDES `LITHIUM_EODV_SENTINEL` as a
 * physics claim. The sentinel remains correct as the CATALOGUE-ingest fact it
 * always was (see `discharge-rules.ts:21`) and is deliberately not touched.
 */
export const DEFAULT_EODV_VPC: Record<IEEE485BatteryType, number> = {
  vrla: 1.85,
  vla: 1.85,
  nicad: 1.0,
  lithium: 2.8,
};

/** Absolute per-chemistry admissibility for a CALCULATOR input (ADR-019 (a)/(a.2)). */
export const EODV_INPUT_BOUNDS: Record<IEEE485BatteryType, { min: number; max: number }> = {
  // PROVENANCE, per bound. ADR-019-SOURCED: nicad.min 0.80 ((a.2):73-74) and lithium.min 2.50 ((a.2):75,
  // "absolute floor"). BYTE-IDENTICAL to the shipped EBATT-408 EODV_POLICY (discharge-rules.ts:42-47):
  // that same nicad.min, plus vrla/vla {1.60, 2.00} and nicad.max 1.10. THIS SPEC'S CHOICE: lithium.max
  // 3.20 alone, LiFePO4's policy entry being a sentinel with no min/max. Each max is the chemistry's
  // nominal cell voltage (an EODV at or above nominal is not a discharge) EXCEPT nicad 1.15 - ADR-019
  // addendum (a.4), which widened the INGEST ceiling 1.10 -> 1.15 to admit EverExceed's Pocket Plate
  // EBL Range 1.14 V/cell tables (~1,450 current values the old bound rejected outright). This table
  // MUST track that move: Sprint 1 case 9 pins it byte-identical to EODV_POLICY, and the two live in
  // different files, so a divergence merges cleanly and only turns red afterwards. 1.60 sits BELOW ADR-019's
  // lowest duty class (1.67) so a lawful custom value is not hard-rejected; the admissible-but-atypical
  // gap is isTypicalLeadAcidEodv's job, NOT this table's. If the owner fixes a floor, UPDATE this text.
  vrla: { min: 1.6, max: 2.0 },
  vla: { min: 1.6, max: 2.0 },
  nicad: { min: 0.8, max: 1.15 },
  lithium: { min: 2.5, max: 3.2 },
};

/**
 * ADR-019 (d) MIDDLE TIER (:147-149) — "warn and require explicit
 * acknowledgement for values that are plausible but atypical, and mark those
 * results non-final".
 *
 * Hard-reject (EODV_INPUT_BOUNDS) and never-clamp are the outer two tiers and
 * are implemented in voltage-window.ts. This is the middle one: a lead-acid
 * EODV can be inside its bounds and still match NO adjudicated duty class —
 * 1.60 and 1.95 both do. Without this, such a value produces a clean report
 * with no flag at all, which is precisely the failure ADR-019 (d) names.
 *
 * Non-lead-acid chemistries have no duty-class table, so they are always
 * "typical" here and are governed by the bounds alone.
 */
export function isTypicalLeadAcidEodv(
  batteryType: IEEE485BatteryType,
  voltsPerCell: number,
): boolean {
  if (batteryType !== "vrla" && batteryType !== "vla") return true;
  return LEAD_ACID_EODV_CLASSES.some((c) => c.voltsPerCell === voltsPerCell);
}

/**
 * ADR-019 ruling (b) (:88-98) — equalize is keyed to CONSTRUCTION, not chemistry.
 * This table is a REFERENCE the operator selects from. The engine NEVER picks a
 * row on the operator's behalf: for `vrla` alone ADR-019 lists 2.40, 2.35 and
 * "none required", and construction is not a stored field in this repository
 * (its inference is P15's deliverable). Silently choosing one would be exactly
 * the inference ADR-017:262-265 forbids.
 */
export interface ConstructionVoltages {
  readonly construction: string;
  readonly appliesTo: readonly IEEE485BatteryType[];
  readonly floatVpc: number;
  readonly equalizeVpc: number | null;
  readonly note: string;
}

export const CONSTRUCTION_VOLTAGES: readonly ConstructionVoltages[] = [
  { construction: "Vented tubular (OPzS)", appliesTo: ["vla"], floatVpc: 2.25, equalizeVpc: 2.4, note: "max 12 h" },
  { construction: "VR tubular gel (OPzV)", appliesTo: ["vrla"], floatVpc: 2.25, equalizeVpc: 2.4, note: "max 12 h" },
  { construction: "VR AGM", appliesTo: ["vrla"], floatVpc: 2.25, equalizeVpc: 2.35, note: "12-24 h; below 2.29 equalization does not occur at all" },
  { construction: "VR flat-plate gel", appliesTo: ["vrla"], floatVpc: 2.25, equalizeVpc: null, note: "none required - gel does not stratify" },
  // ADR-019 addendum (b.3) — NiCd float is keyed to CHARGE RATE, exactly as (a.2) keys NiCd END
  // voltage to discharge rate. Ruling (b) recorded only the medium-rate band, so a LOW-RATE
  // installation floated on it sits ~0.06 V/cell low. (b.3): "No single NiCd float point value may
  // be presented as THE NiCd float. Any implementation choosing one must record which rate class it
  // belongs to." Both rows therefore name their rate class. Equalize now carries the 12 h duration
  // ruling (b) omitted for NiCd while giving it for the lead-acid tubular rows.
  { construction: "NiCd vented pocket plate, low rate", appliesTo: ["nicad"], floatVpc: 1.49, equalizeVpc: 1.6, note: "float 1.48-1.50 band (LOW RATE); 1.55-1.60 equalize band, max 12 h" },
  { construction: "NiCd vented pocket plate, medium rate", appliesTo: ["nicad"], floatVpc: 1.43, equalizeVpc: 1.6, note: "float 1.42-1.45 band (MEDIUM RATE); 1.55-1.60 equalize band, max 12 h" },
  { construction: "LiFePO4", appliesTo: ["lithium"], floatVpc: 3.6, equalizeVpc: null, note: "not boosted" },
];

/** ADR-019 (b.2) (:104-112). The owner's ruling GOVERNS over the vendor table. */
export const FLOAT_TEMPCO_V_PER_CELL_PER_C = -0.003;

/**
 * NOMINAL per-cell voltage — a deliberate mirror of
 * `server/tables/battery-specs.ts:61-66`, NOT a second opinion.
 *
 * Why duplicated: `shared/` never imports `server/` (verified), and the Zod
 * schema in `shared/` needs this to evaluate the fallback branch. The
 * precedent is `src/lib/project-workflow/calculator-bridge.ts:64`, which
 * already declares its own local copy for the same reason.
 *
 * Sprint 1 test 8 asserts this table is value-identical to the server table,
 * so the duplicate CANNOT drift silently.
 */
export const NOMINAL_CELL_VOLTAGE: Record<IEEE485BatteryType, number> = {
  vrla: 2.0,
  vla: 2.0,
  nicad: 1.2,
  lithium: 3.2,
};
