import { describe, it, expect } from "vitest";
import { buildDimensionChains, type DimAxisSpec } from "../dimensioning";
import { projectEquipmentRack, type EquipmentDrawingInputs } from "../project-equipment-rack";
import { projectRoomPlan, type RoomPlanInputs } from "../project-room-plan";
import type { DimLine } from "../sheet-model";
import { revertP06View } from "./fixtures/e807-rack-runs-revert";

// EBATT-757 (DL-6, OD-5): a chain figure is Math.round(hi) − Math.round(lo), so the feature figures of an axis
// sum to its overall figure. Every case here is red on 56d51d084, where a figure was Math.round(hi − lo).

const spec = (ticks: number[]): DimAxisSpec =>
  ({ axis: "horizontal", baselineMm: 0, alongMm: 0, ticks: ticks.map((posMm) => ({ posMm })), startTier: 1 });
const figures = (ds: DimLine[]): Array<[number, number]> => ds.map((d) => [d.valueMm, d.tier]);
const onAxis = (ds: DimLine[], axis: DimLine["axis"]): DimLine[] => ds.filter((d) => d.axis === axis);

/** Every k-element subset of the ascending `pool`, in index order. Deterministic: no Math.random. */
function subsets(pool: number[], k: number): number[][] {
  if (k === 0) return [[]];
  return pool.flatMap((p, i) => subsets(pool.slice(i + 1), k - 1).map((rest) => [p, ...rest]));
}

/** RU boundaries (44.45 mm steps from 0 and from a 100 mm plinth), half-millimetre edges and sub-millimetre gaps. */
const POOL = [0, 0.4, 0.5, 0.6, 44.45, 88.9, 100.5, 133.35, 455.6, 500.05, 588.95, 1216.8];
const SUBSET_SIZES = [3, 4, 5];
/** 2 axes × (C(12,3) + C(12,4) + C(12,5)) = 2 × (220 + 495 + 792). */
const CHAINS = 3014;

/** project-equipment-rack.test.ts FLOOR, copied: floor-24u-600, 100 plinth + 24 RU + 50 roof = 1216.8. */
const FLOOR: EquipmentDrawingInputs = {
  profileName: "floor-24u-600", widthMm: 600, heightMm: 1216.8, plinthMm: 100, wallMounted: false,
  usableRu: 24, freeRu: 20, reviewStatus: "unreviewed",
  slots: [
    { startRu: 12, ruHeight: 1, componentType: "meter_panel", label: "Meter panel",
      modelNumber: "M00001.001", reviewStatus: "unreviewed" },
    { startRu: 10, ruHeight: 2, componentType: "mccb_panel", label: "MCCB panel",
      modelNumber: "P00002.002", reviewStatus: "unreviewed" },
    { startRu: 9, ruHeight: 1, componentType: "subrack", label: "Flatpack S shelf",
      modelNumber: "C10032.010", moduleSlots: 4, modulesFitted: 4, reviewStatus: "unreviewed" },
  ],
};

/** Two cabinets whose near edges fall at 1000.4 and 2000.8 mm. */
const FRACTIONAL_ROOM: RoomPlanInputs = {
  roomLengthM: 4, roomWidthM: 3, ports: [],
  cabinets: [
    { rackId: "R1", role: "battery", xM: 1.0004, yM: 1, widthM: 0.6, depthM: 0.8 },
    { rackId: "R2", role: "battery", xM: 2.0008, yM: 1, widthM: 0.6, depthM: 0.8 },
  ],
};

describe("EBATT-757 DL-6 chain sums", () => {
  it("should print each figure as the difference of its ticks' rounded positions (EBATT-757 DL-6)", () => {
    expect(figures(buildDimensionChains([spec([0, 44.45, 88.9])]))).toEqual([[44, 1], [45, 1], [89, 2]]);
  });

  it("should make the feature figures of every chain sum to its overall, over every 3- to 5-tick subset of a fixed pool", () => {
    let n = 0;
    for (const k of SUBSET_SIZES) {
      for (const ticks of subsets(POOL, k)) {
        for (const axis of ["horizontal", "vertical"] as const) {
          const out = buildDimensionChains([{ ...spec(ticks), axis }]);
          // #2360: ticks that round to the same millimetre merge, so the chain has one span per distinct rounded tick.
          const distinct = new Set(ticks.map((t) => Math.round(t))).size;
          const total = Math.round(ticks[ticks.length - 1]) - Math.round(ticks[0]);
          if (distinct < 3) {
            // One span is its own overall (EBATT-756).
            expect(out.map((d) => [d.valueMm, d.tier]), ticks.join(",")).toEqual([[total, 1]]);
          } else {
            const features = out.slice(0, -1);
            const overall = out[out.length - 1];
            expect(features, ticks.join(",")).toHaveLength(distinct - 1);
            expect(features.every((d) => d.tier < overall.tier), ticks.join(",")).toBe(true);
            expect(features.reduce((a, d) => a + d.valueMm, 0), ticks.join(",")).toBe(overall.valueMm);
            expect(overall.valueMm, ticks.join(",")).toBe(total);
          }
          n += 1;
        }
      }
    }
    expect(n).toBe(CHAINS);
  });

  it("should size the collision check by the printed figure", () => {
    expect(figures(buildDimensionChains([spec([0.6, 10.4, 22.4])]))).toEqual([[9, 1], [12, 1], [21, 2]]);
  });

  it("should print FLOOR's vertical chain as differences of rounded RU positions, summing to 1217", () => {
    const v = onAxis(projectEquipmentRack(FLOOR).dimLines, "vertical");
    // EBATT-807 (OD-5): the four contiguous slots are one run, so the per-slot 44/89/44 figures become one 177.
    expect(figures(v)).toEqual([[100, 1], [356, 1], [177, 1], [584, 1], [1217, 2]]);
    expect(v.slice(0, -1).reduce((a, d) => a + d.valueMm, 0)).toBe(v[v.length - 1].valueMm);
  });

  it("should print the pre-EBATT-807 per-slot FLOOR chain on the reverted view (old literal kept)", () => {
    const v = onAxis(revertP06View(projectEquipmentRack(FLOOR), FLOOR).dimLines, "vertical");
    expect(figures(v)).toEqual([[100, 1], [356, 1], [44, 1], [89, 1], [44, 1], [584, 1], [1217, 2]]);
    expect(v.slice(0, -1).reduce((a, d) => a + d.valueMm, 0)).toBe(v[v.length - 1].valueMm);
  });

  it("should make a GA-plan chain over fractional cabinet positions add up", () => {
    const ds = projectRoomPlan(FRACTIONAL_ROOM).view.dimLines;
    expect(onAxis(ds, "horizontal").map((d) => d.valueMm)).toEqual([1000, 1001, 1999, 4000]);
    // EBATT-BUGFIX-2373: drawn north-up, the y ticks are reflected, so the vertical spans read in reverse order.
    const vertical = onAxis(ds, "vertical").map((d) => d.valueMm);
    expect(vertical).toEqual([2000, 1000, 3000]);
    expect(vertical[0] + vertical[1]).toBe(vertical[2]);
  });
});
