/**
 * Tests for charger cabinet fill-first system allocator.
 * Golden test vectors from production spreadsheet (EBATT-056 §2.4).
 * Updated for EBATT-058 Sprint 3: N-charger + cabinetManifest.
 */
import { describe, it, expect } from "vitest";
import { computeChargerFillFirst } from "@/lib/mechanical/charger-fill-first";
import type { CabinetTemplate } from "@/lib/3d/cabinet-templates";

const STANDARD_CABINET: CabinetTemplate = {
  name: "Floor Standing Standard",
  type: "floor_standing",
  width: 800,
  height: 2100,
  depth: 800,
  wall_thickness: 3,
};

const MR2_600_MAX = { width: 225, height: 365, depth: 181, name: "MR2-600-MAX" };
const SMALL_BATTERY = { width: 137, height: 213, depth: 228, name: "Small VRLA" };

const SPREADSHEET_CLEARANCES = {
  rear: 50, side: 50, above_terminals: 150,
  between_blocks: 5, shelf_thickness: 35, between_cabinets: 10,
};

describe("computeChargerFillFirst", () => {
  describe("spreadsheet golden vector — 24 MR2-600-MAX batteries", () => {
    it("all 24 fit in charger cabinet (charger has enough shelves)", () => {
      const result = computeChargerFillFirst({
        chargerCabinet: STANDARD_CABINET,
        batteryCabinet: STANDARD_CABINET,
        battery: MR2_600_MAX,
        totalBatteryCount: 24,
        electronicsHeightMm: 134,
        plinthHeightMm: 100,
        topVentHeightMm: 55,
        clearances: SPREADSHEET_CLEARANCES,
      });

      // Charger: innerHeight=2094, avail=2094-100-55-134=1805
      // tierHeight=365+150+35=550, shelves=floor(1805/550)=3
      // blocksPerShelf=3x4=12, capacity=36 → 24 fit
      expect(result.allFitInChargers).toBe(true);
      expect(result.batteriesInChargers).toBe(24);
      expect(result.additionalBatteryCabinets).toBe(0);
      expect(result.totalCabinets).toBe(1);
      expect(result.chargerLayouts[0].isChargerCabinet).toBe(true);
      expect(result.batteryLayout).toBeNull();
      expect(result.chargerCount).toBe(1);
      expect(result.cabinetManifest).toHaveLength(1);
      expect(result.cabinetManifest[0].role).toBe("charger");
      expect(result.cabinetManifest[0].batteryCount).toBe(24);
    });
  });

  describe("overflow scenario — batteries exceed charger capacity", () => {
    it("overflows to battery cabinets when charger is full", () => {
      const result = computeChargerFillFirst({
        chargerCabinet: STANDARD_CABINET,
        batteryCabinet: STANDARD_CABINET,
        battery: MR2_600_MAX,
        totalBatteryCount: 48,
        electronicsHeightMm: 134,
        plinthHeightMm: 100,
        topVentHeightMm: 55,
        clearances: SPREADSHEET_CLEARANCES,
      });

      // Charger capacity: 36 (3 shelves × 12/shelf)
      // Remaining: 48 - 36 = 12
      // Battery cabinet: innerHeight=2094, avail=2094-100-55=1939
      // shelves=floor(1939/550)=3, capacity=36 → 12 fit in 1 cabinet
      expect(result.allFitInChargers).toBe(false);
      expect(result.batteriesInChargers).toBe(36);
      expect(result.batteriesInBatteryCabinets).toBe(12);
      expect(result.additionalBatteryCabinets).toBe(1);
      expect(result.totalCabinets).toBe(2);
      expect(result.batteryLayout).not.toBeNull();
      expect(result.batteryLayout!.isChargerCabinet).toBe(false);
      expect(result.cabinetManifest).toHaveLength(2);
      expect(result.cabinetManifest[0].role).toBe("charger");
      expect(result.cabinetManifest[1].role).toBe("battery");
    });
  });

  describe("no electronics — both cabinets are battery-only", () => {
    it("charger with 0mm electronics is same as battery cabinet", () => {
      const result = computeChargerFillFirst({
        chargerCabinet: STANDARD_CABINET,
        batteryCabinet: STANDARD_CABINET,
        battery: MR2_600_MAX,
        totalBatteryCount: 24,
        electronicsHeightMm: 0,
        plinthHeightMm: 100,
        topVentHeightMm: 55,
        clearances: SPREADSHEET_CLEARANCES,
      });

      // No electronics → charger has same capacity as battery cabinet
      // avail=2094-100-55=1939, shelves=3, capacity=36 → all 24 fit
      expect(result.allFitInChargers).toBe(true);
      expect(result.totalCabinets).toBe(1);
      expect(result.chargerLayouts[0].isChargerCabinet).toBe(false);
    });
  });

  describe("large electronics reduces charger to few shelves", () => {
    it("large electronics module forces more overflow", () => {
      const result = computeChargerFillFirst({
        chargerCabinet: STANDARD_CABINET,
        batteryCabinet: STANDARD_CABINET,
        battery: MR2_600_MAX,
        totalBatteryCount: 24,
        electronicsHeightMm: 600, // Very large electronics
        plinthHeightMm: 100,
        topVentHeightMm: 55,
        clearances: SPREADSHEET_CLEARANCES,
      });

      // avail = 2094 - 100 - 55 - 600 = 1339
      // shelves = floor(1339/550) = 2, capacity = 24
      // All 24 still fit in 2 shelves × 12 = 24
      expect(result.batteriesInChargers).toBe(24);
      expect(result.allFitInChargers).toBe(true);
      expect(result.totalCabinets).toBe(1);
    });
  });

  describe("edge cases", () => {
    it("zero batteries required", () => {
      const result = computeChargerFillFirst({
        chargerCabinet: STANDARD_CABINET,
        batteryCabinet: STANDARD_CABINET,
        battery: MR2_600_MAX,
        totalBatteryCount: 0,
        electronicsHeightMm: 134,
        clearances: SPREADSHEET_CLEARANCES,
      });

      expect(result.batteriesInChargers).toBe(0);
      expect(result.additionalBatteryCabinets).toBe(0);
      expect(result.totalCabinets).toBe(1);
      expect(result.allFitInChargers).toBe(true);
    });

    it("single battery", () => {
      const result = computeChargerFillFirst({
        chargerCabinet: STANDARD_CABINET,
        batteryCabinet: STANDARD_CABINET,
        battery: MR2_600_MAX,
        totalBatteryCount: 1,
        electronicsHeightMm: 134,
        clearances: SPREADSHEET_CLEARANCES,
      });

      expect(result.batteriesInChargers).toBe(1);
      expect(result.allFitInChargers).toBe(true);
      expect(result.totalCabinets).toBe(1);
    });
  });

  describe("chargerCount defaults to 1", () => {
    it("omitted chargerCount behaves like chargerCount=1", () => {
      const result = computeChargerFillFirst({
        chargerCabinet: STANDARD_CABINET,
        batteryCabinet: STANDARD_CABINET,
        battery: MR2_600_MAX,
        totalBatteryCount: 24,
        electronicsHeightMm: 134,
        plinthHeightMm: 100,
        topVentHeightMm: 55,
        clearances: SPREADSHEET_CLEARANCES,
      });

      expect(result.chargerCount).toBe(1);
      expect(result.chargerLayouts).toHaveLength(1);
      expect(result.cabinetManifest.filter(e => e.role === "charger")).toHaveLength(1);
    });
  });
});
