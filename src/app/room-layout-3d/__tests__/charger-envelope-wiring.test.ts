/**
 * EBATT-405 Sprint 2 — applyChargerEnvelope unit tests (T1–T9 + immutability).
 *
 * Scenes are built with the REAL `bridgeCandidateToScene`, not hand-rolled
 * literals, so the battery-count invariant (T4) is asserted against the actual
 * distribution the production path produces — including the batteries the
 * bridge really does put in the charger slot.
 */
import { describe, it, expect } from "vitest";
import {
  applyChargerEnvelope,
  applyChargerRole,
  type ChargerEnvelopeInputs,
} from "../sector-wiring";
import type { ChargerEnvelope } from "../charger-envelope";
import { bridgeCandidateToScene, type SceneData } from "@/lib/3d/spatial-bridge";
import { computeMaxBatteries, type CabinetTemplate } from "@/lib/3d/cabinet-templates";
import type { LayoutCandidate, BatteryPosition } from "@/lib/spatial/types";
import type { RoomAnalysis } from "../../../../generated/types";

const roomAnalysis: RoomAnalysis = {
  aspectRatio: 1.33,
  totalArea: 48,
  usableArea: 40,
  recommendedArrangement: "LINEAR",
  maxBatteryCount: 200,
};

const room = { length: 8, width: 6, height: 3 };

/** Battery cabinet the cabinet-mode path clones for the charger slot today. */
const cabinetTemplate: CabinetTemplate = {
  name: "Floor Standing Test",
  type: "floor_standing",
  width: 800,
  height: 2000,
  depth: 600,
  wall_thickness: 2,
};

const battery = { width: 200, height: 200, depth: 200 };

/** 30 with the fixtures above — asserted below so a geometry change is loud. */
const MAX_PER_CABINET = computeMaxBatteries(cabinetTemplate, battery);

const envelope: ChargerEnvelope = {
  systemId: 12956,
  genericSystemId: "GEN-108V-750AH",
  heightMm: 2100,
  widthMm: 1800,
  depthMm: 600,
  description: "Floor-standing - IP 42-44",
  vendorDescription: "Eaton",
  reviewStatus: "unreviewed",
  dataVintage: "2019-2020",
  estimatedLandedCost: 40425,
  landedCostCurrency: "AUD",
  pick: { slot: "cheapest", chosen: false },
};

const inputs: ChargerEnvelopeInputs = { cabinetTemplate, battery };

function makeCandidate(positionCount: number): LayoutCandidate {
  const all: BatteryPosition[] = [
    { x: 1.5, y: 1.0, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 },
    { x: 3.0, y: 1.0, z: 0, rackId: "rack-1", rackIndex: 1, rowIndex: 0 },
    { x: 4.5, y: 1.0, z: 0, rackId: "rack-2", rackIndex: 2, rowIndex: 0 },
    { x: 6.0, y: 1.0, z: 0, rackId: "rack-3", rackIndex: 3, rowIndex: 0 },
  ];
  return {
    id: "layout-1",
    arrangement: "LINEAR",
    positions: all.slice(0, positionCount),
    rackCount: positionCount,
    requestedCount: positionCount,
    batteriesPerRow: positionCount,
    scores: {
      spaceUtilization: 0.6,
      accessibility: 0.8,
      compliance: 1.0,
      composite: 0.78,
    },
    effectiveRackWidth: 0.8,
    effectiveRackDepth: 0.6,
    violations: [],
    isValid: true,
  };
}

/** Cabinet-mode scene as production builds it: N+1 slots, charger tagged. */
function makeScene(positionCount: number, batteryCount: number): SceneData {
  return applyChargerRole(
    bridgeCandidateToScene(
      makeCandidate(positionCount),
      room,
      battery,
      batteryCount,
      roomAnalysis,
      cabinetTemplate,
    ),
    true,
  );
}

const totalBatteries = (scene: SceneData): number =>
  scene.cabinets.reduce((sum, c) => sum + c.batteryCount, 0);

describe("applyChargerEnvelope (EBATT-405 Sprint 2)", () => {
  it("fixture sanity: the bridge really does put batteries in the charger slot", () => {
    expect(MAX_PER_CABINET).toBe(30);
    const scene = makeScene(4, 40);
    // The premise the whole redistribution exists to handle.
    expect(scene.cabinets[0].kind).toBe("chargerCabinet");
    expect(scene.cabinets[0].batteryCount).toBeGreaterThan(0);
  });

  // T1
  it("should replace cabinets[0].data with a true-dims layout and zero its battery count", () => {
    const result = applyChargerEnvelope(makeScene(4, 40), envelope, inputs);
    const charger = result.cabinets[0];
    expect(charger.batteryCount).toBe(0);
    expect(charger.data.cabinet.width).toBeCloseTo(1.8, 9);
    expect(charger.data.cabinet.height).toBeCloseTo(2.1, 9);
    expect(charger.data.cabinet.depth).toBeCloseTo(0.6, 9);
    expect(charger.data.cabinet.cabinet_type).toBe("Floor-standing - IP 42-44");
    // Still tagged as the charger so SpatialCabinet keeps CHG-1 styling.
    expect(charger.kind).toBe("chargerCabinet");
  });

  // T2
  it("should be identity when the envelope is null (no accepted DC system)", () => {
    const scene = makeScene(4, 40);
    const result = applyChargerEnvelope(scene, null, inputs);
    expect(result).toBe(scene);
    expect(result.chargerEnvelope).toBeUndefined();
  });

  // T3
  it("should be identity when no cabinet is a chargerCabinet", () => {
    const scene = bridgeCandidateToScene(
      makeCandidate(4),
      room,
      battery,
      40,
      roomAnalysis,
      cabinetTemplate,
    );
    const result = applyChargerEnvelope(scene, envelope, inputs);
    expect(result).toBe(scene);
    expect(result.chargerEnvelope).toBeUndefined();
  });

  // T4 — the load-bearing invariant. Replaces the spec's battery-role-only
  // assertion, which excludes cabinets[0] from both sides and so cannot
  // detect the very loss it purports to guard.
  it("should preserve the TOTAL battery count across all cabinets while emptying the charger", () => {
    const scene = makeScene(4, 40);
    const before = totalBatteries(scene);
    expect(before).toBe(40);

    const result = applyChargerEnvelope(scene, envelope, inputs);

    expect(totalBatteries(result)).toBe(before);
    expect(result.cabinets[0].batteryCount).toBe(0);
    expect(result.batteryOverflow).toBeUndefined();
  });

  it("should preserve the total for several bank sizes", () => {
    for (const [positions, count] of [
      [2, 7],
      [3, 31],
      [4, 40],
      [4, 90],
      [5, 12],
    ] as const) {
      const scene = makeScene(positions, count);
      const result = applyChargerEnvelope(scene, envelope, inputs);
      const shortfall = result.batteryOverflow?.shortfall ?? 0;
      const beforeShortfall = scene.batteryOverflow?.shortfall ?? 0;
      // Nothing vanishes: every battery is either still placed or reported.
      expect(totalBatteries(result) + shortfall).toBe(
        totalBatteries(scene) + beforeShortfall,
      );
      expect(result.cabinets[0].batteryCount).toBe(0);
    }
  });

  // T4b — spec §3 step 4: "battery counts across the remaining cabinets are
  // unchanged relative to the same generate without the charger". Asserted
  // against the real without-charger scene, not a hand-written expectation.
  it("should land the receiving cabinets on the without-charger baseline distribution", () => {
    for (const [positions, count] of [
      [2, 7],
      [3, 31],
      [3, 40],
      [4, 40],
      [4, 90],
      [2, 60],
    ] as const) {
      const withCharger = applyChargerEnvelope(
        makeScene(positions, count),
        envelope,
        inputs,
      );
      // The same generate with the charger unticked: one fewer slot, same bank.
      const baseline = bridgeCandidateToScene(
        makeCandidate(positions - 1),
        room,
        battery,
        count,
        roomAnalysis,
        cabinetTemplate,
      );
      expect(withCharger.cabinets.slice(1).map((c) => c.batteryCount)).toEqual(
        baseline.cabinets.map((c) => c.batteryCount),
      );
      expect(withCharger.cabinets[0].batteryCount).toBe(0);
    }
  });

  it("should split 40 batteries evenly across 2 receivers, not cram the first", () => {
    // The regression this test exists for: a greedy ascending fill produces
    // [0,27,13] here — cabinet 1 crammed to 27 of its 30 capacity, cabinet 2
    // left at 13. The even split lands on the [20,20] baseline.
    const result = applyChargerEnvelope(makeScene(3, 40), envelope, inputs);
    expect(result.cabinets.map((c) => c.batteryCount)).toEqual([0, 20, 20]);
  });

  // T5
  it("should never exceed maxPerCabinet on any receiving cabinet", () => {
    const result = applyChargerEnvelope(makeScene(4, 90), envelope, inputs);
    for (const cab of result.cabinets) {
      expect(cab.batteryCount).toBeLessThanOrEqual(MAX_PER_CABINET);
    }
  });

  // T6
  it("should preserve position, rotation, rackId and violations for every cabinet", () => {
    const scene = makeScene(4, 40);
    const result = applyChargerEnvelope(scene, envelope, inputs);
    expect(result.cabinets).toHaveLength(scene.cabinets.length);
    result.cabinets.forEach((cab, i) => {
      const src = scene.cabinets[i];
      expect(cab.position).toEqual(src.position);
      expect(cab.rotation).toBe(src.rotation);
      expect(cab.rackId).toBe(src.rackId);
      expect(cab.violations).toBe(src.violations);
      expect(cab.isCompliant).toBe(src.isCompliant);
    });
  });

  // T7
  it("should populate chargerEnvelope and carry reviewStatus/dataVintage verbatim", () => {
    const result = applyChargerEnvelope(makeScene(4, 40), envelope, inputs);
    expect(result.chargerEnvelope).toEqual({
      systemId: 12956,
      genericSystemId: "GEN-108V-750AH",
      description: "Floor-standing - IP 42-44",
      vendorDescription: "Eaton",
      heightMm: 2100,
      widthMm: 1800,
      depthMm: 600,
      reviewStatus: "unreviewed",
      dataVintage: "2019-2020",
      estimatedLandedCost: 40425,
      landedCostCurrency: "AUD",
      pick: { slot: "cheapest", chosen: false },
      priceIndicative: true,
    });
    // Never upgraded — the catalog is unreviewed and must say so.
    expect(result.chargerEnvelope?.reviewStatus).toBe("unreviewed");
    // dcSystem must stay absent: it is a BOM-destructive early return.
    expect(result.dcSystem).toBeUndefined();
  });

  it("should carry a null landed cost through without inventing a price", () => {
    const result = applyChargerEnvelope(
      makeScene(4, 40),
      { ...envelope, estimatedLandedCost: null, landedCostCurrency: null },
      inputs,
    );
    expect(result.chargerEnvelope?.estimatedLandedCost).toBeNull();
    expect(result.chargerEnvelope?.landedCostCurrency).toBeNull();
  });

  // T8
  it("should report the residual in batteryOverflow.shortfall when capacity is insufficient", () => {
    // 2 slots × 30 = 60 placed, so emptying the charger leaves 30 homeless.
    const scene = makeScene(2, 60);
    expect(totalBatteries(scene)).toBe(60);
    expect(scene.batteryOverflow).toBeUndefined();

    const result = applyChargerEnvelope(scene, envelope, inputs);

    expect(result.cabinets[0].batteryCount).toBe(0);
    expect(totalBatteries(result)).toBe(30);
    expect(result.batteryOverflow).toEqual({
      requested: 60,
      placed: 30,
      shortfall: 30,
      maxPerCabinet: MAX_PER_CABINET,
    });
    // requested === placed + shortfall: nothing lost, everything accounted.
    expect(result.batteryOverflow!.placed + result.batteryOverflow!.shortfall).toBe(
      result.batteryOverflow!.requested,
    );
  });

  it("should extend a pre-existing overflow rather than overwrite it", () => {
    // 2 slots × 30 = 60 capacity, 75 requested → the bridge already reports 15.
    const scene = makeScene(2, 75);
    expect(scene.batteryOverflow?.shortfall).toBe(15);

    const result = applyChargerEnvelope(scene, envelope, inputs);

    expect(result.batteryOverflow).toEqual({
      requested: 75,
      placed: 30,
      shortfall: 45,
      maxPerCabinet: MAX_PER_CABINET,
    });
  });

  // T9
  it("should be identity for a degenerate single-cabinet charger-only scene", () => {
    const scene = makeScene(1, 10);
    expect(scene.cabinets).toHaveLength(1);
    const result = applyChargerEnvelope(scene, envelope, inputs);
    // Keeping the clone beats destroying the bank; no vendor copy is attached,
    // so claim↔effect parity holds.
    expect(result).toBe(scene);
    expect(result.chargerEnvelope).toBeUndefined();
  });

  it("should not mutate the input scene, its cabinets array, or any cabinet", () => {
    const scene = makeScene(4, 40);
    const countsBefore = scene.cabinets.map((c) => c.batteryCount);
    const cabinetsRef = scene.cabinets;
    const slotZeroData = scene.cabinets[0].data;

    const result = applyChargerEnvelope(scene, envelope, inputs);

    expect(scene.cabinets).toBe(cabinetsRef);
    expect(scene.cabinets.map((c) => c.batteryCount)).toEqual(countsBefore);
    expect(scene.cabinets[0].data).toBe(slotZeroData);
    expect(scene.chargerEnvelope).toBeUndefined();
    expect(result).not.toBe(scene);
    expect(result.cabinets).not.toBe(cabinetsRef);
  });

  it("should not rebuild a cabinet whose battery count did not change", () => {
    // 3 slots at capacity → [30,30,30]; the receivers are already full, so the
    // even split leaves both at 30 and only slot 0 may be rebuilt. (Which
    // cabinets keep their count is a property of the distribution, not of the
    // fill order — the immutability guarantee itself is covered above.)
    const scene = makeScene(3, 90);
    expect(scene.cabinets.map((c) => c.batteryCount)).toEqual([30, 30, 30]);

    const result = applyChargerEnvelope(scene, envelope, inputs);

    expect(result.cabinets[1]).toBe(scene.cabinets[1]);
    expect(result.cabinets[2]).toBe(scene.cabinets[2]);
    expect(result.cabinets[0]).not.toBe(scene.cabinets[0]);
  });

  // Counterpart to the skip test above: that fixture is capacity-saturated, so
  // no receiver's count moves and only the `newCounts[i] === cab.batteryCount`
  // early return is exercised. This one moves a receiver, so it is the only
  // guard on the recompute branch — without it, deleting the `data:` line from
  // sector-wiring.ts leaves the suite green while shipping a cabinet that
  // reports 14 batteries and renders 10.
  it("should recompute the layout data of a receiving cabinet whose count changed", () => {
    const scene = makeScene(4, 40);
    expect(scene.cabinets.map((c) => c.batteryCount)).toEqual([10, 10, 10, 10]);

    const result = applyChargerEnvelope(scene, envelope, inputs);

    // 40 over 3 receivers → cabinet 1 goes 10 → 14 and must be rebuilt.
    expect(result.cabinets.map((c) => c.batteryCount)).toEqual([0, 14, 13, 13]);
    expect(result.cabinets[1]).not.toBe(scene.cabinets[1]);
    expect(result.cabinets[1].data).not.toBe(scene.cabinets[1].data);
    // `blocks_per_cabinet` is min(geometricCapacity, count), so it tracks the
    // new count: a stale `data` carried through the spread reads 10, not 14.
    expect(scene.cabinets[1].data.layout.blocks_per_cabinet).toBe(10);
    expect(result.cabinets[1].data.layout.blocks_per_cabinet).toBe(14);
  });
});
