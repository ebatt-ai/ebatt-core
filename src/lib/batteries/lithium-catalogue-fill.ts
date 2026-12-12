/**
 * EBATT-953 Sprint 1 — the catalogue pick's lithium fill mapping.
 *
 * Client-safe: no I/O, no React and no sizing arithmetic beyond the two
 * documented derivations. The fill is a `Partial<LithiumSizingFieldValues>` and
 * carries only the keys the selected module actually states; the engine still
 * decides every sizing figure.
 */
import type { PickerBattery } from "./schemas";
import { LITHIUM_DEFAULTS } from "@/lib/calculations/shared/lithium-defaults";
import type { LithiumSizingFieldValues } from "@/hooks/lithium-sizing-query";

/** The two blank tier slots a one-tier fill leaves in place. */
const EMPTY_TIER = { cRating: "", durationSeconds: "" } as const;

export type LithiumCatalogueField =
  | "cellsInSeries"
  | "rackAh"
  | "continuousC"
  | "tier1"
  | "minDischargeTemperature"
  | "maxDischargeTemperature"
  | "chargeCurrentLimitA"
  | "chargeTemperatureMinC"
  | "chargeTemperatureMaxC"
  | "cellChargeMaxV";

export const LITHIUM_CATALOGUE_FIELD_ORDER: readonly LithiumCatalogueField[] = [
  "cellsInSeries",
  "rackAh",
  "continuousC",
  "tier1",
  "minDischargeTemperature",
  "maxDischargeTemperature",
  "chargeCurrentLimitA",
  "chargeTemperatureMinC",
  "chargeTemperatureMaxC",
  "cellChargeMaxV",
];

export type CatalogueFillBattery = Pick<
  PickerBattery,
  "chemistry" | "nominal_capacity_ah" | "lithium_module"
>;

/** The form values this pick fills; only stored, stated columns appear. */
export type CatalogueLithiumFill = Partial<LithiumSizingFieldValues>;

/** Down to two decimals: a C rating must never round UP past the printed BMS cutoff. */
function floorTwo(value: number): number {
  return Math.floor((value + 1e-9) * 100) / 100;
}

/** V/cell to three decimals, the precision the string-design check compares at. */
function roundThree(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

/** Null for anything but an LFP row that carries a lithium_module block. */
export function catalogueLithiumFill(battery: CatalogueFillBattery): CatalogueLithiumFill | null {
  const module = battery.lithium_module;
  if (battery.chemistry !== "LiFePO4" || module === undefined) return null;
  const ah = battery.nominal_capacity_ah;
  const fill: CatalogueLithiumFill = {};
  if (module.cells_in_series !== null) fill.cellsInSeries = module.cells_in_series;
  if (ah > 0) fill.rackAh = ah;
  let continuousC: number = LITHIUM_DEFAULTS.continuousC;
  if (module.bms_discharge_cutoff_a !== null && ah > 0) {
    continuousC = floorTwo(module.bms_discharge_cutoff_a / ah);
    fill.continuousC = continuousC;
  }
  if (module.short_time_peak_a !== null && module.short_time_peak_a_seconds !== null && ah > 0) {
    const cRating = floorTwo(module.short_time_peak_a / ah);
    if (cRating > continuousC) {
      fill.tiers = [
        { cRating, durationSeconds: module.short_time_peak_a_seconds },
        EMPTY_TIER,
        EMPTY_TIER,
      ];
    }
  }
  if (module.discharge_temp_min_c !== null) fill.minDischargeTemperature = module.discharge_temp_min_c;
  if (module.discharge_temp_max_c !== null) fill.maxDischargeTemperature = module.discharge_temp_max_c;
  if (module.charge_current_limit_a !== null) fill.chargeCurrentLimitA = module.charge_current_limit_a;
  if (module.charge_temp_min_c !== null && module.charge_temp_max_c !== null) {
    fill.chargeTemperatureMinC = module.charge_temp_min_c;
    fill.chargeTemperatureMaxC = module.charge_temp_max_c;
  }
  if (module.charge_voltage_v !== null && module.cells_in_series !== null) {
    fill.cellChargeMaxV = roundThree(module.charge_voltage_v / module.cells_in_series);
  }
  // The fill object carries only the ten catalogue keys, so an empty object means no column applied.
  return Object.keys(fill).length === 0 ? null : fill;
}

/** The marks still true for a form: a value is marked iff it equals the fill's. */
export function catalogueFillMarks(
  fill: CatalogueLithiumFill,
  fields: LithiumSizingFieldValues,
): ReadonlySet<LithiumCatalogueField> {
  const same = (form: number | "", value: number | "" | undefined): boolean =>
    typeof value === "number" && form === value;
  const tier = fill.tiers?.[0];
  const present: Record<LithiumCatalogueField, boolean> = {
    cellsInSeries: same(fields.cellsInSeries, fill.cellsInSeries),
    rackAh: same(fields.rackAh, fill.rackAh),
    continuousC: same(fields.continuousC, fill.continuousC),
    tier1:
      tier !== undefined &&
      fields.tiers[0].cRating === tier.cRating &&
      fields.tiers[0].durationSeconds === tier.durationSeconds,
    minDischargeTemperature: same(fields.minDischargeTemperature, fill.minDischargeTemperature),
    maxDischargeTemperature: same(fields.maxDischargeTemperature, fill.maxDischargeTemperature),
    chargeCurrentLimitA: same(fields.chargeCurrentLimitA, fill.chargeCurrentLimitA),
    chargeTemperatureMinC: same(fields.chargeTemperatureMinC, fill.chargeTemperatureMinC),
    chargeTemperatureMaxC: same(fields.chargeTemperatureMaxC, fill.chargeTemperatureMaxC),
    cellChargeMaxV: same(fields.cellChargeMaxV, fill.cellChargeMaxV),
  };
  return new Set(LITHIUM_CATALOGUE_FIELD_ORDER.filter((key) => present[key]));
}

/** The nine numeric fields the fill can set (tier 1 is written through `setTier`). */
export const CATALOGUE_FILL_NUMERIC_FIELDS = [
  "cellsInSeries",
  "rackAh",
  "continuousC",
  "minDischargeTemperature",
  "maxDischargeTemperature",
  "chargeCurrentLimitA",
  "chargeTemperatureMinC",
  "chargeTemperatureMaxC",
  "cellChargeMaxV",
] as const;

/** Writes a fill through the form's own setters; never touches a field the fill omits. */
export function applyCatalogueFill(
  fill: CatalogueLithiumFill,
  setField: (field: (typeof CATALOGUE_FILL_NUMERIC_FIELDS)[number], value: number) => void,
  setTier: (part: "cRating" | "durationSeconds", value: number) => void,
): void {
  for (const field of CATALOGUE_FILL_NUMERIC_FIELDS) {
    const value = fill[field];
    if (typeof value === "number") setField(field, value);
  }
  const tier = fill.tiers?.[0];
  if (tier !== undefined && typeof tier.cRating === "number" && typeof tier.durationSeconds === "number") {
    setTier("cRating", tier.cRating);
    setTier("durationSeconds", tier.durationSeconds);
  }
}
