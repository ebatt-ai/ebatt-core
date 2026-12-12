/**
 * EBATT-548: pure helpers for /battery-search's form and result cards (#1129, #1130).
 * No React and no I/O; unit-tested in __tests__/search-form.test.ts.
 */

/** The voltages the System Voltage select always offers (was VOLTAGE_OPTIONS, BatterySearchClient.tsx:54). */
export const STANDARD_VOLTAGES = [24, 48, 110, 125, 250, 480] as const;

/**
 * EBATT-548 (#1129, D-1): the standard voltages plus every other positive, finite voltage given
 * (the form's value and the project's), ascending and once each. A 108 V project can then be
 * shown, selected, and selected again after the user tries another voltage.
 */
export function voltageOptions(...extra: ReadonlyArray<number | "" | null | undefined>): number[] {
  const all = new Set<number>(STANDARD_VOLTAGES);
  for (const v of extra) {
    if (typeof v === "number" && Number.isFinite(v) && v > 0) all.add(v);
  }
  return [...all].sort((a, b) => a - b);
}

/** Float noise in unit × strings, not an engineering margin. */
const AH_TOLERANCE = 1e-9;
const round1 = (v: number): number => Math.round(v * 10) / 10;

/**
 * EBATT-804: the served row's printed rating, so a bank line comparing on the IEEE 485
 * 25 °C basis can say so. `ratedCapacityAh` is `battery.nominal_capacity_ah` (the value
 * printed on the row, on `refTempC`); `refTempC` is `rating_basis.capacity_ref_temp_c`.
 */
export interface BankCapacityBasis {
  ratedCapacityAh: number;
  refTempC: number | null | undefined;
}

/**
 * EBATT-548 (#1130, D-2): what a result card says about capacity. The bank is the parallel
 * strings times the unit's Ah. When the search carried a minimum, the text says whether the
 * bank meets it. The engine sizes every bank to that minimum (selection-engine.ts:223), so
 * "below" appears only if that invariant breaks, and then the card does not claim "meets".
 *
 * EBATT-804: pass the COMPARED unit (`providedCapacityAh / stringsInParallel`) as
 * `unitCapacityAh`. For a 20 °C-rated VLA row the engine converts capacity to the IEEE 485
 * 25 °C basis, so that unit is not the printed `nominal_capacity_ah`; printing the printed
 * value beside the converted total would produce false arithmetic ("1P × 168 Ah = 177.4 Ah").
 * When a basis is supplied and the compared unit differs from the printed rating, the line
 * names the 20 °C rating and the 25 °C comparison basis, on every card.
 */
export function bankCapacityText(
  stringsInParallel: number,
  unitCapacityAh: number,
  providedCapacityAh: number,
  minimumAh: number | null,
  basis?: BankCapacityBasis | null,
): string {
  let bank = `${stringsInParallel}P × ${round1(unitCapacityAh)} Ah = ${round1(providedCapacityAh)} Ah`;
  if (basis && Math.abs(unitCapacityAh - basis.ratedCapacityAh) > AH_TOLERANCE) {
    const rated = `rated ${round1(basis.ratedCapacityAh)} Ah${
      basis.refTempC == null ? "" : ` at ${basis.refTempC} °C`
    }`;
    bank += ` (${rated}; compared on the IEEE 485 25 °C basis)`;
  }
  if (minimumAh === null) return bank;
  const meets = providedCapacityAh + AH_TOLERANCE >= minimumAh;
  return `${bank} · ${meets ? "meets" : "below"} the ${round1(minimumAh)} Ah minimum`;
}
