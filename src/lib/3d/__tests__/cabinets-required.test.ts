import { describe, it, expect } from "vitest";
import { computeLayout, type LayoutInput } from "../layout-calculator";

/**
 * BUG-FIX-21: Verify computeLayout returns correct cabinetsRequired
 * so that handleGenerate() passes rack count (not raw battery count)
 * to the spatial optimizer.
 */
describe("computeLayout — cabinetsRequired (BUG-FIX-21)", () => {
  // 800×800×2100 cabinet with 137×228×213 battery
  // With default clearances (side=25, rear=25, between_blocks=10,
  //   shelf_thickness=10, above_terminals=180):
  //   blocksPerShelf=15, maxShelves=5 → maxCapacity=75/cabinet
  const baseInput: LayoutInput = {
    cabinet: {
      name: "Large Floor Standing",
      type: "floor_standing",
      width: 800,
      height: 2100,
      depth: 800,
      wall_thickness: 3,
    },
    battery: { width: 137, height: 213, depth: 228 },
    totalBatteryCount: 8,
    clearances: { above_terminals: 180 },
  };

  it("should return cabinetsRequired=1 when 8 batteries fit in one large cabinet", () => {
    const result = computeLayout(baseInput);
    expect(result.cabinetsRequired).toBe(1);
    // This is the core BUG-FIX-21 scenario: 8 batteries should NOT
    // produce 8 cabinets — they all fit in 1
  });

  it("should return cabinetsRequired=1 for batteryCount at max capacity", () => {
    const result = computeLayout({ ...baseInput, totalBatteryCount: 75 });
    expect(result.cabinetsRequired).toBe(1);
  });

  it("should return cabinetsRequired=2 when batteryCount exceeds single cabinet capacity", () => {
    const result = computeLayout({ ...baseInput, totalBatteryCount: 76 });
    expect(result.cabinetsRequired).toBe(2);
  });

  it("should return cabinetsRequired=1 for batteryCount=1", () => {
    const result = computeLayout({ ...baseInput, totalBatteryCount: 1 });
    expect(result.cabinetsRequired).toBe(1);
  });

  it("should return cabinetsRequired=2 for 150 batteries (2× capacity)", () => {
    const result = computeLayout({ ...baseInput, totalBatteryCount: 150 });
    expect(result.cabinetsRequired).toBe(2);
  });

  it("should return cabinetsRequired=3 for 151 batteries (just over 2× capacity)", () => {
    const result = computeLayout({ ...baseInput, totalBatteryCount: 151 });
    expect(result.cabinetsRequired).toBe(3);
  });
});
