/**
 * EBATT-953 Sprint 1 — the catalogue pick's lithium fill mapping (SPEC §4.1, §5 S1 cases 1–6, 8).
 *
 * The fictional module: 16 cells, 230 Ah, 100 A BMS cutoff, 58.4 V charge,
 * 230 A / 10 s peak, 80 A charge limit, 0–45 °C charge, −10–55 °C discharge.
 * No real 48 V product name is used (OD-53 g).
 */
import { describe, it, expect, vi } from "vitest";

import {
  applyCatalogueFill,
  catalogueFillMarks,
  catalogueLithiumFill,
  CATALOGUE_FILL_NUMERIC_FIELDS,
  LITHIUM_CATALOGUE_FIELD_ORDER,
  type CatalogueFillBattery,
} from "@/lib/batteries/lithium-catalogue-fill";
import type { LithiumModuleFill } from "@/lib/batteries/lithium-module-schemas";
import {
  EMPTY_LITHIUM_FIELDS,
  type LithiumSizingFieldValues,
} from "@/hooks/lithium-sizing-query";

/** All 19 stored columns with the fictional module's values; unused columns are NULL. */
function fullModule(overrides: Partial<LithiumModuleFill> = {}): LithiumModuleFill {
  return {
    cells_in_series: 16,
    module_low_voltage_disconnect_v: null,
    charge_voltage_v: 58.4,
    bms_discharge_cutoff_a: 100,
    short_time_peak_w: null,
    short_time_peak_w_seconds: null,
    short_time_peak_a: 230,
    short_time_peak_a_seconds: 10,
    charge_current_limit_a: 80,
    charge_temp_min_c: 0,
    charge_temp_max_c: 45,
    discharge_temp_min_c: -10,
    discharge_temp_max_c: 55,
    cycle_life_cycles: null,
    cycle_life_rate_c: null,
    cycle_life_temp_c: null,
    cycle_life_depth_pct: null,
    cycle_life_end_soh_pct: null,
    calendar_life_years: null,
    ...overrides,
  };
}

/** A legacy row with no `lithium_module` block at all. */
function batteryWithoutBlock(): CatalogueFillBattery {
  return { chemistry: "LiFePO4", nominal_capacity_ah: 230, lithium_module: undefined };
}

function fictionalBattery(overrides: Partial<CatalogueFillBattery> = {}): CatalogueFillBattery {
  return {
    chemistry: "LiFePO4",
    nominal_capacity_ah: 230,
    lithium_module: fullModule(),
    ...overrides,
  };
}

function allNullModule(): LithiumModuleFill {
  return {
    cells_in_series: null,
    module_low_voltage_disconnect_v: null,
    charge_voltage_v: null,
    bms_discharge_cutoff_a: null,
    short_time_peak_w: null,
    short_time_peak_w_seconds: null,
    short_time_peak_a: null,
    short_time_peak_a_seconds: null,
    charge_current_limit_a: null,
    charge_temp_min_c: null,
    charge_temp_max_c: null,
    discharge_temp_min_c: null,
    discharge_temp_max_c: null,
    cycle_life_cycles: null,
    cycle_life_rate_c: null,
    cycle_life_temp_c: null,
    cycle_life_depth_pct: null,
    cycle_life_end_soh_pct: null,
    calendar_life_years: null,
  };
}

/** The full form after the fictional module's fill has been applied. */
function filledForm(): LithiumSizingFieldValues {
  return { ...EMPTY_LITHIUM_FIELDS, ...catalogueLithiumFill(fictionalBattery())! };
}

describe("catalogueLithiumFill — the full fill (case 1)", () => {
  it("fills exactly the ten catalogue values of the fictional module", () => {
    expect(catalogueLithiumFill(fictionalBattery())).toEqual({
      cellsInSeries: 16,
      rackAh: 230,
      continuousC: 0.43,
      tiers: [
        { cRating: 1, durationSeconds: 10 },
        { cRating: "", durationSeconds: "" },
        { cRating: "", durationSeconds: "" },
      ],
      minDischargeTemperature: -10,
      maxDischargeTemperature: 55,
      chargeCurrentLimitA: 80,
      chargeTemperatureMinC: 0,
      chargeTemperatureMaxC: 45,
      cellChargeMaxV: 3.65,
    });
  });

  it("marks all ten fields, in LITHIUM_CATALOGUE_FIELD_ORDER order", () => {
    const fill = catalogueLithiumFill(fictionalBattery())!;
    const marks = catalogueFillMarks(fill, filledForm());
    expect(marks.size).toBe(10);
    expect([...marks]).toEqual(LITHIUM_CATALOGUE_FIELD_ORDER);
  });
});

describe("derivations round the documented way (case 2)", () => {
  it("floors the continuous C rating to two decimals, never rounding up", () => {
    const cFor = (ah: number, cutoff: number): number | "" | undefined =>
      catalogueLithiumFill({
        chemistry: "LiFePO4",
        nominal_capacity_ah: ah,
        lithium_module: fullModule({ bms_discharge_cutoff_a: cutoff, short_time_peak_a: null, short_time_peak_a_seconds: null }),
      })?.continuousC;

    expect(cFor(230, 100)).toBe(0.43);
    expect(cFor(230, 100)).not.toBe(0.44);
    expect(cFor(150, 100)).toBe(0.66);
    expect(cFor(200, 300)).toBe(1.5);
  });

  it("rounds the cell charge maximum to three decimals", () => {
    const vFor = (cells: number, voltage: number): number | "" | undefined =>
      catalogueLithiumFill({
        chemistry: "LiFePO4",
        nominal_capacity_ah: 230,
        lithium_module: fullModule({ cells_in_series: cells, charge_voltage_v: voltage }),
      })?.cellChargeMaxV;

    expect(vFor(16, 58.4)).toBe(3.65);
    expect(vFor(15, 54.75)).toBe(3.65);
  });
});

describe("null for anything that is not a stated LFP module (case 3)", () => {
  it("returns null for a VRLA row even when it carries a module block", () => {
    expect(catalogueLithiumFill(fictionalBattery({ chemistry: "VRLA" }))).toBeNull();
  });

  it("returns null for a row with no lithium_module block", () => {
    expect(catalogueLithiumFill(batteryWithoutBlock())).toBeNull();
  });

  it("returns null for an LFP row whose 19 columns are all NULL", () => {
    // read-rows.ts:83-90 omits `lithium_module` when all 19 columns are NULL, so the
    // pick carries no block; an all-NULL block with no rated Ah has nothing to fill.
    expect(catalogueLithiumFill(batteryWithoutBlock())).toBeNull();
    expect(
      catalogueLithiumFill({
        chemistry: "LiFePO4",
        nominal_capacity_ah: 0,
        lithium_module: allNullModule(),
      }),
    ).toBeNull();
  });

  it("fills only the rated Ah when an all-NULL block is presented directly", () => {
    // The module never invents a rating; §4.1 writes rackAh whenever the row has one.
    expect(catalogueLithiumFill(fictionalBattery({ lithium_module: allNullModule() }))).toEqual({
      rackAh: 230,
    });
  });
});

describe("an absent column fills nothing (case 4)", () => {
  it("a null cutoff fills no continuousC and no tier at the 1 C default", () => {
    const fill = catalogueLithiumFill(
      fictionalBattery({ lithium_module: fullModule({ bms_discharge_cutoff_a: null }) }),
    );
    expect(fill).not.toBeNull();
    expect(fill).not.toHaveProperty("continuousC");
    // 230 A / 230 Ah = 1.00 C, not strictly above the 1 C default.
    expect(fill).not.toHaveProperty("tiers");
  });

  it("null cells_in_series fills neither cellsInSeries nor cellChargeMaxV", () => {
    const fill = catalogueLithiumFill(
      fictionalBattery({ lithium_module: fullModule({ cells_in_series: null }) }),
    );
    expect(fill).not.toHaveProperty("cellsInSeries");
    expect(fill).not.toHaveProperty("cellChargeMaxV");
  });

  it("a lone charge-temperature bound fills neither charge-temperature key", () => {
    const fill = catalogueLithiumFill(
      fictionalBattery({ lithium_module: fullModule({ charge_temp_max_c: null }) }),
    );
    expect(fill).not.toHaveProperty("chargeTemperatureMinC");
    expect(fill).not.toHaveProperty("chargeTemperatureMaxC");
  });

  it("a stored short_time_peak_w alone yields no tier", () => {
    const fill = catalogueLithiumFill(
      fictionalBattery({
        lithium_module: fullModule({
          bms_discharge_cutoff_a: null,
          short_time_peak_a: null,
          short_time_peak_a_seconds: null,
          short_time_peak_w: 5000,
          short_time_peak_w_seconds: 10,
        }),
      }),
    );
    expect(fill).not.toHaveProperty("tiers");
  });
});

describe("the tier is conditional on the continuous rating in force (case 5)", () => {
  it("fills 1.30 C above a 0.43 C catalogue cutoff", () => {
    const fill = catalogueLithiumFill(
      fictionalBattery({ lithium_module: fullModule({ short_time_peak_a: 300 }) }),
    );
    expect(fill?.tiers?.[0]).toEqual({ cRating: 1.3, durationSeconds: 10 });
  });

  it("fills 1.30 C above the 1 C default when no cutoff is stored", () => {
    const fill = catalogueLithiumFill(
      fictionalBattery({
        lithium_module: fullModule({ bms_discharge_cutoff_a: null, short_time_peak_a: 300 }),
      }),
    );
    expect(fill?.tiers?.[0]).toEqual({ cRating: 1.3, durationSeconds: 10 });
  });
});

describe("catalogueFillMarks follows value equality (case 6)", () => {
  it("removes only the edited key and restores it", () => {
    const fill = catalogueLithiumFill(fictionalBattery())!;
    const form = filledForm();
    expect(catalogueFillMarks(fill, { ...form, continuousC: 0.5 })).toEqual(
      new Set([...LITHIUM_CATALOGUE_FIELD_ORDER].filter((key) => key !== "continuousC")),
    );
    expect(catalogueFillMarks(fill, { ...form, continuousC: 0.43 }).has("continuousC")).toBe(true);
  });

  it("removes tier1 when either tier part is edited", () => {
    const fill = catalogueLithiumFill(fictionalBattery())!;
    const form = filledForm();
    const edited: LithiumSizingFieldValues = {
      ...form,
      tiers: [
        { cRating: 0.9, durationSeconds: 10 },
        form.tiers[1],
        form.tiers[2],
      ],
    };
    const marks = catalogueFillMarks(fill, edited);
    expect(marks.has("tier1")).toBe(false);
    expect(marks.size).toBe(9);
  });

  it("never marks a field the fill omitted, and never marks an undefined fill value", () => {
    const fill = catalogueLithiumFill(fictionalBattery())!;
    const form = filledForm();
    const marks: ReadonlySet<string> = catalogueFillMarks(fill, { ...form, floatVoltage: 53.5 });
    expect(marks.has("floatVoltage")).toBe(false);
    expect(catalogueFillMarks({}, form).size).toBe(0);
  });
});

describe("applyCatalogueFill writes only carried values (case 8)", () => {
  it("calls setField for each numeric value and setTier twice for the carried tier", () => {
    const fill = catalogueLithiumFill(fictionalBattery())!;
    const setField = vi.fn();
    const setTier = vi.fn();

    applyCatalogueFill(fill, setField, setTier);

    expect(setField).toHaveBeenCalledTimes(CATALOGUE_FILL_NUMERIC_FIELDS.length);
    for (const field of CATALOGUE_FILL_NUMERIC_FIELDS) {
      expect(setField).toHaveBeenCalledWith(field, fill[field]);
    }
    expect(setTier).toHaveBeenCalledTimes(2);
    expect(setTier).toHaveBeenNthCalledWith(1, "cRating", 1);
    expect(setTier).toHaveBeenNthCalledWith(2, "durationSeconds", 10);
  });

  it("writes no tier when the fill carries none", () => {
    const setField = vi.fn();
    const setTier = vi.fn();

    applyCatalogueFill({ rackAh: 230, continuousC: 0.43 }, setField, setTier);

    expect(setField).toHaveBeenCalledTimes(2);
    expect(setTier).not.toHaveBeenCalled();
  });
});
