import type { IEEE485BatteryType } from "./types";
import {
  CONSTRUCTION_VOLTAGES,
  EODV_INPUT_BOUNDS,
  LEAD_ACID_EODV_CLASSES,
  NOMINAL_CELL_VOLTAGE,
  isTypicalLeadAcidEodv,
} from "./voltage-tables";

export interface VoltageWindowInputs {
  batteryType: IEEE485BatteryType;
  systemVoltage: number;
  totalDurationMinutes: number;
  endOfDischargeVoltage: number;
  equalizeVoltage?: number;
  minOperatingVoltage?: number;
  maxChargeVoltage?: number;
  /** Rule 2's cable term. Defaults to 0 = NOT MODELLED, and is disclosed as such. */
  cableVoltageDrop?: number;
}

export type CellCountBasis =
  /** IEEE 485 6.2.2 rule 1: floor(maxChargeVoltage / equalizeVoltage). */
  | { kind: "equalizing"; cells: number; maxChargeVoltage: number; equalizeVoltage: number }
  /** Pre-existing behaviour: ceil(systemVoltage / nominal). NOT 6.2.2-conformant. */
  | { kind: "nominal"; cells: number; reason: string };

export interface BoundCheck {
  satisfied: boolean;
  stringVoltage: number;
  limitVoltage: number;
  /** SIGNED headroom. NEGATIVE ALWAYS MEANS BREACH, on both bounds. */
  marginVolts: number;
  message: string;
}

/**
 * EBATT-441 Sprint 6. The voltages this verdict was computed FROM, echoed verbatim
 * so downstream consumers (the paid PDF; the drawings BOM in Sprint 7) print what
 * the operator entered instead of back-deriving it.
 *
 * WHY AN ECHO RATHER THAN A BACK-DERIVATION - two independent reasons, both real:
 *   1. `endOfDischargeVoltage` appears NOWHERE ELSE on this verdict.
 *      `lowerBound.stringVoltage / basis.cells` recovers it only when a minimum
 *      operating voltage was supplied, and only lossily: `stringVoltage` has been
 *      through `roundV` (3 dp). A procurement document that prints a back-derived
 *      number is asserting a value the operator never typed.
 *   2. `equalizeVoltage` survives on `basis` ONLY when `basis.kind === "equalizing"`,
 *      which needs BOTH equalize and max-charge. Supplied alone, it is lost.
 *
 * This is additive INSIDE `voltageWindow`. `IEEE485_RESULT_KEYS`
 * (ieee485-characterization.test.ts) pins TOP-LEVEL result keys only. That list is
 * extended under the protocol the characterisation file's header sets out, never
 * by a silent insertion; EBATT-724 / DV-13 is the current growth.
 */
export interface VoltageWindowEcho {
  /** Post-default resolution (voltage-window-inputs.ts:53). Always a number. */
  readonly endOfDischargeVoltage: number;
  readonly equalizeVoltage: number | null;
  readonly minOperatingVoltage: number | null;
  readonly maxChargeVoltage: number | null;
  /** 0 means NOT MODELLED, not "measured as zero" - the verdict's own note says so. */
  readonly cableVoltageDrop: number;
}

export interface VoltageWindowVerdict {
  basis: CellCountBasis;
  /** Rule 2. `null` when no minimum operating voltage was supplied. */
  minimumCellVoltage: number | null;
  /** ADR-019 (c): cells x EODV >= V_load_min. */
  lowerBound: BoundCheck | null;
  /** ADR-019 (c): cells x V_equalize <= V_load_max. */
  upperBound: BoundCheck | null;
  /** Rule 3, REPORTED not applied (SPEC 2.3). */
  suggestedCellCount: number | null;
  warnings: string[];
  notes: string[];
  /** SPEC 5 Sprint 6. What this verdict was computed from. Never back-derive these. */
  readonly inputs: VoltageWindowEcho;
}

/** Volts are reported to 3 dp. Raw IEEE-754 gives 24*2.4 = 57.599999999999994 and
 *  24*1.75 - 43.2 = -1.2000000000000028, both of which fail an exact assertion. */
const roundV = (v: number): number => Math.round(v * 1000) / 1000;

/**
 * FLOOR A VOLTAGE QUOTIENT. Every `Math.floor(a / b)` over volts in this module MUST go
 * through here - a bare floor is a silently wrong procurement number, one cell too few.
 *
 * Two live traps, both reproduced and pinned by tests G1 and G4:
 *  - 65.8 / 2.35 === 27.999999999999996 (rule 1, VR AGM at ADR-019 (b)'s equalize)
 *  - 105.6 / 1.60 === 65.99999999999999 (rule 3, vrla at EODV_INPUT_BOUNDS.min)
 * Sweeping 20.0-600.0 V in 0.1 V steps gives 120 such values against the 1.60 floor and
 * 240 against nicad's 0.80. Rounding to 6 dp first is far tighter than any real tolerance
 * (1 uV/cell) and wider than the ~1e-14 IEEE-754 error it exists to absorb.
 *
 * This is ONE helper used at BOTH sites on purpose: the two floors drifted apart once
 * already (rule 1 guarded, rule 3 not), which is the defect this shape prevents recurring.
 */
const floorQuotient = (numerator: number, denominator: number): number =>
  Math.floor(Math.round((numerator / denominator) * 1e6) / 1e6);

export function deriveCellCount(i: VoltageWindowInputs): CellCountBasis {
  // IEEE 485 6.2.2 rule 1 (IEEE485-SOURCES.md:90): cells = MAXIMUM system voltage /
  // EQUALIZING cell voltage. FLOOR, not ceil: one more cell would put the string above
  // the operator's maximum at equalize, the very breach ADR-019 (c)'s upper bound catches.
  if (i.maxChargeVoltage != null && i.equalizeVoltage != null) {
    return {
      kind: "equalizing",
      // Guard the quotient BEFORE flooring - see floorQuotient. 24 such pairs exist among
      // the equalize voltages this repository uses.
      cells: floorQuotient(i.maxChargeVoltage, i.equalizeVoltage),
      maxChargeVoltage: i.maxChargeVoltage,
      equalizeVoltage: i.equalizeVoltage,
    };
  }
  // ADR-019 (c) REJECTS deriving the window from a percentage of nominal (:116-120), so with
  // either input absent there is no lawful way to obtain a maximum system voltage. Fall back
  // to the pre-EBATT-441 nominal division and SAY SO - disclosure is what keeps this out of
  // Claim-Effect Parity. Byte-identical in behaviour to engine-ieee485.ts:412-413.
  return {
    kind: "nominal",
    cells: Math.ceil(i.systemVoltage / (NOMINAL_CELL_VOLTAGE[i.batteryType] || 2.0)),
    reason:
      "Cell count is the nominal division, NOT IEEE 485 6.2.2 rule 1: no " +
      "maximum charge voltage and equalizing voltage were supplied. ADR-019 (c) " +
      "forbids inferring the window from a percentage of nominal.",
  };
}

/**
 * ADR-019 (c) lower bound: cells x EODV >= V_load_min.
 *
 * Exported so it is reachable with an EXTERNALLY supplied cell count, which is what
 * SPEC 5 Sprint 2 cases 8 and 9 require - see checkUpperBound for why that matters.
 */
export function checkLowerBound(cells: number, eodv: number, limitVoltage: number): BoundCheck {
  const stringVoltage = roundV(cells * eodv);
  const limit = roundV(limitVoltage);
  return {
    satisfied: stringVoltage >= limit,
    stringVoltage,
    limitVoltage: limit,
    marginVolts: roundV(stringVoltage - limit),
    message: `${cells} cells at ${eodv} V/cell end-of-discharge give ${stringVoltage} V against a minimum battery voltage of ${limit} V (ADR-019 (c)).`,
  };
}

/**
 * ADR-019 (c) upper bound: cells x V_equalize <= V_load_max.
 *
 * TAUTOLOGICAL under rule 1 and deliberately so: rule 1 sets cells =
 * floor(V_load_max / V_equalize), so the product can never exceed V_load_max on any path
 * evaluateVoltageWindow reaches today. That is exactly what FLOORING buys - do NOT "fix"
 * the floor to a ceil or round, which would break ADR-019 (c) outright. The check is
 * exported and separately tested so it stays honest when a later sprint supplies a cell
 * count this module did not derive.
 */
export function checkUpperBound(cells: number, equalizeVoltage: number, limitVoltage: number): BoundCheck {
  const stringVoltage = roundV(cells * equalizeVoltage);
  const limit = roundV(limitVoltage);
  return {
    satisfied: stringVoltage <= limit,
    stringVoltage,
    limitVoltage: limit,
    marginVolts: roundV(limit - stringVoltage),
    message: `${cells} cells at ${equalizeVoltage} V/cell equalizing give ${stringVoltage} V against a maximum of ${limit} V (ADR-019 (c)).`,
  };
}

/**
 * ADR-019 (d) HARD-REJECT tier (:141-147). Returns [] when admissible; NEVER throws.
 * Every message states the valid range and the reason, as :147 requires.
 * Bounds Zod already enforces at the Sprint 3 boundary (.positive(), .nonnegative())
 * are deliberately not re-checked here.
 */
export function checkVoltageInputsAdmissible(i: VoltageWindowInputs): string[] {
  const errors: string[] = [];
  const bounds = EODV_INPUT_BOUNDS[i.batteryType];
  if (bounds && (i.endOfDischargeVoltage < bounds.min || i.endOfDischargeVoltage > bounds.max)) {
    errors.push(
      `End-of-discharge voltage ${i.endOfDischargeVoltage} V/cell is outside the admissible range for ${i.batteryType} (${bounds.min}-${bounds.max} V/cell, ADR-019 (a)/(a.2)): below the range over-discharges the cell, at or above it is not a discharge.`,
    );
  }
  // ADR-019 (a):46 - the 1.67 V/cell class "must not be offered for run-times >= 3 h".
  // The bound is EXCLUSIVE: ">= 3 h" bars exactly 180 min, so this is `>=` and NOT `>`.
  // Compared against the CLASS ROW's own bound; 1.67 and 180 are never hard-coded here.
  const dutyClass = LEAD_ACID_EODV_CLASSES.find((c) => c.voltsPerCell === i.endOfDischargeVoltage);
  if (
    (i.batteryType === "vrla" || i.batteryType === "vla") &&
    dutyClass?.maxDurationMinutes != null &&
    i.totalDurationMinutes >= dutyClass.maxDurationMinutes
  ) {
    errors.push(
      `End-of-discharge voltage ${dutyClass.voltsPerCell} V/cell is the "${dutyClass.label}" duty class and is admissible only BELOW ${dutyClass.maxDurationMinutes} min (requested ${i.totalDurationMinutes} min): ADR-019 (a) bars it AT OR ABOVE that run-time.`,
    );
  }
  // ADR-019 (b)/(d):145 - float is 2.25 V/cell across every lead-acid construction. Derive it
  // from the table rather than restating it; when no row matches the chemistry, SKIP rather
  // than guess.
  const floats = CONSTRUCTION_VOLTAGES.filter((r) => r.appliesTo.includes(i.batteryType)).map((r) => r.floatVpc);
  if (i.equalizeVoltage != null && floats.length > 0) {
    const floatVpc = Math.min(...floats);
    if (i.equalizeVoltage < floatVpc) {
      errors.push(
        `Equalizing voltage ${i.equalizeVoltage} V/cell is below the ${floatVpc} V/cell float voltage for ${i.batteryType} (ADR-019 (b)): an equalize at or below float does not equalize at all.`,
      );
    }
  }
  // NOT in the SPEC, added under ADR-019 (d):145's "any input violating a physical
  // constraint": this is the only route by which rule 1 can return ZERO cells
  // (floor(50/60) = 0), which makes every downstream division meaningless.
  if (i.maxChargeVoltage != null && i.equalizeVoltage != null && i.maxChargeVoltage < i.equalizeVoltage) {
    errors.push(
      `Maximum charge voltage ${i.maxChargeVoltage} V is below the ${i.equalizeVoltage} V/cell equalizing voltage: the maximum system voltage must admit at least one cell at equalize, or IEEE 485 6.2.2 rule 1 yields zero cells.`,
    );
  }
  if (!(i.totalDurationMinutes > 0)) {
    errors.push(
      `Total discharge duration ${i.totalDurationMinutes} min is not positive: a duty cycle must have a positive run-time (ADR-019 (d):145).`,
    );
  }
  return errors;
}

/**
 * IEEE 485 6.2.2 rule 3 (IEEE485-SOURCES.md:90-94), REPORTED never applied (SPEC 2.3).
 *
 * TWO breaches in OPPOSITE directions, and the SPEC's stated direction is corrected here:
 *  - ADR-019 (c) LOWER bound broken: the string is too low, so the count must RISE.
 *    "Reduce the cell count" cannot be the remedy - 24 x 1.75 = 42.0 < 43.2 is fixed by
 *    ceil(43.2/1.75) = 25, and reducing to 23 gives 40.25 V, further below the limit.
 *  - Rule 3's FLOOR broken: rule 2's computed minimum cell voltage falls under the
 *    chemistry's absolute floor, i.e. the design plans an over-discharge, so the count
 *    must FALL. This is the question "reduce the cell count" actually answers.
 *
 * The floor used is EODV_INPUT_BOUNDS[t].min, the per-chemistry ABSOLUTE floor - NOT a
 * discharge-time-keyed datasheet minimum, whose lookup is deferred to P15 / ADR-016
 * (SPEC 7.3). Each note says so, because the two are not the same number.
 *
 * The branches are PROVABLY DISJOINT: both firing would need floorMin > EODV, which
 * checkVoltageInputsAdmissible rejects. Pinned by the sweep test.
 */
function suggestCellCount(
  i: VoltageWindowInputs,
  cells: number,
  requiredVolts: number,
): { cells: number; note: string } | null {
  const eodv = i.endOfDischargeVoltage;
  if (cells * eodv < requiredVolts) {
    const suggested = Math.ceil(requiredVolts / eodv);
    return {
      cells: suggested,
      note: `Suggested cell count ${suggested} (IEEE 485 6.2.2 rule 3, REPORTED not applied): ${cells} cells at ${eodv} V/cell give ${roundV(cells * eodv)} V, under the ${roundV(requiredVolts)} V minimum battery voltage, so the count must RISE (ADR-019 (c) lower bound).`,
    };
  }
  const floorMin = EODV_INPUT_BOUNDS[i.batteryType]?.min;
  const minVpc = roundV(requiredVolts / cells);
  if (floorMin != null && minVpc < floorMin) {
    // Same guard as rule 1's floor, same helper: 105.6/1.60 === 65.99999999999999, and a bare
    // Math.floor prints 65 beside the words "Suggested cell count" where 66 is correct.
    const suggested = floorQuotient(requiredVolts, floorMin);
    return {
      cells: suggested,
      note: `Suggested cell count ${suggested} (IEEE 485 6.2.2 rule 3, REPORTED not applied): the computed minimum cell voltage ${minVpc} V/cell is under the ${floorMin} V/cell absolute floor for ${i.batteryType}, so the count must FALL. That floor is the per-chemistry absolute floor (ADR-019 (a)/(a.2)), NOT a discharge-time-keyed datasheet minimum - that lookup is deferred to P15 / ADR-016.`,
    };
  }
  return null;
}

/**
 * ADR-019 (d) WARN/REPORT tier. Never throws, never clamps, never mutates its argument.
 *
 * PRECONDITION: callers MUST gate on `checkVoltageInputsAdmissible` first and only call this
 * on an input that returned []. This function ASSUMES an admissible input and does not
 * re-check the hard-reject tier - so on a rejected value its "is admissible but is not one of
 * the five IEEE 485 duty classes" warning (SPEC 4.2 as amended by ADR-019 (a.5)) states something
 * the hard-reject tier contradicts: an EODV of 1.5 on vrla is described as admissible while
 * `checkVoltageInputsAdmissible` rejects it outright.
 */
export function evaluateVoltageWindow(i: VoltageWindowInputs): VoltageWindowVerdict {
  const basis = deriveCellCount(i);
  const drop = i.cableVoltageDrop ?? 0;
  const notes: string[] = [];
  const warnings: string[] = [];
  if (basis.kind === "nominal") notes.push(basis.reason);
  if (drop === 0) {
    notes.push("Cable voltage drop is 0 V: NOT MODELLED, rather than measured as zero.");
  }
  // Rule 2 (IEEE485-SOURCES.md:91-92): minimum battery voltage = minimum SYSTEM voltage plus
  // cable drop. The same sum is the lower bound's limit, so ADR-019 (c)'s check and rule 3's
  // remedy cannot disagree about what the string has to reach. With the default drop = 0 it
  // is ADR-019 (c)'s V_load_min exactly.
  const required = i.minOperatingVoltage != null ? i.minOperatingVoltage + drop : null;
  // The two bounds are computed INDEPENDENTLY; neither short-circuits the other, because
  // ADR-019:129-130 makes them mandatory rather than alternatives.
  const lowerBound = required != null ? checkLowerBound(basis.cells, i.endOfDischargeVoltage, required) : null;
  const upperBound =
    i.equalizeVoltage != null && i.maxChargeVoltage != null
      ? checkUpperBound(basis.cells, i.equalizeVoltage, i.maxChargeVoltage)
      : null;
  const suggestion = required != null ? suggestCellCount(i, basis.cells, required) : null;
  if (suggestion) notes.push(suggestion.note);
  // ADR-019 (d) MIDDLE TIER (:147-149). Wording is SPEC 4.2 verbatim.
  if (!isTypicalLeadAcidEodv(i.batteryType, i.endOfDischargeVoltage)) {
    warnings.push(
      `End-of-discharge voltage ${i.endOfDischargeVoltage.toFixed(2)} V/cell is admissible but is not one of the five IEEE 485 duty classes adjudicated in ADR-019 (a) and (a.5) (1.67 / 1.75 / 1.80 / 1.85 / 1.90). This result is NOT FINAL until an engineer confirms the value was intended.`,
    );
  }
  return {
    basis,
    minimumCellVoltage: required != null ? roundV(required / basis.cells) : null,
    lowerBound,
    upperBound,
    suggestedCellCount: suggestion?.cells ?? null,
    warnings,
    notes,
    // The operator's numbers VERBATIM - deliberately NOT through roundV, which would
    // reintroduce the exact lossiness this echo exists to avoid. `drop` is the APPLIED
    // cable term (the same local rule 2 used above), not a second read of the input.
    inputs: {
      endOfDischargeVoltage: i.endOfDischargeVoltage,
      equalizeVoltage: i.equalizeVoltage ?? null,
      minOperatingVoltage: i.minOperatingVoltage ?? null,
      maxChargeVoltage: i.maxChargeVoltage ?? null,
      cableVoltageDrop: drop,
    },
  };
}
