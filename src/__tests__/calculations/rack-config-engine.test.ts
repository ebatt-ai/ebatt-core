/**
 * Golden feasibility + scoring tests for the rack configuration engine
 * (EBATT-298 Sprint 2 §5-S2 fixtures 1–7; Sprint 3 §5-S3 fixtures 1–7 + 8).
 * Seed fixtures copy migration 0062 values verbatim; reference battery
 * 210 × 175 × 260 mm @ 25 kg, count 110; room 8 × 6 × 3 m; 110 V.
 */
import { describe, it, expect, vi, beforeAll } from "vitest";
import type { RackFrameInput } from "@/lib/calculations/shared/rack-config-types";
import type { RackOptimizeInput } from "@/lib/calculations/shared/rack-config-schemas";

// Mock server-only (Next.js build guard — no-op in tests)
vi.mock("server-only", () => ({}));

type Engine = typeof import("@/lib/calculations/server/engine-rack-config");

function frame(
  id: string,
  widthMm: number,
  heightMm: number,
  depthMm: number,
  tierSpacingMm: number,
  tierDepthPositions: number[],
  seismicRating: string | null,
  maxLoadPerTierKg: number,
  frameWeightKg: number,
): RackFrameInput {
  return {
    id,
    name: id,
    widthMm,
    heightMm,
    depthMm,
    tierCount: tierDepthPositions.length,
    tierSpacingMm,
    tierDepthPositions,
    seismicRating,
    maxLoadPerTierKg,
    frameWeightKg,
    reviewStatus: "unreviewed",
  };
}

// The 12 open-rack rows from migration 0062, in seed (sort_order) order.
const SEED_FRAMES: RackFrameInput[] = [
  frame("cab-sub-cd-rack-2t1r", 1830, 1070, 560, 460, [1, 1], "UBC Zone 2", 900, 68),
  frame("cab-sub-cd-rack-3t1r", 1830, 1550, 560, 460, [1, 1, 1], "UBC Zone 2", 900, 95),
  frame("cab-sub-cd-rack-2t2r-seismic", 1830, 1120, 920, 480, [2, 2], "UBC Zone 4", 1400, 132),
  frame("cab-sub-enersys-rack-2t1r", 2440, 1040, 510, 430, [1, 1], "UBC Zone 1", 820, 74),
  frame("cab-sub-enersys-rack-4t1r", 2440, 1930, 510, 430, [1, 1, 1, 1], "UBC Zone 1", 820, 141),
  frame("cab-sub-enersys-rack-3t2r-seismic", 2440, 1600, 860, 470, [2, 2, 2], "IEEE 693 Moderate", 1250, 178),
  frame("cab-sub-bae-rack-2t1r", 1980, 1100, 580, 450, [1, 1], "IEEE 693 Low", 950, 82),
  frame("cab-sub-bae-rack-3t1r", 1980, 1580, 580, 450, [1, 1, 1], "IEEE 693 Low", 950, 110),
  frame("cab-sub-bae-rack-2t2r", 1980, 1150, 940, 470, [2, 2], "IEEE 693 Low", 1500, 145),
  frame("cab-sub-sbs-rack-2t-seismic", 2130, 1090, 560, 460, [1, 1], "UBC Zone 4", 1000, 120),
  frame("cab-sub-sbs-rack-3t-seismic", 2130, 1590, 560, 460, [1, 1, 1], "UBC Zone 4", 1000, 150),
  frame("cab-sub-sbs-rack-4t-seismic", 2130, 2020, 560, 460, [1, 1, 1, 1], "UBC Zone 4", 1000, 185),
];

const REF_BATTERY: RackOptimizeInput["battery"] = {
  widthMm: 210,
  depthMm: 175,
  heightMm: 260,
  weightKg: 25,
  count: 110,
};
const REF_ROOM: RackOptimizeInput["room"] = { lengthM: 8, widthM: 6, heightM: 3 };

function makeInput(overrides: Partial<RackOptimizeInput> = {}): RackOptimizeInput {
  return {
    battery: REF_BATTERY,
    room: REF_ROOM,
    systemVoltage: 110,
    ...overrides,
  };
}

describe("rack config engine — capacity math + feasibility (EBATT-298 Sprint 2)", () => {
  let engine: Engine;

  beforeAll(async () => {
    engine = await import("@/lib/calculations/server/engine-rack-config");
  });

  // Fixture 1
  it("should pack cd-2t1r as 8 units along length, [8,8] per tier, rack capacity 16, feasible", () => {
    const cap = engine.computeRackCapacity(SEED_FRAMES[0], REF_BATTERY);
    expect(cap.unitsAlongLength).toBe(8);
    expect(cap.perTierCapacity).toEqual([8, 8]);
    expect(cap.rackCapacity).toBe(16);
    expect(engine.checkRackFeasibility(SEED_FRAMES[0], makeInput())).toBeNull();
    // Sprint-3 candidate fields derived from this sprint's capacity output:
    expect(Math.ceil(REF_BATTERY.count / cap.rackCapacity)).toBe(7); // racksNeeded
    expect(7 * cap.rackCapacity - REF_BATTERY.count).toBe(2); // unusedPositions
  });

  // Fixture 2
  it("should pack enersys-4t1r as 11 units along length, rack capacity 44, feasible", () => {
    const cap = engine.computeRackCapacity(SEED_FRAMES[4], REF_BATTERY);
    expect(cap.unitsAlongLength).toBe(11);
    expect(cap.perTierCapacity).toEqual([11, 11, 11, 11]);
    expect(cap.rackCapacity).toBe(44);
    expect(engine.checkRackFeasibility(SEED_FRAMES[4], makeInput())).toBeNull();
    expect(Math.ceil(REF_BATTERY.count / cap.rackCapacity)).toBe(3); // racksNeeded
    expect(3 * cap.rackCapacity - REF_BATTERY.count).toBe(22); // unusedPositions
  });

  // Fixture 3 (asserts the conclusion: 320+152=472 prunes every seeded
  // spacing — 430, 450, 460 AND 470 — except the single 480 mm row)
  it("should prune tier_ventilation when battery height plus NEC 480 clearance exceeds tier spacing, leaving only the 480 mm-spacing frame", () => {
    const input = makeInput({ battery: { ...REF_BATTERY, heightMm: 320 } });
    const { feasible, stats } = engine.enumerateFeasibleRackConfigs(input, SEED_FRAMES);
    expect(feasible.map((f) => f.id)).toEqual(["cab-sub-cd-rack-2t2r-seismic"]);
    expect(stats.pruned.tier_ventilation).toBe(11);
  });

  // Fixture 4
  it("should derate per-tier capacity by the tier load limit and prune tier_load when the derate reaches zero", () => {
    const derateFrame = frame("synthetic-derate", 1830, 1070, 560, 460, [1, 1], null, 200, 68);
    const heavyBattery = { ...REF_BATTERY, weightKg: 100 };
    const cap = engine.computeRackCapacity(derateFrame, heavyBattery);
    expect(cap.perTierCapacity).toEqual([2, 2]);
    const zeroDerateFrame = { ...derateFrame, maxLoadPerTierKg: 80 };
    const input = makeInput({ battery: heavyBattery });
    expect(engine.checkRackFeasibility(zeroDerateFrame, input)).toBe("tier_load");
  });

  // Fixture 5
  it("should keep exactly the rank-≥4 frames under a UBC Zone 4 requirement and prune unrated frames as seismic", () => {
    const unrated = frame("synthetic-unrated", 1830, 1070, 560, 460, [1, 1], null, 900, 68);
    const input = makeInput({ seismicRequirement: "UBC Zone 4" });
    const { feasible, stats } = engine.enumerateFeasibleRackConfigs(input, [
      ...SEED_FRAMES,
      unrated,
    ]);
    expect(feasible.map((f) => f.id)).toEqual([
      "cab-sub-cd-rack-2t2r-seismic",
      "cab-sub-sbs-rack-2t-seismic",
      "cab-sub-sbs-rack-3t-seismic",
      "cab-sub-sbs-rack-4t-seismic",
    ]);
    expect(stats.pruned.seismic).toBe(9);
    expect(engine.checkRackFeasibility(unrated, input)).toBe("seismic");
  });

  // Fixture 5 (seismicRank direct)
  it("should rank seismic ratings by ordinal and rank null or unknown ratings as null", () => {
    expect(engine.seismicRank("UBC Zone 4")).toBe(4);
    expect(engine.seismicRank("IEEE 693 Low")).toBe(1);
    expect(engine.seismicRank(null)).toBeNull();
    expect(engine.seismicRank("garbage")).toBeNull();
  });

  // Fixture 6 (prune order load-bearing: room_height fires before room_area)
  it("should prune room_height for every seeded frame when the room is 1.2 m tall", () => {
    const input = makeInput({ room: { ...REF_ROOM, heightM: 1.2 } });
    const { feasible, stats } = engine.enumerateFeasibleRackConfigs(input, SEED_FRAMES);
    expect(feasible).toEqual([]);
    expect(stats.pruned.room_height).toBe(12);
  });

  // Fixture 7
  it("should report stats where framesFeasible plus total pruned equals framesConsidered", () => {
    const unrated = frame("synthetic-unrated", 1830, 1070, 560, 460, [1, 1], null, 900, 68);
    const input = makeInput({ seismicRequirement: "UBC Zone 4" });
    const { stats } = engine.enumerateFeasibleRackConfigs(input, [...SEED_FRAMES, unrated]);
    expect(stats.framesConsidered).toBe(13);
    expect(stats.framesFeasible).toBe(4);
    const totalPruned = Object.values(stats.pruned).reduce(
      (sum, n) => sum + (n ?? 0),
      0,
    );
    expect(stats.framesFeasible + totalPruned).toBe(stats.framesConsidered);
  });
});

// Equal composites by construction: equal used rack areas
// (2 × 1.11 × 0.56 = 1 × 2.22 × 0.56 = 1.2432 m²) with all other axes shared.
function tieFrame(id: string, widthMm: number): RackFrameInput {
  return frame(id, widthMm, 1070, 560, 460, [1, 1], null, 900, 68);
}

describe("rack config engine — scoring, composite, ranking (EBATT-298 Sprint 3)", () => {
  let engine: Engine;

  beforeAll(async () => {
    engine = await import("@/lib/calculations/server/engine-rack-config");
  });

  // Fixture 1
  it("should score cd-2t1r {0.564, 1, 1, 1, 0.852} and assemble the full candidate", () => {
    const { candidates } = engine.optimizeRackConfigurations(makeInput(), [SEED_FRAMES[0]]);
    expect(candidates).toHaveLength(1);
    const c = candidates[0];
    expect(c.scores).toEqual({
      footprint: 0.564,
      accessibility: 1,
      compliance: 1,
      seismic: 1,
      composite: 0.852,
    });
    expect(c.id).toBe("rack-config-1");
    expect(c.frameId).toBe("cab-sub-cd-rack-2t1r");
    expect(c.frameName).toBe("cab-sub-cd-rack-2t1r");
    expect(c.tierCount).toBe(2);
    expect(c.tierSpacingMm).toBe(460);
    expect(c.tierDepthPositions).toEqual([1, 1]);
    expect(c.seismicRating).toBe("UBC Zone 2");
    expect(c.reviewStatus).toBe("unreviewed");
    expect(c.racksNeeded).toBe(7);
    expect(c.totalCapacity).toBe(112);
    expect(c.unusedPositions).toBe(2);
    expect(c.perTierLoadKg).toBe(200);
    expect(c.totalWeightKg).toBe(3226);
    expect(c.footprint.rackWidthM).toBeCloseTo(1.83);
    expect(c.footprint.rackDepthM).toBeCloseTo(0.56);
    expect(c.footprint.totalAreaM2).toBeCloseTo(7.1736);
  });

  // Fixture 2
  it("should score enersys-4t1r {1, 0.57, 1, 1, 0.89} with racksNeeded 3 and totalWeightKg 3173", () => {
    const { candidates } = engine.optimizeRackConfigurations(makeInput(), [SEED_FRAMES[4]]);
    const c = candidates[0];
    expect(c.scores).toEqual({
      footprint: 1,
      accessibility: 0.57,
      compliance: 1,
      seismic: 1,
      composite: 0.89,
    });
    expect(c.racksNeeded).toBe(3);
    expect(c.unusedPositions).toBe(22);
    expect(c.totalWeightKg).toBe(3173);
  });

  // Fixture 3
  it("should rank enersys-4t1r above cd-2t1r at default weights and invert under accessibility-heavy weights", () => {
    const both = [SEED_FRAMES[0], SEED_FRAMES[4]];
    const def = engine.optimizeRackConfigurations(makeInput(), both);
    expect(def.candidates.map((c) => [c.id, c.frameId, c.scores.composite])).toEqual([
      ["rack-config-1", "cab-sub-enersys-rack-4t1r", 0.89],
      ["rack-config-2", "cab-sub-cd-rack-2t1r", 0.852],
    ]);
    const inverted = engine.optimizeRackConfigurations(
      makeInput({ weights: { spaceUtilization: 0.1, accessibility: 0.8, compliance: 0.1 } }),
      both,
    );
    expect(inverted.candidates.map((c) => [c.frameId, c.scores.composite])).toEqual([
      ["cab-sub-cd-rack-2t1r", 0.963],
      ["cab-sub-enersys-rack-4t1r", 0.708],
    ]);
  });

  // Fixture 4 (determinism)
  it("should return JSON-identical results for two identical calls over all 12 seed frames", () => {
    const a = engine.optimizeRackConfigurations(makeInput(), SEED_FRAMES);
    const b = engine.optimizeRackConfigurations(makeInput(), SEED_FRAMES);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  // Fixture 4/5 (tie-breaks)
  it("should break equal-composite ties by racksNeeded ascending", () => {
    const input = makeInput({ battery: { ...REF_BATTERY, count: 20 } });
    const { candidates } = engine.optimizeRackConfigurations(input, [
      tieFrame("tie-z-two-racks", 1110),
      tieFrame("tie-a-one-rack", 2220),
    ]);
    expect(candidates.map((c) => [c.frameId, c.racksNeeded])).toEqual([
      ["tie-a-one-rack", 1],
      ["tie-z-two-racks", 2],
    ]);
    expect(candidates[0].scores.composite).toBe(candidates[1].scores.composite);
  });

  it("should break full ties by frameId ascending in byte order", () => {
    const input = makeInput({ battery: { ...REF_BATTERY, count: 20 } });
    const { candidates } = engine.optimizeRackConfigurations(input, [
      tieFrame("tie-b", 1110),
      tieFrame("tie-a", 1110),
    ]);
    expect(candidates.map((c) => c.frameId)).toEqual(["tie-a", "tie-b"]);
  });

  // Fixture 5 (cap)
  it("should return exactly the best candidate when maxCandidates is 1", () => {
    const { candidates } = engine.optimizeRackConfigurations(
      makeInput({ maxCandidates: 1 }),
      [SEED_FRAMES[0], SEED_FRAMES[4]],
    );
    expect(candidates).toHaveLength(1);
    expect(candidates[0].frameId).toBe("cab-sub-enersys-rack-4t1r");
    expect(candidates[0].id).toBe("rack-config-1");
  });

  it("should cap candidates at the default of 10 while stats still count all 12 feasible frames", () => {
    const { candidates, stats } = engine.optimizeRackConfigurations(makeInput(), SEED_FRAMES);
    expect(candidates).toHaveLength(10);
    expect(stats.framesFeasible).toBe(12);
    expect(candidates.map((c) => c.id)).toEqual(
      Array.from({ length: 10 }, (_, i) => `rack-config-${i + 1}`),
    );
  });

  // Fixture 6
  it("should score seismic 0.5 for null and unknown ratings when no requirement is given", () => {
    const unrated = frame("synthetic-unrated", 1830, 1070, 560, 460, [1, 1], null, 900, 68);
    const unknown = { ...unrated, id: "synthetic-unknown", seismicRating: "garbage" };
    const { candidates } = engine.optimizeRackConfigurations(makeInput(), [unrated, unknown]);
    expect(candidates).toHaveLength(2);
    expect(candidates[0].scores.seismic).toBe(0.5);
    expect(candidates[1].scores.seismic).toBe(0.5);
  });

  // Fixture 7
  it("should return empty candidates and zero stats for an empty frame list without throwing", () => {
    const result = engine.optimizeRackConfigurations(makeInput(), []);
    expect(result).toEqual({
      candidates: [],
      stats: { framesConsidered: 0, framesFeasible: 0, pruned: {} },
      requestedCount: 110,
    });
  });

  // Case 8 (planner addition): seismic axis under a requirement
  it("should score the seismic axis 0.8 at zero rank margin and cap it at 1 two ranks above the requirement", () => {
    const input = makeInput({ seismicRequirement: "UBC Zone 2" });
    const cases = [
      [SEED_FRAMES[0], 0.8], // rated "UBC Zone 2", Δrank 0
      [SEED_FRAMES[9], 1], // rated "UBC Zone 4", Δrank 2 → capped
    ] as const;
    for (const [f, expected] of cases) {
      const capacity = engine.computeRackCapacity(f, REF_BATTERY);
      const racksNeeded = Math.ceil(REF_BATTERY.count / capacity.rackCapacity);
      expect(engine.scoreRackConfig(f, input, capacity, racksNeeded).seismic).toBe(expected);
    }
  });
});

describe("rack config engine — floor loading (EBATT-299 Sprint 3)", () => {
  let engine: Engine;

  beforeAll(async () => {
    engine = await import("@/lib/calculations/server/engine-rack-config");
  });

  // Goldens: (min(rackCapacity, 110)·25 + frameWeightKg) / one-rack footprint.
  // cd-2t1r: (16·25 + 68) / (1.830 · 0.560) = 468 / 1.0248 → 456.7
  // enersys-4t1r: (44·25 + 141) / (2.440 · 0.510) = 1241 / 1.2444 → 997.3
  it("should compute floorLoadingKgM2 456.7 for cd-2t1r and 997.3 for enersys-4t1r at count 110", () => {
    const { candidates } = engine.optimizeRackConfigurations(makeInput(), SEED_FRAMES);
    const cd = candidates.find((c) => c.frameId === "cab-sub-cd-rack-2t1r");
    const enersys = candidates.find((c) => c.frameId === "cab-sub-enersys-rack-4t1r");
    expect(cd).toBeDefined();
    expect(enersys).toBeDefined();
    expect(cd!.floorLoadingKgM2).toBe(456.7);
    expect(enersys!.floorLoadingKgM2).toBe(997.3);
  });

  // Partial fill: (min(16, 10)·25 + 68) / 1.0248 = 318 / 1.0248 → 310.3.
  // Discriminates min(rackCapacity, count) — a rackCapacity-only formula
  // would wrongly yield 456.7. Single-frame call removes the ranking cap.
  it("should use the requested count, not rack capacity, for a partially filled rack", () => {
    const input = makeInput({ battery: { ...REF_BATTERY, count: 10 } });
    const { candidates } = engine.optimizeRackConfigurations(input, [SEED_FRAMES[0]]);
    expect(candidates).toHaveLength(1);
    expect(candidates[0].racksNeeded).toBe(1);
    expect(candidates[0].floorLoadingKgM2).toBe(310.3);
  });

  it("should compute identical floorLoadingKgM2 values across two identical runs", () => {
    const a = engine.optimizeRackConfigurations(makeInput(), SEED_FRAMES);
    const b = engine.optimizeRackConfigurations(makeInput(), SEED_FRAMES);
    expect(a.candidates.map((c) => c.floorLoadingKgM2)).toEqual(
      b.candidates.map((c) => c.floorLoadingKgM2),
    );
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
