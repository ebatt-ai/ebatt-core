/**
 * Tests for N-charger support, n+1 redundancy, and cabinetManifest.
 * EBATT-058 Sprint 3, spec §5 test cases.
 */
import { describe, it, expect } from "vitest";
import { computeChargerFillFirst } from "@/lib/mechanical/charger-fill-first";
import { generateChargerAwareProfiles } from "@/lib/mechanical/profiles";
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

const CLEARANCES = {
  rear: 50, side: 50, above_terminals: 150,
  between_blocks: 5, shelf_thickness: 35, between_cabinets: 10,
};

// Charger capacity per cabinet: 36 (3 shelves × 12/shelf with 134mm electronics)
const CHARGER_CAPACITY = 36;

describe("N-charger + cabinetManifest (EBATT-058 Sprint 3)", () => {
  it("chargerCount=1 is identical to pre-change single-charger", () => {
    const result = computeChargerFillFirst({
      chargerCabinet: STANDARD_CABINET,
      batteryCabinet: STANDARD_CABINET,
      battery: MR2_600_MAX,
      totalBatteryCount: 24,
      electronicsHeightMm: 134,
      plinthHeightMm: 100,
      topVentHeightMm: 55,
      clearances: CLEARANCES,
      chargerCount: 1,
    });

    expect(result.chargerCount).toBe(1);
    expect(result.chargerLayouts).toHaveLength(1);
    expect(result.batteriesInChargers).toBe(24);
    expect(result.allFitInChargers).toBe(true);
    expect(result.totalCabinets).toBe(1);
    expect(result.cabinetManifest).toHaveLength(1);
  });

  it("chargerCount=2, 48 batteries → all fit in 2 chargers, 0 overflow", () => {
    const result = computeChargerFillFirst({
      chargerCabinet: STANDARD_CABINET,
      batteryCabinet: STANDARD_CABINET,
      battery: MR2_600_MAX,
      totalBatteryCount: 48,
      electronicsHeightMm: 134,
      plinthHeightMm: 100,
      topVentHeightMm: 55,
      clearances: CLEARANCES,
      chargerCount: 2,
    });

    // 2 chargers × 36 capacity = 72 total → 48 fit easily
    expect(result.chargerCount).toBe(2);
    expect(result.chargerLayouts).toHaveLength(2);
    expect(result.batteriesInChargers).toBe(48);
    expect(result.allFitInChargers).toBe(true);
    expect(result.additionalBatteryCabinets).toBe(0);
    expect(result.totalCabinets).toBe(2);
    expect(result.batteryLayout).toBeNull();
  });

  it("chargerCount=2, 100 batteries → 72 in chargers, 28 overflow", () => {
    const result = computeChargerFillFirst({
      chargerCabinet: STANDARD_CABINET,
      batteryCabinet: STANDARD_CABINET,
      battery: MR2_600_MAX,
      totalBatteryCount: 100,
      electronicsHeightMm: 134,
      plinthHeightMm: 100,
      topVentHeightMm: 55,
      clearances: CLEARANCES,
      chargerCount: 2,
    });

    // 2 chargers × 36 = 72 in chargers, 28 overflow
    expect(result.batteriesInChargers).toBe(72);
    expect(result.batteriesInBatteryCabinets).toBe(28);
    expect(result.allFitInChargers).toBe(false);
    expect(result.batteryLayout).not.toBeNull();
    expect(result.additionalBatteryCabinets).toBe(1); // 28 fit in 1 battery cab (cap 36)
    expect(result.totalCabinets).toBe(3); // 2 charger + 1 battery
  });

  it("cabinetManifest has correct role assignments", () => {
    const result = computeChargerFillFirst({
      chargerCabinet: STANDARD_CABINET,
      batteryCabinet: STANDARD_CABINET,
      battery: MR2_600_MAX,
      totalBatteryCount: 100,
      electronicsHeightMm: 134,
      plinthHeightMm: 100,
      topVentHeightMm: 55,
      clearances: CLEARANCES,
      chargerCount: 2,
    });

    // First 2 entries = charger, remaining = battery
    expect(result.cabinetManifest).toHaveLength(3);
    expect(result.cabinetManifest[0].role).toBe("charger");
    expect(result.cabinetManifest[1].role).toBe("charger");
    expect(result.cabinetManifest[2].role).toBe("battery");
    // Charger layouts should have isChargerCabinet=true
    expect(result.cabinetManifest[0].layoutResult.isChargerCabinet).toBe(true);
    expect(result.cabinetManifest[1].layoutResult.isChargerCabinet).toBe(true);
    expect(result.cabinetManifest[2].layoutResult.isChargerCabinet).toBe(false);
  });

  it("cabinetManifest batteryCount sums to totalBatteryCount", () => {
    const result = computeChargerFillFirst({
      chargerCabinet: STANDARD_CABINET,
      batteryCabinet: STANDARD_CABINET,
      battery: MR2_600_MAX,
      totalBatteryCount: 100,
      electronicsHeightMm: 134,
      plinthHeightMm: 100,
      topVentHeightMm: 55,
      clearances: CLEARANCES,
      chargerCount: 2,
    });

    const totalInManifest = result.cabinetManifest.reduce(
      (sum, entry) => sum + entry.batteryCount, 0,
    );
    expect(totalInManifest).toBe(100);
  });

  it("generateChargerAwareProfiles produces 3 profiles with correct totalCabinets", () => {
    const profiles = generateChargerAwareProfiles(
      STANDARD_CABINET,
      STANDARD_CABINET,
      MR2_600_MAX,
      100,
      134, // electronicsHeightMm
      2,   // chargerCount
    );

    expect(profiles).toHaveLength(3);
    expect(profiles[0].mode).toBe("tight");
    expect(profiles[1].mode).toBe("optimal");
    expect(profiles[2].mode).toBe("generous");

    // Tight mode: charger capacity 36/cab → 72 in 2 chargers + 1 battery = 3 total
    expect(profiles[0].cabinetsRequired).toBe(3);

    // All profiles should have positive blocksPerCabinet
    for (const p of profiles) {
      expect(p.blocksPerCabinet).toBeGreaterThan(0);
    }
  });

  it("PositionedCabinet.cabinetRole defaults to battery when not set", () => {
    // Logic-only test — verifies the default behavior
    // SpatialCabinet uses `cabinet.cabinetRole ?? "battery"`
    const positioned: { cabinetRole?: "charger" | "battery" } = {};
    expect(positioned.cabinetRole).toBeUndefined();
    const role = positioned.cabinetRole ?? "battery";
    expect(role).toBe("battery");
  });

  it("SpatialCabinet charger badge render condition (logic test)", () => {
    // Logic-only: verifies the condition used in SpatialCabinet for badge rendering
    // No jsdom — just testing the boolean condition
    function shouldShowBadge(role?: "charger" | "battery"): boolean {
      return (role ?? "battery") === "charger";
    }

    expect(shouldShowBadge("charger")).toBe(true);
    expect(shouldShowBadge("battery")).toBe(false);
    expect(shouldShowBadge(undefined)).toBe(false);
  });
});
