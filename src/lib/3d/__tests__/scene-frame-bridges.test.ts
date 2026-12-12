/** EBATT-619 Sprint 3 (#1505), spec §5 cases 4–10: every production bridge draws each unit on the slot the
 *  optimizer validated, at eff W × D (rotation 0) and at its quarter turn D × W (rotation π/2). */
import { describe, expect, it } from "vitest";
import {
  candidate, DC_REC, ENVELOPE, GOLDEN_BATTERY_MM, GOLDEN_CABINET, RACK_BATTERY_MM, RACK_CONFIG, RACK_FRAME, ROOM,
  ROOM_ANALYSIS,
} from "./fixtures/scene-golden-inputs";
import { G1_SLOTS, makeElevation, P, ROWS, WALL_SLOTS } from "@/components/3d/__tests__/equipment-rack-fixtures";
import { validatedFootprintFailures } from "../scene-invariants";
import { footprintOf } from "../placement-overrides";
import { bridgeCandidateToScene } from "../spatial-bridge";
import { bridgeRackCandidateToScene } from "../rack-scene-bridge";
import { bridgeDcCandidateToScene } from "../dc-scene-bridge";
import { bridgeEquipmentElevationToScene } from "../equipment-scene-bridge";
import { fitBatteriesBelowEquipment, overflowCabinetTemplate, withBatteriesInCabinet, withOverflowCabinets, type InCabinetBattery, type InCabinetFitInput } from "../battery-in-cabinet";
import { DEFAULT_CLEARANCES } from "../cabinet-templates";
import { applyChargerEnvelope, applyChargerRole } from "@/app/room-layout-3d/sector-wiring";
import type { SceneData } from "../scene-types";
import type { RackSlot } from "../../calculations/shared/ru-slotting-types";
import type { LayoutCandidate } from "../../spatial/types";

/** [eff width, eff depth, expected rotation]: the slot as given, then its quarter turn. */
type Turn = [number, number, number];
const turns = (w: number, d: number): Turn[] => [[w, d, 0], [d, w, Math.PI / 2]];
const rotations = (s: SceneData): number[] => [...new Set(s.cabinets.map((u) => u.rotation))];

/** One unit per candidate position, all at `rot`, each on its validated slot. */
function expectOnSlots(scene: SceneData, c: LayoutCandidate, rot: number): void {
  expect(scene.cabinets).toHaveLength(c.positions.length);
  expect(rotations(scene)).toEqual([rot]);
  expect(validatedFootprintFailures(scene, c)).toEqual([]);
}

// Overflow fixture: private copies of battery-overflow.test.ts:31-69 (test helpers are not exported).
const F42 = P("floor-42u-800");
const BLOCK: InCabinetBattery = { widthMm: 173, depthMm: 330, heightMm: 220, weightKg: 30 };
const DC_CLEARANCES: typeof DEFAULT_CLEARANCES = {
  rear: 50, side: 50, above_terminals: 300, between_blocks: 15, shelf_thickness: 10, between_cabinets: 10,
};
const METER_42: RackSlot[] = [
  { startRu: 42, ruHeight: 1, componentId: "generic-meter-panel-1u", componentType: "meter_panel", label: "generic-meter-panel-1u", quantity: 1 },
];
const fitInput = (): InCabinetFitInput => ({
  profile: F42, occupiedStartRus: [42], equipmentWeightKg: 0, battery: BLOCK, clearances: DC_CLEARANCES,
  required: 4, stringSize: 4, stringSizeSource: "voltage", chemistry: "VRLA",
});

describe("scene-frame bridges — every unit on its validated slot at 0 and π/2 (EBATT-619 Sprint 3)", () => {
  it.each(turns(1.0, 0.6))("should draw cabinet units on eff %s × %s slots at rotation %s (case 4)", (w, d, rot) => {
    const c = candidate("cab", 4, w, d);
    expectOnSlots(bridgeCandidateToScene(c, ROOM, GOLDEN_BATTERY_MM, 40, ROOM_ANALYSIS, GOLDEN_CABINET), c, rot);
  });

  it.each(turns(2.44, 0.86))("should draw open racks on eff %s × %s slots at rotation %s (case 5)", (w, d, rot) => {
    const c = candidate("rack", 2, w, d, 2.6);
    expectOnSlots(bridgeRackCandidateToScene(c, ROOM, RACK_BATTERY_MM, 110, ROOM_ANALYSIS, RACK_CONFIG, RACK_FRAME), c, rot);
  });

  it.each(turns(1.8, 0.6))("should fill the DC charger slot and centre the battery enclosure in eff %s × %s at %s (case 6)", (w, d, rot) => {
    const c = candidate("dc", 2, w, d, 3);
    const scene = bridgeDcCandidateToScene(c, ROOM, DC_REC, ROOM_ANALYSIS);
    expectOnSlots(scene, c, rot);
    const role = (r: "charger" | "battery"): { width: number; depth: number } => {
      const u = scene.cabinets.find((x) => x.kind === "dcEnclosure" && x.role === r);
      if (!u) throw new Error(`no ${r} enclosure`);
      return footprintOf(u);
    };
    const charger = role("charger");
    expect(charger.width).toBeCloseTo(w, 9);
    expect(charger.depth).toBeCloseTo(d, 9);
    const battery = role("battery");
    // D6: centred and inside, not equal — strictly shorter on the slot's long axis.
    expect(w > d ? battery.width < w : battery.depth < d).toBe(true);
  });

  it.each(turns(0.6, 0.5))("should draw the floor-24u-600 equipment rack on eff %s × %s at %s (case 7)", (w, d, rot) => {
    const c = candidate("eq", 1, w, d);
    const el = makeElevation("floor-24u-600", G1_SLOTS, 20);
    expectOnSlots(bridgeEquipmentElevationToScene(c, ROOM, el, P("floor-24u-600"), ROWS, ROOM_ANALYSIS), c, rot);
  });

  it.each(turns(0.6, 0.45))("should draw the wall-12u-600 equipment rack on eff %s × %s at %s, wall-mounted (case 8)", (w, d, rot) => {
    const c = candidate("eq", 1, w, d);
    const el = makeElevation("wall-12u-600", WALL_SLOTS, 10);
    const scene = bridgeEquipmentElevationToScene(c, ROOM, el, P("wall-12u-600"), ROWS, ROOM_ANALYSIS);
    expectOnSlots(scene, c, rot);
    const [u] = scene.cabinets;
    if (u.kind !== "equipmentRack") throw new Error(`expected equipmentRack, got ${u.kind}`);
    expect(u.elevation.wallMounted).toBe(true);
    expect(u.position.y).toBe(u.elevation.plinthM);
  });

  it.each(turns(0.6, 0.7))("should draw the F42 rack and its overflow cabinet on eff %s × %s at %s (case 9)", (w, d, rot) => {
    const c = candidate("overflow", 2, w, d);
    const fit = fitBatteriesBelowEquipment(fitInput());
    const rack = bridgeEquipmentElevationToScene(c, ROOM, makeElevation("floor-42u-800", METER_42, 41), F42, ROWS, ROOM_ANALYSIS);
    const scene = withOverflowCabinets(
      withBatteriesInCabinet(rack, fit, BLOCK, DC_CLEARANCES), c, ROOM, ROOM_ANALYSIS, BLOCK, overflowCabinetTemplate(F42), DC_CLEARANCES,
    );
    expect(scene.cabinets.filter((u) => u.kind !== "equipmentRack")).toHaveLength(1);
    expectOnSlots(scene, c, rot);
  });

  it("should centre the 0.8 × 0.6 charger envelope in its 1.0 × 0.6 slot (case 10)", () => {
    const c = candidate("cab", 4, 1.0, 0.6);
    const tagged = applyChargerRole(bridgeCandidateToScene(c, ROOM, GOLDEN_BATTERY_MM, 40, ROOM_ANALYSIS, GOLDEN_CABINET), true);
    const scene = applyChargerEnvelope(tagged, ENVELOPE, { cabinetTemplate: GOLDEN_CABINET, battery: GOLDEN_BATTERY_MM });
    expect(validatedFootprintFailures(scene, c)).toEqual([]);
    const [slot0] = scene.cabinets;
    expect(slot0.kind).toBe("chargerCabinet");
    const fp = footprintOf(slot0);
    expect(fp.width).toBeCloseTo(0.8, 9);
    expect(fp.depth).toBeCloseTo(0.6, 9);
    expect(slot0.position.x).toBe(tagged.cabinets[0].position.x);
  });
});
