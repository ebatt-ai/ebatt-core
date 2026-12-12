/** Value spellings and label variants for the document locator (EBATT-954 W3). Pure: no I/O. */

export interface ValueCandidate {
  value: number | string;
  unit?: string;
}

/**
 * Label spellings for the fields #3181 reports. A label names the value's role;
 * the value+unit alone is ambiguous when the document repeats the number.
 * Fields not listed here keep the first-hit rule (the systemVoltage control).
 */
export const FIELD_LABEL_VARIANTS: Readonly<Record<string, readonly string[]>> = {
  ambientTemperature: [
    "temperature correction basis",
    "sizing temperature",
    "design temperature",
    "temperature basis",
    "sizing basis",
  ],
  designMarginPercent: ["design margin"],
  totalContinuousLoad: ["standing load", "continuous load", "total continuous load"],
};

/** The plain numeral and, for an integer >= 1000, its comma-grouped spelling. */
export function numberSpellings(value: number): string[] {
  const plain = String(value);
  if (!Number.isInteger(value) || Math.abs(value) < 1000) return [plain];
  return [plain, plain.replace(/\B(?=(\d{3})+(?!\d))/g, ",")];
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * The spellings a field's card value may take. The first is the card's own value
 * (the only candidate the bare fallback uses); designMarginPercent adds the
 * factor 1 + p/100, and totalContinuousLoad the watt/kW spellings at the voltage.
 */
export function valueCandidates(
  field: { key: string; unit?: string },
  value: number | string,
  params: Record<string, unknown>,
): ValueCandidate[] {
  const out: ValueCandidate[] = [{ value, unit: field.unit }];
  if (typeof value !== "number" || !Number.isFinite(value)) return out;

  if (field.key === "designMarginPercent") {
    if (value > 1 && value < 2) out.push({ value });
    if (value > 1 && value < 100) out.push({ value: roundTo(1 + value / 100, 4) });
    if (value > 1 && value < 2) out.push({ value: roundTo((value - 1) * 100, 2), unit: "%" });
  }

  if (field.key === "totalContinuousLoad") {
    const volts = params.systemVoltage;
    if (typeof volts === "number" && Number.isFinite(volts) && volts > 0) {
      const watts = value * volts;
      out.push({ value: roundTo(watts, 0), unit: "W" });
      out.push({ value: roundTo(watts, 1), unit: "W" });
      out.push({ value: roundTo(watts / 1000, 2), unit: "kW" });
    }
  }

  return out;
}
