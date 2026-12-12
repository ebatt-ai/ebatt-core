import { describe, it, expect } from "vitest";
import {
  WALL_MOUNTED_PROFILE_IDS, bridgeEquipmentElevationToScene, equipmentRackSceneData,
} from "../equipment-scene-bridge";
import { isChargerCabinet, selectRepresentativeCabinet } from "../representative-cabinet";
import type { PositionedCabinet, SceneData } from "../scene-types";
import type { LayoutCandidate } from "../../spatial/types";
import type { ClearanceViolation } from "../../spatial/clearance-validator";
import type { PowerComponentInput } from "../../components/types";
import type { EquipmentRackProfile, RackElevation, RackSlot } from "../../calculations/shared/ru-slotting-types";
import {
  EQUIPMENT_RACK_PROFILES, EQUIPMENT_RACK_PROFILE_IDS,
} from "../../calculations/shared/equipment-rack-profiles";
import type { RoomAnalysis } from "../../../../generated/types";
import fixture from "../../../__tests__/calculations/fixtures/ru-slotting/components.json";

// JSON widens literal unions (component_type, review_status): cast once here.
const ROWS = fixture as unknown as PowerComponentInput[];
const P = (id: string): EquipmentRackProfile => EQUIPMENT_RACK_PROFILES.find((p) => p.id === id) as EquipmentRackProfile;
const SUBRACK = "eltek-flatpack2-shelf-1u-4pos";
const roomAnalysis: RoomAnalysis = {
  aspectRatio: 1.33, totalArea: 48, usableArea: 40, recommendedArrangement: "LINEAR", maxBatteryCount: 20,
};
const room = { length: 8, width: 6, height: 3 };

/** G1-shaped slots (PRD Appendix B): meter RU 12, MCCB RU 10 (2U), sub-rack RU 9. */
const G1_SLOTS: RackSlot[] = [
  { startRu: 12, ruHeight: 1, componentId: "generic-meter-panel-1u", componentType: "meter_panel", label: "generic-meter-panel-1u", quantity: 1 },
  { startRu: 10, ruHeight: 2, componentId: "generic-mccb-panel-2u-125a", componentType: "mccb_panel", label: "generic-mccb-panel-2u-125a", quantity: 1 },
  { startRu: 9, ruHeight: 1, componentId: SUBRACK, componentType: "subrack", label: SUBRACK, quantity: 1, modulesFitted: 4 },
];

function makeElevation(profileId: string, slots: RackSlot[] = G1_SLOTS): RackElevation {
  return {
    id: "elevation-1", profileId, templateId: "compact-wall", slots, usedRu: 4, freeRu: 8,
    totalWeightKg: 21.5, totalHeatW: 340, moduleCount: 4, subrackCount: 1, rectifierKwInstalled: 8,
    scores: { heavyLow: 0.5, meterErgonomics: 0.9, contiguity: 1, headroom: 0.6, heatMargin: 0.4, composite: 0.7 },
    reviewStatus: "unreviewed", dataGaps: [],
  };
}

function makeCandidate(overrides?: Partial<LayoutCandidate>): LayoutCandidate {
  return {
    id: "layout-eq-1", arrangement: "LINEAR",
    positions: [{ x: 1, y: 1, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 }],
    rackCount: 1, requestedCount: 1, batteriesPerRow: 1,
    scores: { spaceUtilization: 0.1, accessibility: 1, compliance: 1, composite: 0.64 },
    effectiveRackWidth: 0.6, effectiveRackDepth: 0.45, violations: [], isValid: true,
    ...overrides,
  };
}

function bridge(profileId = "wall-12u-600", overrides?: Partial<LayoutCandidate>, slots?: RackSlot[]): SceneData {
  return bridgeEquipmentElevationToScene(
    makeCandidate(overrides), room, makeElevation(profileId, slots), P(profileId), ROWS, roomAnalysis,
  );
}

/** The equipmentRack member's payload; fails the test for any other kind. */
function elevationOf(u: PositionedCabinet): Extract<PositionedCabinet, { kind: "equipmentRack" }>["elevation"] {
  if (u.kind !== "equipmentRack") throw new Error(`expected equipmentRack, got ${u.kind}`);
  return u.elevation;
}

function violation(placementIndex: number): ClearanceViolation {
  return {
    type: "working_space", standard: "NEC-480", placementIndex, placementLabel: `rack-${placementIndex}`,
    requiredClearance: 0.9, actualClearance: 0.5, direction: "north", suggestion: "move",
  };
}

describe("equipment-scene-bridge (EBATT-593 Sprint 4)", () => {
  it("should bridge one elevation to exactly one equipmentRack unit and an equipmentRack summary", () => {
    const scene = bridge();
    expect(scene.cabinets).toHaveLength(1);
    const [unit] = scene.cabinets;
    expect(unit.kind).toBe("equipmentRack");
    expect(unit.batteryCount).toBe(0);
    expect(unit.rackId).toBe("rack-0");
    expect(scene.dcSystem).toBeUndefined();
    expect(scene.rackConfig).toBeUndefined();
    const e = makeElevation("wall-12u-600");
    expect(scene.equipmentRack).toEqual({
      elevationId: e.id, profileId: e.profileId, templateId: e.templateId, usedRu: e.usedRu, freeRu: e.freeRu,
      totalWeightKg: e.totalWeightKg, totalHeatW: e.totalHeatW, moduleCount: e.moduleCount,
      subrackCount: e.subrackCount, rectifierKwInstalled: e.rectifierKwInstalled,
      reviewStatus: e.reviewStatus, dataGaps: e.dataGaps,
    });
  });

  it("should map slots in order with sub-rack module data and catalogue depth, null when the row has none", () => {
    const { slots } = elevationOf(bridge().cabinets[0]);
    expect(slots.map((s) => s.startRu)).toEqual([12, 10, 9]);
    const sub = slots[2];
    expect(sub.modulesFitted).toBe(4);
    expect(sub.moduleSlots).toBe(4);
    expect(sub.modelNumber).toBe(SUBRACK);
    expect(sub.depthM).toBeCloseTo(0.35, 6);
    for (const s of slots.slice(0, 2)) {
      expect(s).not.toHaveProperty("modulesFitted");
      expect(s).not.toHaveProperty("moduleSlots");
    }
    const gap: RackSlot = { startRu: 1, ruHeight: 1, componentId: "test-dist-gaps-1u", componentType: "dc_distribution", label: "test-dist-gaps-1u", quantity: 1 };
    const withGap = elevationOf(bridge("wall-12u-600", undefined, [...G1_SLOTS, gap]).cabinets[0]);
    expect(withGap.slots[3].depthM).toBeNull();
  });

  it("should mount the wall profile at its plinth height with the body-only height", () => {
    const profile = P("wall-12u-600");
    const unit = bridge().cabinets[0];
    const el = elevationOf(unit);
    expect(el.wallMounted).toBe(true);
    expect(unit.position.y).toBeCloseTo(1.3, 9);
    expect(el.plinthM).toBeCloseTo(1.3, 9);
    expect(el.heightM).toBeCloseTo((profile.heightMm - 1300) / 1000, 9);
    expect(Math.abs(unit.data.cabinet.width - el.widthM)).toBeLessThanOrEqual(0.0005);
    expect(Math.abs(unit.data.cabinet.depth - el.depthM)).toBeLessThanOrEqual(0.0005);
    expect(Math.abs(unit.data.cabinet.height - el.heightM)).toBeLessThanOrEqual(0.0005);
  });

  it("should stand a floor profile on the floor at its full height", () => {
    const profile = P("floor-24u-600");
    const unit = bridge("floor-24u-600").cabinets[0];
    const el = elevationOf(unit);
    expect(el.wallMounted).toBe(false);
    expect(unit.position.y).toBe(0);
    expect(el.heightM).toBeCloseTo(profile.heightMm / 1000, 9);
  });

  it("should rotate a quarter turn only when the optimizer turned the slot", () => {
    expect(bridge("wall-12u-600", { effectiveRackWidth: 0.45, effectiveRackDepth: 0.6 }).cabinets[0].rotation)
      .toBe(Math.PI / 2);
    expect(bridge("wall-12u-600", { effectiveRackWidth: 0.6, effectiveRackDepth: 0.45 }).cabinets[0].rotation)
      .toBe(0);
  });

  it("should mark the unit non-compliant only for violations at its own placement index", () => {
    const unit = bridge("wall-12u-600", { violations: [violation(0), violation(5)], isValid: false }).cabinets[0];
    expect(unit.isCompliant).toBe(false);
    expect(unit.violations).toHaveLength(1);
    expect(bridge("wall-12u-600", { violations: [violation(5)] }).cabinets[0].isCompliant).toBe(true);
  });

  it("should throw RangeError on a missing row, a profile mismatch, an empty candidate or a sub-rack without module_slots", () => {
    const missing: RackSlot = { ...G1_SLOTS[0], componentId: "no-such-row" };
    expect(() => bridge("wall-12u-600", undefined, [missing])).toThrow(RangeError);
    expect(() => bridgeEquipmentElevationToScene(
      makeCandidate(), room, makeElevation("floor-24u-600"), P("wall-12u-600"), ROWS, roomAnalysis,
    )).toThrow(RangeError);
    expect(() => bridge("wall-12u-600", { positions: [] })).toThrow(RangeError);
    const rows = ROWS.map((r) => (r.id === SUBRACK ? { ...r, module_slots: null } : r));
    expect(() => bridgeEquipmentElevationToScene(
      makeCandidate(), room, makeElevation("wall-12u-600"), P("wall-12u-600"), rows, roomAnalysis,
    )).toThrow(RangeError);
  });

  it("should list only the wall profile as wall-mounted and treat the unit as a non-charger representative", () => {
    expect(WALL_MOUNTED_PROFILE_IDS).toEqual(["wall-12u-600"]);
    for (const id of WALL_MOUNTED_PROFILE_IDS) {
      expect(EQUIPMENT_RACK_PROFILE_IDS as readonly string[]).toContain(id);
    }
    const unit = bridge().cabinets[0];
    expect(isChargerCabinet(unit)).toBe(false);
    expect(selectRepresentativeCabinet([unit])).toBe(unit);
  });
});

describe("equipment-scene-bridge rectifierModule (EBATT-601 Sprint 1)", () => {
  const MODULE = "eltek-flatpack2-48-2000-he";
  const DERIVED = { moduleComponentId: MODULE, redundancy: "n+1" } as const;
  const bridgeWith = (elevation: RackElevation, derived?: { moduleComponentId: string; redundancy: "n+1" }): SceneData =>
    bridgeEquipmentElevationToScene(makeCandidate(), room, elevation, P("wall-12u-600"), ROWS, roomAnalysis, derived);

  it("should carry the derived module identity and redundancy and leave the other twelve fields unchanged", () => {
    const e = makeElevation("wall-12u-600");
    const { rectifierModule, ...rest } = bridgeWith(e, DERIVED).equipmentRack!;
    expect(rectifierModule).toEqual({
      componentId: MODULE, modelNumber: MODULE, name: MODULE, reviewStatus: "unreviewed", redundancy: "n+1",
    });
    expect(rest).toEqual({
      elevationId: e.id, profileId: e.profileId, templateId: e.templateId, usedRu: e.usedRu, freeRu: e.freeRu,
      totalWeightKg: e.totalWeightKg, totalHeatW: e.totalHeatW, moduleCount: e.moduleCount,
      subrackCount: e.subrackCount, rectifierKwInstalled: e.rectifierKwInstalled,
      reviewStatus: e.reviewStatus, dataGaps: e.dataGaps,
    });
  });

  it("should omit rectifierModule when no derived demand is given", () => {
    expect("rectifierModule" in bridgeWith(makeElevation("wall-12u-600")).equipmentRack!).toBe(false);
  });

  it("should omit rectifierModule when no module is fitted", () => {
    const e = { ...makeElevation("wall-12u-600"), moduleCount: 0, subrackCount: 0, rectifierKwInstalled: 0 };
    expect("rectifierModule" in bridgeWith(e, DERIVED).equipmentRack!).toBe(false);
  });

  it("should omit rectifierModule without throwing when the id is not a rectifier_module row", () => {
    for (const moduleComponentId of ["no-such-row", SUBRACK]) {
      const derived = { moduleComponentId, redundancy: "n+1" as const };
      expect(() => bridgeWith(makeElevation("wall-12u-600"), derived)).not.toThrow();
      expect("rectifierModule" in bridgeWith(makeElevation("wall-12u-600"), derived).equipmentRack!).toBe(false);
    }
  });
});

describe("equipment-scene-bridge moduleDepthM (EBATT-602 Sprint 1)", () => {
  const MODULE = "eltek-flatpack2-48-2000-he"; // fixture rectifier_module, depth_mm 327
  const slotsOf = (rows: PowerComponentInput[], derived?: { moduleComponentId: string; redundancy: "n+1" }) =>
    elevationOf(bridgeEquipmentElevationToScene(makeCandidate(), room, makeElevation("wall-12u-600"),
      P("wall-12u-600"), rows, roomAnalysis, derived).cabinets[0]).slots;

  it("should carry the derived module's depth on the sub-rack slot only", () => {
    const slots = slotsOf(ROWS, { moduleComponentId: MODULE, redundancy: "n+1" });
    expect(slots[2].moduleDepthM).toBeCloseTo(0.327, 9);
    expect(slots[0]).not.toHaveProperty("moduleDepthM");
    expect(slots[1]).not.toHaveProperty("moduleDepthM");
  });

  const nullDepthRows = ROWS.map((r) => (r.id === MODULE ? { ...r, depth_mm: null } : r));
  it.each([
    ["no derived demand", ROWS, undefined],
    ["an id with no row", ROWS, "no-such-row"],
    ["a sub-rack id (not a rectifier_module)", ROWS, SUBRACK],
    ["a module row with depth_mm null", nullDepthRows, MODULE],
  ] as const)("should omit moduleDepthM, never null, and not throw for %s", (_name, rows, moduleComponentId) => {
    const derived = moduleComponentId === undefined ? undefined : { moduleComponentId, redundancy: "n+1" as const };
    expect(() => slotsOf([...rows], derived)).not.toThrow();
    for (const s of slotsOf([...rows], derived)) expect(s).not.toHaveProperty("moduleDepthM");
  });

  it("should add no moduleDepthM key on the three-argument call the fixtures make", () => {
    const { slots } = equipmentRackSceneData(makeElevation("wall-12u-600"), P("wall-12u-600"), ROWS);
    for (const s of slots) expect(s).not.toHaveProperty("moduleDepthM");
  });
});
