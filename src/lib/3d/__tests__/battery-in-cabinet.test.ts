import { describe, it, expect } from "vitest";
import { blocksPerShelf, tierPitch, DEFAULT_CLEARANCES } from "../cabinet-templates";
import {
  batteryZoneHeightMm, fitBatteriesBelowEquipment, inCabinetCapacity, vrlaH2Note, withBatteriesInCabinet,
  VENTED_IN_CABINET_WARNING, type InCabinetBattery, type InCabinetFitInput,
} from "../battery-in-cabinet";
import { bridgeEquipmentElevationToScene } from "../equipment-scene-bridge";
import type { EquipmentRackSceneData, PositionedCabinet, SceneData } from "../scene-types";
import type { LayoutCandidate } from "../../spatial/types";
import type { PowerComponentInput } from "../../components/types";
import type { RackElevation } from "../../calculations/shared/ru-slotting-types";
import type { RoomAnalysis } from "../../../../generated/types";
import fixture from "../../../__tests__/calculations/fixtures/ru-slotting/components.json";
import { EQUIPMENT_RACK_PROFILES } from "@/lib/calculations/shared/equipment-rack-profiles";

const F42 = EQUIPMENT_RACK_PROFILES.find((p) => p.id === "floor-42u-800")!;
const W12 = EQUIPMENT_RACK_PROFILES.find((p) => p.id === "wall-12u-600")!;
const BLOCK: InCabinetBattery = { widthMm: 173, depthMm: 330, heightMm: 220, weightKg: 30 };
/** Equals CLEARANCE_PRESETS.data_centre (src/app/room-layout-3d/DesignFormPanel.tsx:41), plus
 *  DEFAULT_CLEARANCES.between_cabinets; a literal so a src/lib test does not import a client component. */
const DC_CLEARANCES: typeof DEFAULT_CLEARANCES = {
  rear: 50, side: 50, above_terminals: 300, between_blocks: 15, shelf_thickness: 10, between_cabinets: 10,
};

describe("blocksPerShelf / tierPitch", () => {
  it("should fit whole blocks across and deep with the gap between neighbours", () => {
    expect(blocksPerShelf(400, 575, { width: 173, depth: 330 }, 10)).toEqual({ across: 2, deep: 1 });
  });

  it("should give zero across for a zero-width block", () => {
    expect(blocksPerShelf(400, 575, { width: 0, depth: 330 }, 10).across).toBe(0);
  });

  it("should add terminal clearance and shelf plate to the block height", () => {
    expect(tierPitch(220, DEFAULT_CLEARANCES)).toBe(410);
  });
});

describe("batteryZoneHeightMm (rule 1)", () => {
  it("should measure the zone up to the underside of the lowest occupied RU", () => {
    expect(batteryZoneHeightMm(42, [42])).toBeCloseTo(1822.45, 6);
    expect(batteryZoneHeightMm(42, [42, 41])).toBeCloseTo(1778, 6);
  });

  it("should leave the whole RU zone for an empty elevation", () => {
    expect(batteryZoneHeightMm(42, [])).toBeCloseTo(1866.9, 6);
  });
});

describe("inCabinetCapacity (rules 2-5)", () => {
  it("should stack 4 tiers at 180 mm and 3 at 300 mm, keeping above_terminals clear over the top block", () => {
    const def = inCabinetCapacity(F42, [42], 0, BLOCK, DEFAULT_CLEARANCES);
    const dc = inCabinetCapacity(F42, [42], 0, BLOCK, DC_CLEARANCES);
    expect([def.tierPitchMm, def.tiersMax]).toEqual([410, 4]);
    expect([dc.tierPitchMm, dc.tiersMax]).toEqual([530, 3]);
    expect(dc.tiersMax).toBeLessThanOrEqual(def.tiersMax);
    for (const [r, c] of [[def, DEFAULT_CLEARANCES], [dc, DC_CLEARANCES]] as const) {
      const clearAbove = r.zoneHeightMm - (r.tiersMax - 1) * r.tierPitchMm - c.shelf_thickness - BLOCK.heightMm;
      expect(clearAbove).toBeGreaterThanOrEqual(c.above_terminals);
    }
  });

  it("should fit 2 x 1 blocks per tier and 8 in total on the 42U floor cabinet, bound by height", () => {
    const r = inCabinetCapacity(F42, [42], 0, BLOCK, DEFAULT_CLEARANCES);
    expect(r).toMatchObject({ blocksAcross: 2, blocksDeep: 1, perTierMax: 2, capacity: 8, bindingLimit: "height", dataGaps: [] });
  });

  it("should report shelf-plan when the block is deeper than the wall cabinet's usable shelf depth", () => {
    for (const occupied of [[12], []]) {
      const r = inCabinetCapacity(W12, occupied, 0, BLOCK, DEFAULT_CLEARANCES);
      expect(r.tiersMax).toBeGreaterThanOrEqual(1);
      expect(r).toMatchObject({ blocksDeep: 0, capacity: 0, bindingLimit: "shelf-plan" });
    }
  });

  it("should report height when no whole tier fits below the equipment", () => {
    const r = inCabinetCapacity(F42, [1], 0, BLOCK, DEFAULT_CLEARANCES);
    expect(r).toMatchObject({ tiersMax: 0, capacity: 0, bindingLimit: "height" });
  });

  it("should cap blocks per tier by the shelf rating", () => {
    expect(inCabinetCapacity(F42, [42], 0, { ...BLOCK, weightKg: 60 }, DEFAULT_CLEARANCES))
      .toMatchObject({ perTierMax: 1, capacity: 4, bindingLimit: "shelf-load" });
    expect(inCabinetCapacity(F42, [42], 0, { ...BLOCK, weightKg: 101 }, DEFAULT_CLEARANCES))
      .toMatchObject({ perTierMax: 0, capacity: 0, bindingLimit: "shelf-load" });
  });

  it("should cap the count by the cabinet load left after the equipment", () => {
    expect(inCabinetCapacity(F42, [42], 550, BLOCK, DEFAULT_CLEARANCES))
      .toMatchObject({ capacity: 1, bindingLimit: "cabinet-load" });
  });

  it("should give zero, not a negative count, when the equipment already exceeds the cabinet load", () => {
    expect(inCabinetCapacity(F42, [42], 700, BLOCK, DEFAULT_CLEARANCES))
      .toMatchObject({ capacity: 0, bindingLimit: "cabinet-load" });
  });

  it("should apply geometry only and flag a data gap when the battery weight is unknown", () => {
    expect(inCabinetCapacity(F42, [42], 0, { ...BLOCK, weightKg: null }, DEFAULT_CLEARANCES))
      .toMatchObject({ perTierMax: 2, capacity: 8, dataGaps: ["battery-weight"] });
  });

  it("should fit 1 x 1 blocks per tier and 3 in total with data-centre clearances", () => {
    expect(inCabinetCapacity(F42, [42], 0, BLOCK, DC_CLEARANCES))
      .toMatchObject({ blocksAcross: 1, blocksDeep: 1, capacity: 3, bindingLimit: "height" });
  });
});

// Cases 10-20: F42, one 1U slot at RU 42, BLOCK (VRLA), DEFAULT_CLEARANCES unless stated.
const fitInput = (o: Partial<InCabinetFitInput> = {}): InCabinetFitInput => ({
  profile: F42, occupiedStartRus: [42], equipmentWeightKg: 0, battery: BLOCK,
  clearances: DEFAULT_CLEARANCES, required: 4, stringSize: 4, stringSizeSource: "voltage",
  chemistry: "VRLA", ...o,
});

describe("fitBatteriesBelowEquipment (rules 6 and 8)", () => {
  it("should put every required block in the cabinet when one whole string fits", () => {
    expect(fitBatteriesBelowEquipment(fitInput())).toMatchObject({
      count: 4, perTier: [2, 2], limitingFactor: "none", stringIntegrity: "whole-strings", overflow: 0,
      notes: [vrlaH2Note(4)], stringSizeSource: "voltage",
    });
  });

  it("should fill the space and split the one string when a full string does not fit (BUGFIX-1655)", () => {
    const r = fitBatteriesBelowEquipment(fitInput({ clearances: DC_CLEARANCES }));
    expect(r).toMatchObject({
      capacity: 3, count: 3, perTier: [1, 1, 1], stringIntegrity: "split-string", splitBlocks: 3,
      limitingFactor: "height", overflow: 1, notes: [vrlaH2Note(3)],
    });
    expect(r.clearAboveMm).toBeCloseTo(532.45, 6);
  });

  it("should place none and flag the string only when there is no space at all", () => {
    const r = fitBatteriesBelowEquipment(fitInput({ battery: { ...BLOCK, widthMm: 420 } }));
    expect(r).toMatchObject({
      capacity: 0, count: 0, perTier: [], stringIntegrity: "string-does-not-fit", splitBlocks: 0,
      limitingFactor: "shelf-plan", overflow: 4, notes: [],
    });
    expect(r.clearAboveMm).toBeCloseTo(1822.45, 6);
  });

  it("should keep whole strings only and overflow the rest when two of three strings fit", () => {
    expect(fitBatteriesBelowEquipment(fitInput({ required: 12 }))).toMatchObject({
      count: 8, perTier: [2, 2, 2, 2], overflow: 4, stringIntegrity: "whole-strings", limitingFactor: "height",
    });
  });

  it("should treat a non-dividing string size as one string and attribute it to the total", () => {
    expect(fitBatteriesBelowEquipment(fitInput({ required: 10 }))).toMatchObject({
      count: 8, stringSize: 10, stringIntegrity: "split-string", splitBlocks: 8, overflow: 2, stringSizeSource: "total",
    });
  });

  it("should pass a total-derived string size through unchanged", () => {
    expect(fitBatteriesBelowEquipment(fitInput({ stringSizeSource: "total" })))
      .toMatchObject({ count: 4, stringSize: 4, stringSizeSource: "total" });
  });

  it("should fill tiers front row first and leave a partial last tier", () => {
    expect(fitBatteriesBelowEquipment(fitInput({ battery: { ...BLOCK, widthMm: 120 } })))
      .toMatchObject({ perTierMax: 3, count: 4, perTier: [3, 1] });
  });

  it("should report shelf-load when the shelf rating limits the count", () => {
    expect(fitBatteriesBelowEquipment(fitInput({ battery: { ...BLOCK, weightKg: 60 }, required: 6, stringSize: 2 })))
      .toMatchObject({ capacity: 4, count: 4, perTier: [1, 1, 1, 1], limitingFactor: "shelf-load", overflow: 2 });
  });

  it("should keep vented chemistries out of the cabinet and warn", () => {
    for (const chemistry of ["VLA", "NiCd"] as const) {
      expect(fitBatteriesBelowEquipment(fitInput({ chemistry }))).toMatchObject({
        capacity: 8, count: 0, perTier: [], limitingFactor: "vented", stringIntegrity: "not-applicable",
        overflow: 4, notes: [VENTED_IN_CABINET_WARNING],
      });
    }
  });

  it("should warn and add the hydrogen note when the chemistry is unknown, and add no note for LiFePO4", () => {
    expect(fitBatteriesBelowEquipment(fitInput({ chemistry: null })))
      .toMatchObject({ count: 4, notes: [VENTED_IN_CABINET_WARNING, vrlaH2Note(4)] });
    expect(fitBatteriesBelowEquipment(fitInput({ chemistry: "LiFePO4" }))).toMatchObject({ count: 4, notes: [] });
  });

  it("should keep at least above_terminals clear over the top block at 180 mm and 300 mm (rule 2)", () => {
    const def = fitBatteriesBelowEquipment(fitInput());
    const dc = fitBatteriesBelowEquipment(fitInput({ clearances: DC_CLEARANCES, required: 3, stringSize: 3 }));
    expect(def.clearAboveMm).toBeCloseTo(1182.45, 6);
    expect(def.clearAboveMm).toBeGreaterThanOrEqual(DEFAULT_CLEARANCES.above_terminals);
    expect(dc).toMatchObject({ count: 3, perTier: [1, 1, 1] });
    expect(dc.clearAboveMm).toBeCloseTo(532.45, 6);
    expect(dc.clearAboveMm).toBeGreaterThanOrEqual(DC_CLEARANCES.above_terminals);
  });

  it("should report no split block for a whole-string fit", () => {
    expect(fitBatteriesBelowEquipment(fitInput())).toMatchObject({ splitBlocks: 0 });
  });

  it("should use singular wording for one block in the hydrogen note", () => {
    expect(vrlaH2Note(1)).toContain("for the 1 block in this cabinet");
  });
});

// BUGFIX-1655: fill the space below the equipment; whole strings first, then at most one split string.
// Capacities: 120 mm-wide blocks give 3 per tier (4 tiers at 220 mm, 6 at 100 mm); the equipment weight sets
// the rule-5 cabinet-load cap (F42 600 kg, 30 kg blocks).
describe("fitBatteriesBelowEquipment split string (BUGFIX-1655)", () => {
  const narrow = { ...BLOCK, widthMm: 120 };
  it("should place 9 of a single 24-block string at capacity 9 and overflow 15", () => {
    const r = fitBatteriesBelowEquipment(fitInput({ battery: narrow, equipmentWeightKg: 310, required: 24, stringSize: 24 }));
    expect(r).toMatchObject({
      capacity: 9, count: 9, perTier: [3, 3, 3], overflow: 15, stringIntegrity: "split-string", splitBlocks: 9,
      limitingFactor: "cabinet-load", notes: [vrlaH2Note(9)],
    });
  });

  it("should place 2 whole strings of 6 and 3 blocks of a third at capacity 15", () => {
    const r = fitBatteriesBelowEquipment(fitInput({
      battery: { ...narrow, heightMm: 100 }, equipmentWeightKg: 140, required: 24, stringSize: 6,
    }));
    expect(r).toMatchObject({
      capacity: 15, count: 15, perTier: [3, 3, 3, 3, 3], overflow: 9, stringIntegrity: "split-string", splitBlocks: 3,
    });
  });

  it("should place every block as whole strings when the capacity covers the requirement", () => {
    const r = fitBatteriesBelowEquipment(fitInput({ battery: { ...narrow, heightMm: 100 }, required: 18, stringSize: 6 }));
    expect(r).toMatchObject({ capacity: 18, count: 18, overflow: 0, stringIntegrity: "whole-strings", splitBlocks: 0 });
  });

  it("should split nothing when the capacity is exactly 2 whole strings of 6", () => {
    const r = fitBatteriesBelowEquipment(fitInput({ battery: narrow, required: 24, stringSize: 6 }));
    expect(r).toMatchObject({ capacity: 12, count: 12, overflow: 12, stringIntegrity: "whole-strings", splitBlocks: 0 });
  });

  it("should overflow everything with capacity 0", () => {
    const r = fitBatteriesBelowEquipment(fitInput({ battery: { ...BLOCK, heightMm: 1700 }, required: 24, stringSize: 24 }));
    expect(r).toMatchObject({ capacity: 0, count: 0, overflow: 24, stringIntegrity: "string-does-not-fit", splitBlocks: 0 });
  });

  it("should keep vented chemistries outside with a split-sized bank", () => {
    for (const chemistry of ["VLA", "NiCd"] as const) {
      expect(fitBatteriesBelowEquipment(fitInput({ battery: narrow, equipmentWeightKg: 310, required: 24, stringSize: 24, chemistry })))
        .toMatchObject({ count: 0, overflow: 24, stringIntegrity: "not-applicable", limitingFactor: "vented", splitBlocks: 0 });
    }
  });
});

// JSON widens literal unions (component_type, review_status): cast once here.
const ROWS = fixture as unknown as PowerComponentInput[];
const roomAnalysis: RoomAnalysis = {
  aspectRatio: 1.33, totalArea: 48, usableArea: 40, recommendedArrangement: "LINEAR", maxBatteryCount: 20,
};
const ELEVATION: RackElevation = {
  id: "elevation-1", profileId: "floor-42u-800", templateId: "compact-wall",
  slots: [{ startRu: 42, ruHeight: 1, componentId: "generic-meter-panel-1u", componentType: "meter_panel", label: "generic-meter-panel-1u", quantity: 1 }],
  usedRu: 1, freeRu: 41, totalWeightKg: 3, totalHeatW: 10, moduleCount: 0, subrackCount: 0, rectifierKwInstalled: 0,
  scores: { heavyLow: 0.5, meterErgonomics: 0.9, contiguity: 1, headroom: 0.6, heatMargin: 0.4, composite: 0.7 },
  reviewStatus: "unreviewed", dataGaps: [],
};
const CANDIDATE: LayoutCandidate = {
  id: "layout-eq-1", arrangement: "LINEAR",
  positions: [{ x: 1, y: 1, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 }],
  rackCount: 1, requestedCount: 1, batteriesPerRow: 1,
  scores: { spaceUtilization: 0.1, accessibility: 1, compliance: 1, composite: 0.64 },
  effectiveRackWidth: 0.6, effectiveRackDepth: 0.45, violations: [], isValid: true,
};
const bridgeScene = (): SceneData =>
  bridgeEquipmentElevationToScene(CANDIDATE, { length: 8, width: 6, height: 3 }, ELEVATION, F42, ROWS, roomAnalysis);
const elevationOf = (u: PositionedCabinet): EquipmentRackSceneData => {
  if (u.kind !== "equipmentRack") throw new Error(`expected an equipmentRack unit, got ${u.kind}`);
  return u.elevation;
};

describe("withBatteriesInCabinet", () => {
  it("should attach tier geometry in metres to the rack unit and the summary to the scene", () => {
    const scene = bridgeScene();
    const out = withBatteriesInCabinet(scene, fitBatteriesBelowEquipment(fitInput()), BLOCK, DEFAULT_CLEARANCES);
    const tiers = elevationOf(out.cabinets[0]).batteryTiers!;
    expect(tiers).toMatchObject({ perTier: [2, 2], blocksAcross: 2 });
    expect(tiers.batteryM.height).toBeCloseTo(0.22, 9);
    expect(tiers.tierPitchM).toBeCloseTo(0.41, 9);
    expect(tiers.shelfThicknessM).toBeCloseTo(0.01, 9);
    expect(tiers.gapM).toBeCloseTo(0.01, 9);
    const summary = out.equipmentRack!.batteriesInCabinet!;
    expect(summary).toMatchObject({ tiers: 2, weightKg: 30, stringSizeSource: "voltage" });
    expect(summary.clearAboveMm).toBeCloseTo(1182.45, 6);
    expect("batteryTiers" in elevationOf(scene.cabinets[0])).toBe(false);
  });

  it("should add no tier key for a count-0 fit while still writing the summary", () => {
    const fit = fitBatteriesBelowEquipment(fitInput({ clearances: DC_CLEARANCES, chemistry: "VLA" }));
    const out = withBatteriesInCabinet(bridgeScene(), fit, BLOCK, DC_CLEARANCES);
    expect("batteryTiers" in elevationOf(out.cabinets[0])).toBe(false);
    expect(out.equipmentRack!.batteriesInCabinet).toMatchObject({ count: 0, overflow: 4 });
  });

  it("should carry splitBlocks on the summary only when a string is split (BUGFIX-1655)", () => {
    const split = withBatteriesInCabinet(bridgeScene(), fitBatteriesBelowEquipment(fitInput({ clearances: DC_CLEARANCES })), BLOCK, DC_CLEARANCES);
    expect(split.equipmentRack!.batteriesInCabinet).toMatchObject({ count: 3, overflow: 1, splitBlocks: 3, stringIntegrity: "split-string" });
    const whole = withBatteriesInCabinet(bridgeScene(), fitBatteriesBelowEquipment(fitInput()), BLOCK, DEFAULT_CLEARANCES);
    expect("splitBlocks" in whole.equipmentRack!.batteriesInCabinet!).toBe(false);
  });

  it("should return a scene without an equipment rack as the same object", () => {
    const scene: SceneData = { ...bridgeScene(), equipmentRack: undefined };
    expect(withBatteriesInCabinet(scene, fitBatteriesBelowEquipment(fitInput()), BLOCK, DEFAULT_CLEARANCES)).toBe(scene);
  });
});
