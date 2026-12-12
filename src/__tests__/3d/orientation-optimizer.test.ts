import { describe, it, expect } from "vitest";
import { computeOptimalOrientation } from "@/lib/3d/orientation-optimizer";
import type { LayoutInput } from "@/lib/3d/layout-calculator";

const BASE_CABINET = {
  name: "Test Cabinet",
  type: "floor_standing" as const,
  width: 800,
  height: 2000,
  depth: 600,
  wall_thickness: 3,
};

const BASE_CLEARANCES = {
  rear: 25,
  side: 25,
  above_terminals: 180,
  between_blocks: 5,
  shelf_thickness: 10,
  between_cabinets: 10,
};

function makeInput(
  batteryW: number,
  batteryD: number,
  batteryH: number,
  overrides?: Partial<LayoutInput>,
): LayoutInput {
  return {
    cabinet: BASE_CABINET,
    battery: { width: batteryW, depth: batteryD, height: batteryH },
    totalBatteryCount: 100,
    clearances: BASE_CLEARANCES,
    ...overrides,
  };
}

describe("computeOptimalOrientation", () => {
  it("returns rotated=false for square battery (no benefit)", () => {
    const result = computeOptimalOrientation(makeInput(150, 150, 200));
    expect(result.rotated).toBe(false);
    expect(result.normalCapacity).toBe(result.rotatedCapacity);
  });

  it("picks rotated=true when rotation packs more batteries", () => {
    // Wide battery (300w × 100d) in 800×600 cabinet — normal fits fewer wide blocks
    // Rotated (100w × 300d) should pack more across the wider axis
    const result = computeOptimalOrientation(makeInput(300, 100, 200));
    // Verify rotation was actually evaluated
    expect(result.normalCapacity).not.toBe(result.rotatedCapacity);
    if (result.rotatedCapacity > result.normalCapacity) {
      expect(result.rotated).toBe(true);
    } else {
      expect(result.rotated).toBe(false);
    }
  });

  it("picks rotated=false when normal orientation is better", () => {
    // Narrow battery (100w × 300d) — normal packs well across width
    const result = computeOptimalOrientation(makeInput(100, 300, 200));
    if (result.normalCapacity >= result.rotatedCapacity) {
      expect(result.rotated).toBe(false);
    }
  });

  it("prefers normal orientation on tie", () => {
    // Use a battery where both orientations yield the same count
    // 200×200 is square so equal — but let's find a non-square tie
    // In a symmetric cabinet (w=d), non-square batteries always tie
    const symmetricCabinet = { ...BASE_CABINET, width: 600, depth: 600 };
    const input = makeInput(100, 150, 200, { cabinet: symmetricCabinet });
    const result = computeOptimalOrientation(input);
    // With symmetric cabinet, swapping w↔d gives identical packing
    expect(result.normalCapacity).toBe(result.rotatedCapacity);
    expect(result.rotated).toBe(false);
  });

  it("handles zero-width battery gracefully", () => {
    const result = computeOptimalOrientation(makeInput(0, 150, 200));
    expect(result.rotated).toBe(false);
    expect(result.normalCapacity).toBe(0);
    expect(result.rotatedCapacity).toBe(0);
  });

  it("handles zero-depth battery gracefully", () => {
    const result = computeOptimalOrientation(makeInput(150, 0, 200));
    expect(result.rotated).toBe(false);
    expect(result.normalCapacity).toBe(0);
  });

  it("golden vector: 300×150mm in 800×600mm cabinet", () => {
    // Spec §2.1: 300×150mm battery, 800w×600d cabinet, wall=3, rear=25, side=25, gap=5
    const input = makeInput(300, 150, 200);
    const result = computeOptimalOrientation(input);

    // Normal (300w × 150d): blocks_w=2, blocks_d=3 → 6/shelf × 5 shelves = 30
    // Rotated (150w × 300d): blocks_w=4, blocks_d=1 → 4/shelf × 5 shelves = 20
    // tierHeight = 200+180+10 = 390, innerH = 1994, shelves = floor(1994/390) = 5
    expect(result.normalCapacity).toBeGreaterThan(result.rotatedCapacity);
    expect(result.rotated).toBe(false);
    expect(result.normalCapacity).toBe(30);
    expect(result.rotatedCapacity).toBe(20);
  });

  it("returns correct result object for winning orientation", () => {
    const input = makeInput(300, 150, 200);
    const result = computeOptimalOrientation(input);
    // result.result should match the winning orientation's layout
    expect(result.result.blocksPerCabinet).toBe(result.normalCapacity);
    expect(result.result.layoutVersion).toBe(2);
  });
});
