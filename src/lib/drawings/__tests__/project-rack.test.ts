import { describe, it, expect } from "vitest";
import {
  projectRack,
  rackDrawingInputsFromScene,
  type RackDrawingInputs,
} from "../project-rack";
import type {
  RackUnitSceneData,
  SceneData,
} from "../../3d/spatial-bridge";
import type { BatterySystemData } from "../../3d/battery-system-schema";

// EBATT-302 Sprint 3 — golden tests pinning the Sprint-2 projection.
//
// Fixture facts (POST 60 / GAP 10, from RACK_SCENE): frame 1900W x 1600H x
// 600D mm, 3 tiers, decks at [100, 450, 800] mm, battery 210w x 175h x 260d,
// perTierBatteryCounts [8, 8, 4], unitsAlongLength 8. Derived: tier-0/1 row
// span = 8×210 + 7×10 = 1750 → startX = (1900 − 1750)/2 = 75; tier-2 span =
// 4×210 + 3×10 = 870 → startX = 515; side centered x = (600 − 260)/2 = 170;
// vertical ticks [0, 100, 450, 800, 975, 1600] (975 = top deck + battery h).

function makeRack(overrides?: Partial<RackDrawingInputs>): RackDrawingInputs {
  return {
    frameName: "EnerSys UBC-4 Rack",
    frameWidthMm: 1900,
    frameHeightMm: 1600,
    frameDepthMm: 600,
    tierCount: 3,
    tierSpacingMm: 350,
    tierDeckElevationsMm: [100, 450, 800],
    tierDepthPositions: [1, 1, 1],
    perTierBatteryCounts: [8, 8, 4],
    unitsAlongLength: 8,
    batteryMm: { widthMm: 210, heightMm: 175, depthMm: 260 },
    rackCount: 2,
    seismicRating: "UBC Zone 4",
    frameWeightKg: 85,
    floorLoadingKgM2: 640,
    reviewStatus: "unreviewed",
    ...overrides,
  };
}

/** Meters-domain scene whose conversion is EXACTLY makeRack() — the
 *  converter reads only data.cabinet.width/depth off the pseudo-template
 *  (frame outer dims), hence the narrow cast (bom-generator.test.ts
 *  makeRackScene precedent). */
function makeRackScene(): SceneData {
  const rackUnit: RackUnitSceneData = {
    frameId: "frame-ubc4",
    frameName: "EnerSys UBC-4 Rack",
    frameHeightM: 1.6,
    tierCount: 3,
    tierSpacingM: 0.35,
    tierDepthPositions: [1, 1, 1],
    unitsAlongLength: 8,
    tierDeckElevationsM: [0.1, 0.45, 0.8],
    perTierBatteryCounts: [8, 8, 4],
    batteryM: { width: 0.21, height: 0.175, depth: 0.26 },
    reviewStatus: "unreviewed",
  };
  const unit = (i: number): SceneData["cabinets"][number] => ({
    kind: "openRack",
    position: { x: i, y: 0, z: 0 },
    rotation: 0,
    data: { cabinet: { width: 1.9, depth: 0.6 } } as unknown as BatterySystemData,
    isCompliant: true,
    violations: [],
    rackId: `rack-${i}`,
    batteryCount: 10,
    rack: rackUnit,
  });
  return {
    room: { length: 5, width: 4, height: 3 },
    cabinets: [unit(0), unit(1)],
    roomAnalysis: {} as SceneData["roomAnalysis"],
    bestCandidateId: "c-1",
    rackConfig: {
      configId: "cfg-1",
      frameId: "frame-ubc4",
      frameName: "EnerSys UBC-4 Rack",
      tierCount: 3,
      racksNeeded: 2,
      rackCapacity: 30,
      floorLoadingKgM2: 640,
      seismicRating: "UBC Zone 4",
      frameWeightKg: 85,
      reviewStatus: "unreviewed",
    },
  };
}

describe("projectRack", () => {
  it("front view carries 22 rects, 3 deck polylines at real elevations, and frame extents (T1)", () => {
    const { front } = projectRack(makeRack());
    // 2 posts + 8 + 8 + 4 seated batteries.
    expect(front.rects).toHaveLength(22);
    // Deck lines span between the post inner faces (Sprint-2 plan P5).
    expect(front.polylines).toEqual([
      { points: [{ x: 60, y: 100 }, { x: 1840, y: 100 }] },
      { points: [{ x: 60, y: 450 }, { x: 1840, y: 450 }] },
      { points: [{ x: 60, y: 800 }, { x: 1840, y: 800 }] },
    ]);
    expect(front.extentsMm).toEqual({ x: 0, y: 0, w: 1900, h: 1600 });
  });

  it("seats batteries ON deck top surfaces with centered row spans (T2)", () => {
    const { front } = projectRack(makeRack());
    const batteries = front.rects.filter((r) => r.w === 210);
    const tier0 = batteries.filter((r) => r.y === 100);
    const tier2 = batteries.filter((r) => r.y === 800);
    expect(tier0).toHaveLength(8);
    expect(tier2).toHaveLength(4);
    expect(tier2.every((r) => r.y === 800)).toBe(true);
    expect(tier0[0].x).toBe(75); // (1900 − 1750) / 2
    expect(tier2[0].x).toBe(515); // (1900 − 870) / 2
  });

  it("clamps front-view seats to unitsAlongLength — no overdraw (T3)", () => {
    const { front } = projectRack(
      makeRack({ perTierBatteryCounts: [100, 0, 0] }),
    );
    // 2 posts + min(100, 8) seats; empty tiers draw nothing.
    expect(front.rects).toHaveLength(10);
  });

  it("side view draws the depth rows each tier actually occupies (T4)", () => {
    const { side } = projectRack(
      makeRack({
        tierDepthPositions: [2, 1, 1],
        perTierBatteryCounts: [10, 8, 4],
      }),
    );
    const batteries = side.rects.filter((r) => r.w === 260);
    // tier 0: ceil(10/8) = 2 occupied rows → (600 − 530)/2 = 35 and 35 + 270.
    expect(batteries.filter((r) => r.y === 100)).toEqual([
      { x: 35, y: 100, w: 260, h: 175 },
      { x: 305, y: 100, w: 260, h: 175 },
    ]);
    // tier 1: single occupied row → centered at (600 − 260)/2.
    expect(batteries.filter((r) => r.y === 450)).toEqual([
      { x: 170, y: 450, w: 260, h: 175 },
    ]);
  });

  it("vertical dimension chain covers every deck elevation and the frame height (T5)", () => {
    const { front } = projectRack(makeRack());
    const ys = new Set<number>();
    for (const d of front.dimLines) {
      if (d.axis === "vertical") {
        ys.add(d.from.y);
        ys.add(d.to.y);
      }
    }
    for (const v of [100, 450, 800, 1600]) expect(ys).toContain(v);
  });

  it("emits no zero-length DimLine when battery top coincides with frame height (T5 dedupe)", () => {
    // 975 = top deck 800 + battery 175 — collides with frameHeightMm; the
    // sortedUniqueTicks producer-side dedupe must absorb it in every view.
    const proj = projectRack(makeRack({ frameHeightMm: 975 }));
    for (const view of [proj.front, proj.side, proj.top]) {
      expect(view.dimLines.length).toBeGreaterThan(0);
      for (const d of view.dimLines) expect(d.valueMm).toBeGreaterThan(0);
    }
  });

  it("is deterministic — two identical calls produce deep-equal views (T7)", () => {
    const fixture = makeRack();
    expect(projectRack(fixture)).toEqual(projectRack(fixture));
    const scene = makeRackScene();
    expect(rackDrawingInputsFromScene(scene)).toEqual(
      rackDrawingInputsFromScene(scene),
    );
  });

  it("clamps top-view seats to configured rows × unitsAlongLength (P-a — Sprint-2 pin)", () => {
    // Deliberate Sprint-2 hardening: projectRack runs on WIRE data from
    // Sprint 4 and the §4.6 Zod schema bounds perTierBatteryCounts array
    // LENGTH, not element VALUES — this clamp guards the prepare route
    // against attacker-chosen rect counts. Do NOT "simplify" it away.
    const { top } = projectRack(
      makeRack({
        tierDepthPositions: [2, 1, 1],
        perTierBatteryCounts: [100, 0, 0],
      }),
    );
    // 1 frame outline + min(100, 2 × 8) seats.
    expect(top.rects).toHaveLength(17);
  });

  it("top view keys depth rows off CONFIGURED tier-0 rows; side view off OCCUPIED rows (P-b — Sprint-2 pin)", () => {
    // Pins the shipped, plan-deferred convention (Sprint-2 plan R1): the two
    // views only diverge in a degenerate under-filled tier 0, and both are
    // valid readings of the spec. Changing either side of this requires a
    // conscious spec/plan decision, not a drive-by fix.
    const proj = projectRack(
      makeRack({
        tierDepthPositions: [2, 1, 1],
        perTierBatteryCounts: [4, 0, 0],
      }),
    );
    // side: occupied rows = ceil(4/8) = 1 → one centered rect.
    expect(proj.side.rects.filter((r) => r.w === 260)).toEqual([
      { x: 170, y: 100, w: 260, h: 175 },
    ]);
    // top: configured rows0 = 2 → all four seats at the two-row FRONT
    // position y = 35, not the single-row centered 170.
    const seats = proj.top.rects.slice(1);
    expect(seats).toHaveLength(4);
    for (const r of seats) expect(r.y).toBe(35);
  });
});

describe("rackDrawingInputsFromScene", () => {
  it("converts the meters scene to exact integer mm with field passthrough (T6)", () => {
    // The converted payload IS the golden fixture — exact mm round-trip
    // (0.45 m → 450, Math.round absorbs float artifacts), rackCount from
    // cabinets.length, seismic/weight/loading/reviewStatus passthrough.
    expect(rackDrawingInputsFromScene(makeRackScene())).toEqual(makeRack());
  });

  it("returns null for cabinet-mode, rack-less, and empty scenes (T6 nulls)", () => {
    const scene = makeRackScene();
    expect(
      rackDrawingInputsFromScene({ ...scene, rackConfig: undefined }),
    ).toBeNull();
    expect(
      rackDrawingInputsFromScene({
        ...scene,
        cabinets: scene.cabinets.map((c) => ({ ...c, kind: "cabinet" as const, rack: undefined })),
      }),
    ).toBeNull();
    expect(rackDrawingInputsFromScene({ ...scene, cabinets: [] })).toBeNull();
  });
});
