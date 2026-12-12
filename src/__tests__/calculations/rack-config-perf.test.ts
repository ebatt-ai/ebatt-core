/**
 * Perf + determinism at MAX_DESIGN_BATTERY_COUNT for the rack configuration
 * engine (EBATT-298 Sprint 5 §5-S5 cases 1–3). The 200 synthetic frames are
 * generated deterministically from the loop index — no Math.random, no
 * Date.now — with bounds that pass every pre-room prune vs the reference
 * battery (210 × 175 × 260 mm @ 25 kg): width 1500–2500 (unit_width), depth
 * 560+/920+ for 1-/2-row tiers (row_depth), tierSpacing 460+ ≥ 260 + 152
 * (tier_ventilation), maxLoad 900+ → derate 36 > 22 max units/tier
 * (tier_load), height ≤ 2540 ≤ 3000 − 260 (room_height). So case 1 exercises
 * the full enumeration and case 3 isolates the room_area prune.
 */
import { describe, it, expect, vi, beforeAll } from "vitest";
import type { RackFrameInput } from "@/lib/calculations/shared/rack-config-types";
import type { RackOptimizeInput } from "@/lib/calculations/shared/rack-config-schemas";
import { MAX_DESIGN_BATTERY_COUNT } from "@/lib/spatial/constants";

// Mock server-only (Next.js build guard — no-op in tests)
vi.mock("server-only", () => ({}));

type Engine = typeof import("@/lib/calculations/server/engine-rack-config");

// Wall-clock bounds measure the runner, not the product: meaningful on a known
// machine, meaningless on a shared CI runner (EBATT-391 §1.3a). They must not
// gate merges — the same call EBATT-390 made for the GPU-dependent E2E rows.
// Runs by default; CI sets PERF_ASSERTIONS=off.
const perfIt = process.env.PERF_ASSERTIONS === "off" ? it.skip : it;

/** Spec §5-S5 wall-time budget, ms (generous CI headroom). */
const PERF_BUDGET_MS = 250;
const FRAME_COUNT = 200;

const TIER_PATTERNS: readonly (readonly number[])[] = [
  [1, 1],
  [1, 1, 1],
  [2, 2],
  [1, 1, 1, 1],
];
const SEISMIC_CYCLE: readonly (string | null)[] = [
  "UBC Zone 1",
  "UBC Zone 2",
  "UBC Zone 4",
  "IEEE 693 Low",
  "IEEE 693 Moderate",
  "IEEE 693 High",
  null,
];

function syntheticFrame(i: number): RackFrameInput {
  const id = `perf-frame-${String(i).padStart(3, "0")}`; // total byte order
  const tierDepthPositions = [...TIER_PATTERNS[i % TIER_PATTERNS.length]];
  const twoRowTiers = tierDepthPositions[0] === 2;
  return {
    id,
    name: id,
    widthMm: 1500 + (i % 11) * 100,
    heightMm: 1100 + (i % 17) * 90,
    depthMm: (twoRowTiers ? 920 : 560) + (i % 5) * 20,
    tierCount: tierDepthPositions.length,
    tierSpacingMm: 460 + (i % 4) * 10,
    tierDepthPositions,
    seismicRating: SEISMIC_CYCLE[i % SEISMIC_CYCLE.length],
    maxLoadPerTierKg: 900 + (i % 7) * 50,
    frameWeightKg: 60 + (i % 30) * 5,
    reviewStatus: "unreviewed",
  };
}

const PERF_FRAMES: RackFrameInput[] = Array.from({ length: FRAME_COUNT }, (_, i) =>
  syntheticFrame(i),
);

function makeInput(room: RackOptimizeInput["room"]): RackOptimizeInput {
  return {
    battery: {
      widthMm: 210,
      depthMm: 175,
      heightMm: 260,
      weightKg: 25,
      count: MAX_DESIGN_BATTERY_COUNT,
    },
    room,
    systemVoltage: 110,
  };
}

// 2000 m² fits the worst case (167 racks × 1.5 m × 1.554 m ≈ 389 m²);
// 48 m² is below the best case (46 racks × 2.5 m × 1.474 m ≈ 170 m²).
const LARGE_ROOM: RackOptimizeInput["room"] = { lengthM: 50, widthM: 40, heightM: 3 };
const SMALL_ROOM: RackOptimizeInput["room"] = { lengthM: 8, widthM: 6, heightM: 3 };

describe("rack config engine — perf at MAX_DESIGN_BATTERY_COUNT (EBATT-298 Sprint 5)", () => {
  let engine: Engine;

  beforeAll(async () => {
    engine = await import("@/lib/calculations/server/engine-rack-config");
  });

  // Case 1 (timing brackets the engine call only — fixtures are module-level)
  perfIt("should optimize 200 synthetic frames at the battery-count cap in under 250 ms with a full candidate set", () => {
    const input = makeInput(LARGE_ROOM);
    const start = performance.now();
    const result = engine.optimizeRackConfigurations(input, PERF_FRAMES);
    const elapsedMs = performance.now() - start;
    expect(elapsedMs).toBeLessThan(PERF_BUDGET_MS);
    // The work actually happened: full enumeration, candidates at the cap.
    expect(result.stats.framesConsidered).toBe(FRAME_COUNT);
    expect(result.stats.framesFeasible).toBe(FRAME_COUNT);
    expect(result.candidates).toHaveLength(engine.RACK_ENGINE.MAX_CANDIDATES_DEFAULT);
  });

  // Case 2
  it("should return JSON-identical results for two identical calls at the battery-count cap", () => {
    const input = makeInput(LARGE_ROOM);
    const a = engine.optimizeRackConfigurations(input, PERF_FRAMES);
    const b = engine.optimizeRackConfigurations(input, PERF_FRAMES);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  // Case 3 (room height 3 m is deliberate: frames pass room_height, so
  // room_area — after it in the canonical prune order — is what fires)
  perfIt("should prune all 200 frames as room_area in an 8 × 6 m room and still finish in under 250 ms", () => {
    const input = makeInput(SMALL_ROOM);
    const start = performance.now();
    const result = engine.optimizeRackConfigurations(input, PERF_FRAMES);
    const elapsedMs = performance.now() - start;
    expect(elapsedMs).toBeLessThan(PERF_BUDGET_MS);
    expect(result.candidates).toEqual([]);
    expect(result.stats.framesFeasible).toBe(0);
    expect(result.stats.pruned.room_area).toBe(FRAME_COUNT);
  });

  // Cases 1 and 3 without the timing (EBATT-BUGFIX-655): perfIt skips the whole case
  // under PERF_ASSERTIONS=off, correctness assertions included, so these run always.
  it("should enumerate all 200 synthetic frames as feasible with candidates at the cap", () => {
    const result = engine.optimizeRackConfigurations(makeInput(LARGE_ROOM), PERF_FRAMES);
    expect(result.stats.framesConsidered).toBe(FRAME_COUNT);
    expect(result.stats.framesFeasible).toBe(FRAME_COUNT);
    expect(result.candidates).toHaveLength(engine.RACK_ENGINE.MAX_CANDIDATES_DEFAULT);
  });

  it("should prune all 200 synthetic frames as room_area in an 8 × 6 m room", () => {
    const result = engine.optimizeRackConfigurations(makeInput(SMALL_ROOM), PERF_FRAMES);
    expect(result.candidates).toEqual([]);
    expect(result.stats.framesFeasible).toBe(0);
    expect(result.stats.pruned.room_area).toBe(FRAME_COUNT);
  });
});
