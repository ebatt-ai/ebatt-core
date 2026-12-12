/**
 * EBATT-912 Sprint 2A: LITHIUM_DEFAULTS mirrors schema/config.json
 * $defs.lithiumSizing (the `src/lib/dc-systems/match-types.test.ts` pattern).
 * The Worker never imports the config document; this test is the drift alarm.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  LEAD_ACID_DESIGN_MARGIN,
  LITHIUM_DEFAULT_SHORT_TIME_TIERS,
  LITHIUM_DEFAULTS,
  LITHIUM_DESIGN_MARGIN,
  resolveCellsInSeries,
  resolveDesignMargin,
} from "@/lib/calculations/shared/lithium-defaults";

interface ConfigShape {
  $defs: {
    lithiumSizing: {
      additionalProperties: boolean;
      properties: Record<string, { default?: unknown }>;
    };
  };
}

const PROPERTY_NAMES = [
  "cellChemistry",
  "coldCapacityFraction",
  "continuousC",
  "currentRatingByTemperature",
  "designMargin",
  "endOfLifeFraction",
  "leadAcidDesignMargin",
  "lowChargeContinuousC",
  "lowChargeThreshold",
  "lowChargeWarningC",
  "maxDischargeTemperature",
  "minCellVoltageForUsable",
  "minDischargeTemperature",
  "nominalCellVoltage",
  "rackAh",
  "recoverySeconds",
  "shortTimeTiers",
  "startingCharge",
  "usableFraction",
];

const def = (
  JSON.parse(readFileSync(join(process.cwd(), "schema/config.json"), "utf-8")) as ConfigShape
).$defs.lithiumSizing;

describe("lithium defaults config", () => {
  it("should freeze the 14 LITHIUM_DEFAULTS values of spec §4.7", () => {
    expect(LITHIUM_DEFAULTS).toEqual({
      designMargin: 0.1,
      leadAcidDesignMargin: 0.15,
      usableFraction: 0.95,
      endOfLifeFraction: 0.8,
      continuousC: 1,
      startingCharge: 1,
      maxDischargeTemperature: 55,
      cellChemistry: "LFP",
      rackAh: 100,
      minDischargeTemperature: -20,
      nominalCellVoltage: 3.2,
      minCellVoltageForUsable: 3.0,
      lowChargeThreshold: 0.3,
      lowChargeWarningC: 0.2,
    });
    expect(Object.isFrozen(LITHIUM_DEFAULTS)).toBe(true);
  });

  it("should declare the 19 properties and forbid extras", () => {
    expect(def.additionalProperties).toBe(false);
    expect(Object.keys(def.properties).sort()).toEqual(PROPERTY_NAMES);
  });

  it("should mirror every numeric default in schema/config.json", () => {
    for (const [key, value] of Object.entries(LITHIUM_DEFAULTS)) {
      expect(def.properties[key]?.default, `$defs.lithiumSizing.${key}.default`).toBe(value);
    }
  });

  it("should keep the four no-figure entries at null or an empty tier list", () => {
    expect(def.properties.coldCapacityFraction.default).toBeNull();
    expect(def.properties.recoverySeconds.default).toBeNull();
    expect(def.properties.lowChargeContinuousC.default).toBeNull();
    expect(def.properties.shortTimeTiers.default).toEqual([]);
    expect(def.properties.shortTimeTiers.default).toEqual(LITHIUM_DEFAULT_SHORT_TIME_TIERS);
    expect(def.properties.currentRatingByTemperature.default).toBeNull();
  });

  it("should resolve the margin per chemistry and the cell count at 3.2 V per cell", () => {
    expect(LITHIUM_DESIGN_MARGIN).toBe(1.1);
    expect(LEAD_ACID_DESIGN_MARGIN).toBe(1.15);
    expect(resolveDesignMargin("lithium", undefined)).toBe(1.1);
    expect(resolveDesignMargin("vrla", undefined)).toBe(1.15);
    expect(resolveDesignMargin("lithium", 1.15)).toBe(1.15);
    expect(resolveDesignMargin("nicad", 1.15)).toBe(1.15);
    expect(resolveCellsInSeries(48, undefined)).toBe(15);
    expect(resolveCellsInSeries(51.2, undefined)).toBe(16);
    expect(resolveCellsInSeries(115.2, undefined)).toBe(36);
    expect(resolveCellsInSeries(48, 20)).toBe(20);
  });
});
