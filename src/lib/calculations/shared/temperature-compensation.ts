/**
 * EBATT-787 (#829): ADR-019 (b.2) charge-voltage temperature compensation.
 *
 * Float and equalize are compensated from the 25 °C reference to the request's
 * temperature (the lowest expected electrolyte temperature) at
 * `FLOAT_TEMPCO_V_PER_CELL_PER_C`, and the ADR-019 (c) upper bound is re-evaluated
 * at the compensated equalize. Ruling G item 3: the result is REPORTED, never fed
 * back into `cellsInSeries`; temperature reaches the cell count only through the
 * end-of-discharge voltage.
 *
 * Client-safe: no `server-only`, and no import from `../server/`.
 */
import type { IEEE485BatteryType } from "./types";
import { CONSTRUCTION_VOLTAGES, FLOAT_TEMPCO_V_PER_CELL_PER_C } from "./voltage-tables";
import { checkUpperBound, type BoundCheck, type VoltageWindowVerdict } from "./voltage-window";

/** IEEE 485 Table 1 and the ADR-019 (b) voltages are stated at 25 °C. Mirrors
 *  server/tables/temperature-correction-table.ts REFERENCE_CELSIUS (pinned equal by test). */
export const TEMPERATURE_REFERENCE_C = 25;

/** Stable opening of the cold-equalize warning. Tests and the §8.A probe find it by this. */
export const COLD_EQUALIZE_WARNING_PREFIX = "At the lowest expected electrolyte temperature";

/** Volts to millivolts, for stating the tempco in mV/cell/°C. */
export const MV_PER_V = 1000;

export type ChargeVoltageCompensation =
  | {
      kind: "compensated";
      /** The request's `temperature`: the lowest expected electrolyte temperature. */
      temperatureC: number;
      referenceTemperatureC: number;
      tempcoVPerCellPerC: number;
      floatVpcAtReference: number;
      floatVpc: number;
      /** The operator's equalize (entered at 25 °C), or null when none was entered. */
      equalizeVpcAtReference: number | null;
      equalizeVpc: number | null;
      /** ADR-019 (c) upper bound at `equalizeVpc`. Null unless the window took rule 1. */
      upperBoundAtTemperature: BoundCheck | null;
    }
  | { kind: "not-modelled"; temperatureC: number; reason: string };

const NOT_MODELLED_REASON: Record<"nicad" | "lithium", string> = {
  nicad:
    "Charge voltages are not temperature-compensated for NiCd here: NiCd float is keyed to " +
    "charge rate (ADR-019 (b.3)), and the -3 mV/cell/°C of ADR-019 (b.2) is applied to lead-acid only.",
  lithium:
    "Charge voltages are not temperature-compensated for LiFePO4 here: it is charged to 3.6 V/cell " +
    "and not boosted (ADR-019 (b)), and the -3 mV/cell/°C of ADR-019 (b.2) is applied to lead-acid only.",
};
const NO_SINGLE_FLOAT_REASON =
  "Charge voltages are not temperature-compensated here: ADR-019 (b) lists more than one float voltage for this chemistry.";

/** 1 mV/cell resolution, the same as voltage-window.ts roundV. */
const roundVpc = (v: number): number => Math.round(v * MV_PER_V) / MV_PER_V;

/** ADR-019 (b.2): V(T) = V(25 °C) + tempco × (T − 25). */
export function compensateVpc(vpcAtReference: number, temperatureC: number): number {
  return roundVpc(
    vpcAtReference + FLOAT_TEMPCO_V_PER_CELL_PER_C * (temperatureC - TEMPERATURE_REFERENCE_C),
  );
}

/** The chemistry's one float voltage, or null when ADR-019 (b) lists several. */
function singleFloatVpc(batteryType: IEEE485BatteryType): number | null {
  const floats = new Set(
    CONSTRUCTION_VOLTAGES.filter((r) => r.appliesTo.includes(batteryType)).map((r) => r.floatVpc),
  );
  const [only] = floats;
  return floats.size === 1 && only !== undefined ? only : null;
}

/**
 * Float and equalize at `temperatureC`, and the ADR-019 (c) upper bound at the
 * compensated equalize. Lead-acid (`vrla`, `vla`) only; NiCd and LiFePO4 return
 * `kind: "not-modelled"` with the reason every surface prints.
 */
export function evaluateChargeVoltageCompensation(args: {
  batteryType: IEEE485BatteryType;
  temperatureC: number;
  window: VoltageWindowVerdict | null;
}): ChargeVoltageCompensation {
  const { batteryType, temperatureC, window } = args;
  if (batteryType === "nicad" || batteryType === "lithium") {
    return { kind: "not-modelled", temperatureC, reason: NOT_MODELLED_REASON[batteryType] };
  }
  const floatVpcAtReference = singleFloatVpc(batteryType);
  // Defensive fallback for a future CONSTRUCTION_VOLTAGES row: every vrla and vla
  // row floats at 2.25 today, so this branch is unreachable with the shipped table.
  if (floatVpcAtReference === null) {
    return { kind: "not-modelled", temperatureC, reason: NO_SINGLE_FLOAT_REASON };
  }
  const equalizeVpcAtReference = window?.inputs.equalizeVoltage ?? null;
  const equalizeVpc =
    equalizeVpcAtReference === null ? null : compensateVpc(equalizeVpcAtReference, temperatureC);
  const maxCharge = window?.inputs.maxChargeVoltage ?? null;
  // Rule 1 is the only basis with both voltages; its cell count is the one the result reports.
  const upperBoundAtTemperature =
    window?.basis.kind === "equalizing" && equalizeVpc !== null && maxCharge !== null
      ? checkUpperBound(window.basis.cells, equalizeVpc, maxCharge)
      : null;
  return {
    kind: "compensated",
    temperatureC,
    referenceTemperatureC: TEMPERATURE_REFERENCE_C,
    tempcoVPerCellPerC: FLOAT_TEMPCO_V_PER_CELL_PER_C,
    floatVpcAtReference,
    floatVpc: compensateVpc(floatVpcAtReference, temperatureC),
    equalizeVpcAtReference,
    equalizeVpc,
    upperBoundAtTemperature,
  };
}

/** At most one warning: the ADR-019 (c) upper bound broken at the compensated equalize. */
export function chargeCompensationWarnings(c: ChargeVoltageCompensation): string[] {
  if (c.kind !== "compensated") return [];
  const bound = c.upperBoundAtTemperature;
  if (bound === null || bound.satisfied) return [];
  return [
    `${COLD_EQUALIZE_WARNING_PREFIX} (${c.temperatureC} °C), equalize compensated at ` +
      `${c.tempcoVPerCellPerC * MV_PER_V} mV/cell/°C (ADR-019 (b.2)) is ${c.equalizeVpc} V/cell: ` +
      `${bound.message} The cell count was not changed: temperature reaches it only through ` +
      "the end-of-discharge voltage. Lower the equalize setting or raise the maximum, and " +
      "re-check the minimum before removing a cell.",
  ];
}
