/**
 * EBATT-787 (#829, ruling G) — client-safe copy for the sizing temperature's basis
 * and for `IEEE485Result.chargeVoltageCompensation`. One label constant for every
 * surface that names the input (calculators, schema docs; the PDF and AI template
 * follow in Sprint 3).
 *
 * The hydrator may pre-fill the input from the project's `sizingTemperatureC`, not
 * only the site minimum (operator amendment 5), so no string here claims where the
 * value came from: it states only what the calculation does with it.
 */
import type { IEEE485Result } from "./types";
import { MV_PER_V, type ChargeVoltageCompensation } from "./temperature-compensation";

/** The input's name on every surface. Pinned by the schema `.describe()` test. */
export const TEMPERATURE_INPUT_LABEL = "Lowest expected electrolyte temperature";

/** Under the calculator input. "for lead-acid": NiCd and LiFePO4 are not modelled. */
export const TEMPERATURE_INPUT_HINT =
  "IEEE 485 Table 1 is referenced to 25 °C. Capacity is corrected at this temperature; " +
  "for lead-acid, float and equalize are also reported compensated to it (ADR-019 (b.2)).";

/** Heading of the compensation block on every surface. */
export const CHARGE_COMPENSATION_HEADING =
  "Charge voltages at the lowest expected electrolyte temperature";

const isFiniteNumber = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

const isFiniteOrNull = (v: unknown): boolean => v === null || isFiniteNumber(v);

/** The copy reads only `satisfied` and `message` from the bound. */
function isBoundShape(v: unknown): boolean {
  if (v === null) return true;
  if (typeof v !== "object") return false;
  const { satisfied, message } = v as Record<string, unknown>;
  return typeof satisfied === "boolean" && typeof message === "string";
}

function isCompensatedShape(c: Record<string, unknown>): boolean {
  const numbers = [
    c.temperatureC,
    c.referenceTemperatureC,
    c.tempcoVPerCellPerC,
    c.floatVpcAtReference,
    c.floatVpc,
  ];
  return (
    numbers.every(isFiniteNumber) &&
    isFiniteOrNull(c.equalizeVpcAtReference) &&
    isFiniteOrNull(c.equalizeVpc) &&
    isBoundShape(c.upperBoundAtTemperature)
  );
}

/**
 * The compensation on a result, or null. A result stored before EBATT-787 has no
 * field, and a stored field (D1 JSON) without the declared shape is treated the
 * same: nothing is rendered rather than a sentence built from bad data.
 */
export function readChargeVoltageCompensation(
  result: Pick<IEEE485Result, "chargeVoltageCompensation"> | null | undefined,
): ChargeVoltageCompensation | null {
  const c: unknown = result?.chargeVoltageCompensation;
  if (typeof c !== "object" || c === null) return null;
  const fields = c as Record<string, unknown>;
  if (fields.kind === "not-modelled") {
    const ok = typeof fields.reason === "string" && isFiniteNumber(fields.temperatureC);
    return ok ? (c as ChargeVoltageCompensation) : null;
  }
  if (fields.kind === "compensated" && isCompensatedShape(fields)) {
    return c as ChargeVoltageCompensation;
  }
  return null;
}

/** One to three sentences. Never more than three (the PDF renders them as explicit Text nodes). */
export function describeChargeVoltageCompensation(
  c: ChargeVoltageCompensation,
): readonly string[] {
  if (c.kind === "not-modelled") return [c.reason];
  const at = `${c.temperatureC} °C`;
  const ref = `${c.referenceTemperatureC} °C`;
  const float =
    `Float ${c.floatVpc} V/cell at ${at} (${c.floatVpcAtReference} V/cell at ${ref}, ` +
    `${c.tempcoVPerCellPerC * MV_PER_V} mV/cell/°C, ADR-019 (b.2)).`;
  const equalize =
    c.equalizeVpc === null || c.equalizeVpcAtReference === null
      ? "Equalize not reported: no equalizing voltage was entered."
      : `Equalize ${c.equalizeVpc} V/cell at ${at} (${c.equalizeVpcAtReference} V/cell at ${ref}).`;
  const bound = c.upperBoundAtTemperature;
  if (bound === null) return [float, equalize];
  const verdict = bound.satisfied
    ? "Within the maximum."
    : "Above the maximum; the cell count was not changed.";
  return [float, equalize, `At ${at}: ${bound.message} ${verdict}`];
}
