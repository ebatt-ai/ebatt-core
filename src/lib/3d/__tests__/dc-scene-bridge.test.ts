import { describe, it, expect } from "vitest";
import { bridgeDcCandidateToScene } from "../dc-scene-bridge";
import { bridgeCandidateToScene } from "../spatial-bridge";
import type { PositionedCabinet } from "../scene-types";
import type { LayoutCandidate, BatteryPosition } from "../../spatial/types";
import type { DcRecommendedSystemPayload } from "../../dc-systems/types";
import type { RoomAnalysis } from "../../../../generated/types";

const mockRoomAnalysis: RoomAnalysis = {
  aspectRatio: 1.33,
  totalArea: 48,
  usableArea: 40,
  recommendedArrangement: "LINEAR",
  maxBatteryCount: 20,
};

/** Row-12956 payload literal (migration 0064): charger 2100/1800/600 H/W/D,
 *  battery enclosure 2100/1200/600. dataVintage "2019-2020" — ASCII hyphen
 *  (the EBATT-305 encoding pin, D5). Decoration fields plausible literals. */
const rec12956: DcRecommendedSystemPayload = {
  system: {
    id: 12956, batteryVoltage: 108, chargerAmps: 198,
    batteryCapacityAmpHours: 750,
    chargerEnclosureHeightMm: 2100, chargerEnclosureWidthMm: 1800,
    chargerEnclosureDepthMm: 600,
    chargerEnclosureDescription: "Floor-standing - IP 42-44",
    batteryEnclosureHeightMm: 2100, batteryEnclosureWidthMm: 1200,
    batteryEnclosureDepthMm: 600,
    batteryEnclosureDescription: "Floor-standing - IP42-44",
    chargerInputSupply: 3, chargerInputMcbPolesCount: 3,
    chargerInputMcbPolesRating: 40,
    vendorDescription: "Eaton", countryOfOrigin: "Australia",
    originLatitudeDeg: -33.92101, originLongitudeDeg: 151.184037,
    totalPrice: 38500, currencyType: "AUD",
  },
  surplusChargingCapacity: 0.12,
  surplusBatteryCapacity: 0.08,
  typicalHeatLoadW: 1234,
  footprintSqMm: 1_800_000,
  genericSystemId: "GEN-108V-750AH",
  landedCostCurrencyConversion: 1,
  deliveryCostFactor: 1.05,
  estimatedLandedCost: 40425,
  landedCostCurrency: "AUD",
  reviewStatus: "unreviewed",
  dataVintage: "2019-2020",
  priceIndicative: true,
};

/** The 207-row "No battery cabinet" case: 0×0×0 battery enclosure (§2.5). */
const recNoBattery: DcRecommendedSystemPayload = {
  ...rec12956,
  system: {
    ...rec12956.system,
    batteryEnclosureHeightMm: 0,
    batteryEnclosureWidthMm: 0,
    batteryEnclosureDepthMm: 0,
    batteryEnclosureDescription: "",
  },
};

/** A8: an explicit clock, never the wall clock. The 2019-2020 pick is aged by it. */
const NOW = new Date("2026-11-14T00:00:00Z");

/** A current-vintage twin of rec12956 ("2026" under the A8 clock). */
const recFresh: DcRecommendedSystemPayload = { ...rec12956, dataVintage: "2026" };

/** Candidate with conservative slots (1.8 × 0.6 m — the charger-width slot,
 *  non-rotated: effectiveRackWidth === slot width). */
function makeCandidate(
  positionCount: number,
  overrides?: Partial<LayoutCandidate>,
): LayoutCandidate {
  const all: BatteryPosition[] = [
    { x: 1.5, y: 1.0, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 },
    { x: 4.5, y: 1.0, z: 0, rackId: "rack-1", rackIndex: 1, rowIndex: 0 },
    { x: 1.5, y: 3.5, z: 0, rackId: "rack-2", rackIndex: 2, rowIndex: 1 },
  ];
  return {
    id: "layout-dc-1",
    arrangement: "LINEAR",
    positions: all.slice(0, positionCount),
    rackCount: positionCount,
    requestedCount: positionCount,
    batteriesPerRow: 2,
    scores: {
      spaceUtilization: 0.6, accessibility: 0.8, compliance: 1.0,
      composite: 0.78,
    },
    effectiveRackWidth: 1.8,
    effectiveRackDepth: 0.6,
    violations: [],
    isValid: true,
    ...overrides,
  };
}

const room = { length: 8, width: 6, height: 3 };

/** ADR-024: `role` exists only on the dcEnclosure member of the unit union. */
function dcRole(u: PositionedCabinet): "charger" | "battery" | undefined {
  return u.kind === "dcEnclosure" ? u.role : undefined;
}

describe("dc-scene-bridge (EBATT-306 Sprint 2)", () => {
  it("should bridge a two-enclosure rec to charger + battery cabinets at true dims with zero batteries", () => {
    const scene = bridgeDcCandidateToScene(
      makeCandidate(2), room, rec12956, mockRoomAnalysis,
    );
    expect(scene.cabinets).toHaveLength(2);
    const [charger, battery] = scene.cabinets;
    expect(charger.kind).toBe("dcEnclosure");
    expect(dcRole(charger)).toBe("charger");
    expect(charger.data.cabinet.width).toBeCloseTo(1.8, 9);
    expect(charger.data.cabinet.height).toBeCloseTo(2.1, 9);
    expect(charger.data.cabinet.depth).toBeCloseTo(0.6, 9);
    expect(charger.data.cabinet.cabinet_type).toBe("Floor-standing - IP 42-44");
    // DC_ENCLOSURE_WALL_MM (2 mm) survives processing (no legacy 0-adjust).
    expect(charger.data.cabinet.wall_thickness).toBeCloseTo(0.002, 9);
    expect(battery.kind).toBe("dcEnclosure");
    expect(dcRole(battery)).toBe("battery");
    expect(battery.data.cabinet.width).toBeCloseTo(1.2, 9);
    expect(battery.data.cabinet.height).toBeCloseTo(2.1, 9);
    expect(battery.data.cabinet.depth).toBeCloseTo(0.6, 9);
    expect(battery.data.cabinet.cabinet_type).toBe("Floor-standing - IP42-44");
    expect(charger.batteryCount).toBe(0);
    expect(battery.batteryCount).toBe(0);
  });

  it("should degrade the 0×0×0 battery-enclosure case to a single charger cabinet", () => {
    const scene = bridgeDcCandidateToScene(
      makeCandidate(2), room, recNoBattery, mockRoomAnalysis,
    );
    expect(scene.cabinets).toHaveLength(1);
    expect(scene.cabinets[0].kind).toBe("dcEnclosure");
    expect(dcRole(scene.cabinets[0])).toBe("charger");
    expect(scene.dcSystem?.enclosures).toHaveLength(1);
    expect(scene.dcSystem?.enclosures[0].role).toBe("charger");
  });

  it("should carry the dcSystem summary verbatim from the payload, withholding an aged price (EBATT-709)", () => {
    const scene = bridgeDcCandidateToScene(
      makeCandidate(2), room, rec12956, mockRoomAnalysis, undefined, NOW,
    );
    expect(scene.dcSystem).toBeDefined();
    const dc = scene.dcSystem!;
    expect(dc.systemId).toBe(12956);
    expect(dc.genericSystemId).toBe("GEN-108V-750AH");
    expect(dc.vendorDescription).toBe("Eaton");
    expect(dc.estimatedLandedCost).toBeNull();
    expect(dc.landedCostCurrency).toBeNull();
    expect(dc.typicalHeatLoadW).toBe(1234);
    expect(dc.reviewStatus).toBe("unreviewed");
    expect(dc.dataVintage).toBe("2019-2020");
    expect(dc.priceIndicative).toBe(true);
    expect(dc.enclosures).toHaveLength(2);
  });

  it("should keep the price of a current-vintage pick at the same clock (EBATT-709 A2)", () => {
    const scene = bridgeDcCandidateToScene(
      makeCandidate(2), room, recFresh, mockRoomAnalysis, undefined, NOW,
    );
    const dc = scene.dcSystem!;
    expect(dc.estimatedLandedCost).toBe(40425);
    expect(dc.landedCostCurrency).toBe("AUD");
    expect(dc.dataVintage).toBe("2026");
  });

  it("should ignore extra positions beyond the enclosure count", () => {
    const scene = bridgeDcCandidateToScene(
      makeCandidate(3), room, rec12956, mockRoomAnalysis,
    );
    expect(scene.cabinets).toHaveLength(2);
    expect(scene.bestCandidateId).toBe("layout-dc-1");
  });

  it("should group violations by placementIndex onto the matching cabinet only", () => {
    const violation = {
      type: "working_space" as const,
      standard: "IEEE-484" as const,
      placementIndex: 1,
      placementLabel: "rack-1",
      requiredClearance: 0.914,
      actualClearance: 0.5,
      direction: "north" as const,
      suggestion: "Increase clearance",
    };
    const scene = bridgeDcCandidateToScene(
      makeCandidate(2, { violations: [violation], isValid: false }),
      room, rec12956, mockRoomAnalysis,
    );
    expect(scene.cabinets[0].isCompliant).toBe(true);
    expect(scene.cabinets[0].violations).toEqual([]);
    expect(scene.cabinets[1].isCompliant).toBe(false);
    expect(scene.cabinets[1].violations).toEqual([violation]);
  });

  it("should map corner-origin positions to center-origin three.js coords byte-equal to bridgeCandidateToScene", () => {
    const candidate = makeCandidate(2);
    const dcScene = bridgeDcCandidateToScene(
      candidate, room, rec12956, mockRoomAnalysis,
    );
    // Cabinet path sees the same operand: the conservative slot in mm.
    const cabinetScene = bridgeCandidateToScene(
      candidate, room, { width: 1800, height: 2100, depth: 600 }, 2,
      mockRoomAnalysis,
    );
    expect(dcScene.cabinets).toHaveLength(cabinetScene.cabinets.length);
    for (let i = 0; i < dcScene.cabinets.length; i++) {
      expect(dcScene.cabinets[i].position).toEqual(
        cabinetScene.cabinets[i].position,
      );
      expect(dcScene.cabinets[i].rotation).toBe(
        cabinetScene.cabinets[i].rotation,
      );
    }
    // (x + w/2 − L/2, 0, y + d/2 − W/2), explicitly.
    for (const [i, [x, z]] of [[-1.6, -1.7], [1.4, -1.7]].entries()) {
      const p = dcScene.cabinets[i].position;
      expect(p.x).toBeCloseTo(x, 9);
      expect(p.y).toBe(0);
      expect(p.z).toBeCloseTo(z, 9);
    }
  });
});
