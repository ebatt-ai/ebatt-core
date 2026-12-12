import { describe, it, expect } from "vitest";
import {
  computeBatteryRowLayout,
  actualSideClearance,
  type BatteryRowLayoutInput,
} from "../battery-row-layout";
import processBatterySystemData from "../process-battery-system";
// The optimal fixture exports a const named `data` (not `optimalUnprocessed`);
// alias it here. Feeding it through the real pipeline yields meter-scaled inputs.
import { data as optimalUnprocessed } from "../fixtures/optimal";

describe("computeBatteryRowLayout", () => {
  // Meter-scaled inputs from the real layout pipeline (mirrors layout-calculator.test.ts).
  const processed = processBatterySystemData(optimalUnprocessed);
  const { layout, battery, cabinet, clearances } = processed;
  const optimalInput: BatteryRowLayoutInput = {
    innerWidth: cabinet.inner_width,
    batteryWidth: battery.width,
    numBlocksWidth: layout.selected_num_blocks_width,
    availableWidthPerShelf: layout.available_width_per_shelf,
    betweenBlocks: clearances.between_blocks,
    side: clearances.side,
  };

  // Case 1 — Symmetric centering (N = 2): the two centers are negatives.
  it("centers a 2-wide row symmetrically about X=0", () => {
    const { xCenters } = computeBatteryRowLayout(optimalInput);
    expect(xCenters).toHaveLength(2);
    expect(xCenters[0]).toBeCloseTo(-xCenters[1], 9);
    expect(xCenters[0] + xCenters[1]).toBeCloseTo(0, 9);
  });

  // Case 2 — General symmetry (any N): first/last are negatives, sum ~0.
  it("centers rows of any width symmetrically about X=0", () => {
    for (const numBlocksWidth of [1, 2, 3, 4, 5]) {
      const { xCenters } = computeBatteryRowLayout({
        innerWidth: 1.0,
        batteryWidth: 0.137,
        numBlocksWidth,
        availableWidthPerShelf: 0.9,
        betweenBlocks: 0.005,
        side: 0.025,
      });
      expect(xCenters).toHaveLength(numBlocksWidth);
      expect(xCenters[0]).toBeCloseTo(-xCenters[numBlocksWidth - 1], 9);
      expect(xCenters.reduce((a, b) => a + b, 0)).toBeCloseTo(0, 9);
    }
  });

  // Case 3 — Spacing clamp: below-threshold availability => spacing === betweenBlocks;
  // otherwise the even-fill value is used.
  it("clamps spacing to betweenBlocks when available width is tight", () => {
    // even-fill = (0.30 - 0.137*2)/2 = 0.013 < 0.05 betweenBlocks => clamped.
    const clamped = computeBatteryRowLayout({
      innerWidth: 0.6,
      batteryWidth: 0.137,
      numBlocksWidth: 2,
      availableWidthPerShelf: 0.3,
      betweenBlocks: 0.05,
      side: 0.025,
    });
    expect(clamped.spacing).toBeCloseTo(0.05, 9);

    // even-fill = (0.55 - 0.137*2)/2 = 0.138 > 0.005 betweenBlocks => even-fill used.
    const evenFill = computeBatteryRowLayout({
      innerWidth: 0.6,
      batteryWidth: 0.137,
      numBlocksWidth: 2,
      availableWidthPerShelf: 0.55,
      betweenBlocks: 0.005,
      side: 0.025,
    });
    expect(evenFill.spacing).toBeCloseTo(
      (0.55 - 0.137 * 2) / 2,
      9,
    );
  });

  // Case 4 — Row fits the interior for the optimal fixture; overflow === false.
  it("keeps the optimal-fixture row inside the shelf interior", () => {
    const { xCenters, overflow } = computeBatteryRowLayout(optimalInput);
    for (const x of xCenters) {
      expect(Math.abs(x) + battery.width / 2).toBeLessThanOrEqual(
        cabinet.inner_width / 2 + 1e-9,
      );
    }
    expect(overflow).toBe(false);
  });

  // Case 5 — Overflow flag: a contrived wide row (rowWidth > innerWidth - 2*side).
  it("flags overflow when the centered row exceeds the interior", () => {
    const wide = computeBatteryRowLayout({
      innerWidth: 0.4,
      batteryWidth: 0.137,
      numBlocksWidth: 3,
      availableWidthPerShelf: 0.9,
      betweenBlocks: 0.05,
      side: 0.025,
    });
    // rowWidth = 3*0.137 + 2*spacing; spacing = max(0.05, (0.9-0.411)/3=0.163) = 0.163
    // => rowWidth = 0.411 + 0.326 = 0.737 > 0.4 - 0.05 = 0.35 => overflow.
    expect(wide.overflow).toBe(true);
  });

  // Case 6 — Regression vs left-aligned: the new column-0 center is strictly
  // greater (moved right into a centered position) than the old left-aligned one.
  it("moves column 0 right of the old left-aligned center", () => {
    const { xCenters, spacing } = computeBatteryRowLayout(optimalInput);
    const oldLeftAlignedCenter0 =
      -cabinet.inner_width / 2 + battery.width / 2 + spacing / 2;
    expect(xCenters[0]).toBeGreaterThan(oldLeftAlignedCenter0);
  });

  // §8.A Runtime Acceptance — deterministic, browser-free geometry assertion.
  it("§8.A: optimal fixture renders a centered, in-bounds, non-overflowing row", () => {
    const data = processBatterySystemData(optimalUnprocessed);
    const { layout, battery, cabinet, clearances } = data;
    const { xCenters, overflow } = computeBatteryRowLayout({
      innerWidth: cabinet.inner_width,
      batteryWidth: battery.width,
      numBlocksWidth: layout.selected_num_blocks_width,
      availableWidthPerShelf: layout.available_width_per_shelf,
      betweenBlocks: clearances.between_blocks,
      side: clearances.side,
    });
    expect(xCenters.reduce((a, b) => a + b, 0)).toBeCloseTo(0, 9);
    expect(xCenters[0]).toBeCloseTo(-xCenters[xCenters.length - 1], 9);
    for (const x of xCenters) {
      expect(Math.abs(x) + battery.width / 2).toBeLessThanOrEqual(
        cabinet.inner_width / 2 + 1e-9,
      );
    }
    expect(overflow).toBe(false);
  });
});

describe("actualSideClearance", () => {
  // Meter-scaled inputs from the real layout pipeline (mirrors computeBatteryRowLayout above).
  const processed = processBatterySystemData(optimalUnprocessed);
  const { layout, battery, cabinet, clearances } = processed;
  const optimalInput: BatteryRowLayoutInput = {
    innerWidth: cabinet.inner_width,
    batteryWidth: battery.width,
    numBlocksWidth: layout.selected_num_blocks_width,
    availableWidthPerShelf: layout.available_width_per_shelf,
    betweenBlocks: clearances.between_blocks,
    side: clearances.side,
  };

  // §8.A case 1 — Identity: actual side clearance == (innerWidth - rowWidth) / 2.
  it("returns (innerWidth - rowWidth) / 2 for the optimal fixture", () => {
    const rowLayout = computeBatteryRowLayout(optimalInput);
    expect(actualSideClearance(rowLayout, cabinet.inner_width)).toBeCloseTo(
      (cabinet.inner_width - rowLayout.rowWidth) / 2,
      9,
    );
  });

  // §8.A case 2 — Minimum honored when the row fits: actual >= entered side minimum.
  it("is >= the entered side minimum when overflow === false", () => {
    const rowLayout = computeBatteryRowLayout(optimalInput);
    expect(rowLayout.overflow).toBe(false);
    expect(
      actualSideClearance(rowLayout, cabinet.inner_width),
    ).toBeGreaterThanOrEqual(clearances.side - 1e-9);
  });

  // §8.A case 3 — Symmetry: the right gap derived from xCenters equals the helper value.
  it("equals the right-side gap derived from xCenters (left gap == right gap)", () => {
    const rowLayout = computeBatteryRowLayout(optimalInput);
    const { xCenters } = rowLayout;
    const rightGap =
      cabinet.inner_width / 2 -
      (xCenters[xCenters.length - 1] + battery.width / 2);
    expect(rightGap).toBeCloseTo(
      actualSideClearance(rowLayout, cabinet.inner_width),
      9,
    );
  });

  // §8.A case 4 — Overflow flags an unmet minimum: a narrow cabinet whose centered
  // row cannot honor the entered side minimum. Inputs derived from the helper's own
  // formula overflow = rowWidth > innerWidth - 2*side (plan Fallback F1):
  //   spacing = max(0.005, (0.3 - 0.137*2)/2 = 0.013) = 0.013
  //   rowWidth = 2*0.137 + 1*0.013 = 0.287 > 0.3 - 2*0.05 = 0.2 => overflow
  //   actualSideClearance = (0.3 - 0.287)/2 = 0.0065 < 0.05 entered side
  it("is < the entered side minimum exactly when overflow === true (narrow cabinet)", () => {
    const innerWidth = 0.3;
    const side = 0.05;
    const narrow = computeBatteryRowLayout({
      innerWidth,
      batteryWidth: 0.137,
      numBlocksWidth: 2,
      availableWidthPerShelf: 0.3,
      betweenBlocks: 0.005,
      side,
    });
    expect(narrow.overflow).toBe(true);
    expect(actualSideClearance(narrow, innerWidth)).toBeLessThan(side);
  });
});
