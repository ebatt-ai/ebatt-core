/** EBATT-624 (ENCLUI) Sprint 1: separate enclosed battery cabinets — spec §5 Sprint 1 cases 1–9.
 *  Fixtures are copied from battery-overflow.test.ts, not imported. */
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CLEARANCES, type CabinetTemplate } from "../cabinet-templates";
import {
  fitBatteriesBelowEquipment, overflowCabinetTemplate, overflowUnplacedNote, withBatteriesInCabinet,
  withOverflowCabinets, type InCabinetBattery,
} from "../battery-in-cabinet";
import {
  enclosureFootprintM, SEPARATE_COUNT_ERROR, SEPARATE_ENCLOSURE_PICK_ERROR, SEPARATE_LOAD_UNCHECKED_NOTE,
  separateCabinetsFit, separateH2Note, separateSizingSentence, type SeparateFitInput,
} from "../separate-enclosures";
import { inCabinetSizingSentence } from "../bom-battery-in-cabinet";
import { generateBom } from "../bom-generator";
import { bridgeEquipmentElevationToScene } from "../equipment-scene-bridge";
import { computeLayout } from "../layout-calculator";
import { checkSceneInvariants } from "../scene-invariants";
import { sceneToRoomPlan } from "../scene-to-room-plan";
import type { BatteriesInCabinetSummary, SceneData } from "../scene-types";
import { optimizeEnclosureLayout } from "../../spatial/enclosure-layout";
import { optimizationInputSchema } from "../../spatial/schemas";
import type { LayoutCandidate } from "../../spatial/types";
import type { PowerComponentInput } from "../../components/types";
import type { RackElevation } from "../../calculations/shared/ru-slotting-types";
import type { RoomAnalysis } from "../../../../generated/types";
import fixture from "../../../__tests__/calculations/fixtures/ru-slotting/components.json";
import { EQUIPMENT_RACK_PROFILES } from "@/lib/calculations/shared/equipment-rack-profiles";
import { equipmentSpatialBody } from "@/app/room-layout-3d/generate-paths/equipment-generate";

const ROWS = fixture as unknown as PowerComponentInput[];
const F24 = EQUIPMENT_RACK_PROFILES.find((p) => p.id === "floor-24u-600")!;
const F42 = EQUIPMENT_RACK_PROFILES.find((p) => p.id === "floor-42u-800")!;
const BLOCK: InCabinetBattery = { widthMm: 173, depthMm: 330, heightMm: 220, weightKg: 30 };
const DC_CLEARANCES: typeof DEFAULT_CLEARANCES = {
  rear: 50, side: 50, above_terminals: 300, between_blocks: 15, shelf_thickness: 10, between_cabinets: 10,
};
const ROOM = { length: 8, width: 6, height: 3 };
const roomAnalysis: RoomAnalysis = {
  aspectRatio: 1.33, totalArea: 48, usableArea: 40, recommendedArrangement: "LINEAR", maxBatteryCount: 20,
};
/** battery-overflow.test.ts's ELEVATION, with the meter at the profile's top RU. */
const elevation = (profileId: string, topRu: number): RackElevation => ({
  id: "elevation-1", profileId, templateId: "compact-wall",
  slots: [{ startRu: topRu, ruHeight: 1, componentId: "generic-meter-panel-1u", componentType: "meter_panel", label: "generic-meter-panel-1u", quantity: 1 }],
  usedRu: 1, freeRu: topRu - 1, totalWeightKg: 3, totalHeatW: 10, moduleCount: 0, subrackCount: 0, rectifierKwInstalled: 0,
  scores: { heavyLow: 0.5, meterErgonomics: 0.9, contiguity: 1, headroom: 0.6, heatMargin: 0.4, composite: 0.7 },
  reviewStatus: "unreviewed", dataGaps: [],
});
/** The Custom template RoomLayout3DClient builds (name format `Custom (W×D×H)`). */
const CUSTOM_600: CabinetTemplate = {
  name: "Custom (600×600×1200)", type: "floor_standing", width: 600, depth: 600, height: 1200, wall_thickness: 3, compartments: 1,
};
const input = (o: Partial<SeparateFitInput> = {}): SeparateFitInput => ({
  template: CUSTOM_600, battery: BLOCK, required: 16, stringSize: 16, stringSizeSource: "total", chemistry: "VRLA",
  clearances: DEFAULT_CLEARANCES, typedCount: "", ...o,
});
const fitOf = (o: Partial<SeparateFitInput> = {}) => {
  const r = separateCabinetsFit(input(o));
  if (!r.ok) throw new Error(r.error);
  return r.fit;
};
/** Case 4's observed fit, pinned (spec: the Builder pins F and asserts F ≥ 2 for the §8.A DP5 leg). */
const F = 3;
const summaryOf = (s: SceneData): BatteriesInCabinetSummary => s.equipmentRack!.batteriesInCabinet!;

describe("separateCabinetsFit — EBATT-624 errors (cases 1–3)", () => {
  it("should ask for an enclosure when no template resolves (case 1)", () => {
    expect(separateCabinetsFit(input({ template: undefined }))).toEqual({ ok: false, error: SEPARATE_ENCLOSURE_PICK_ERROR });
    expect(SEPARATE_ENCLOSURE_PICK_ERROR).toBe("Pick a battery enclosure: a Library cabinet or a Custom size.");
  });

  it.each(["abc", "0", "2.5", "2001"])("should reject the typed count %j (case 2)", (typedCount) => {
    expect(separateCabinetsFit(input({ typedCount }))).toEqual({ ok: false, error: SEPARATE_COUNT_ERROR });
    expect(SEPARATE_COUNT_ERROR).toBe("Battery cabinet count must be a whole number from 1 to 2000, or empty to use the fit.");
  });

  it("should name the enclosure when one block fits none (case 3)", () => {
    const small: CabinetTemplate = { ...CUSTOM_600, name: "Custom (200×200×300)", width: 200, depth: 200, height: 300 };
    expect(separateCabinetsFit(input({ template: small }))).toEqual({
      ok: false, error: "A battery block does not fit the Custom (200×200×300). Pick a larger battery enclosure.",
    });
  });
});

describe("separateCabinetsFit — EBATT-624 fit, DP5 and notes (cases 4–6)", () => {
  it("should take computeLayout's cabinet count as the fit and put every block in overflow (case 4)", () => {
    const fit = fitOf();
    const layout = computeLayout({ cabinet: CUSTOM_600, totalBatteryCount: 16, clearances: DEFAULT_CLEARANCES,
      battery: { width: 173, height: 220, depth: 330, weight_kg: 30 } });
    expect(fit.separate).toEqual({ fit: layout.cabinetsRequired, chosen: layout.cabinetsRequired });
    expect(fit.separate.fit).toBe(F);
    expect(F).toBeGreaterThanOrEqual(2);
    expect(fit).toMatchObject({ count: 0, overflow: 16, perTier: [], dataGaps: [] });
  });

  it("should clamp a lower typed count to the fit and keep a higher one (case 5, DP5)", () => {
    expect(fitOf({ typedCount: "1" }).separate).toEqual({ fit: F, chosen: F });
    expect(fitOf({ typedCount: String(F + 1) }).separate).toEqual({ fit: F, chosen: F + 1 });
  });

  it("should give no hydrogen note for LiFePO4 (case 6)", () => {
    expect(fitOf({ chemistry: "LiFePO4" }).notes).toEqual([SEPARATE_LOAD_UNCHECKED_NOTE]);
  });

  it.each(["VRLA", "VLA", "NiCd", null] as const)("should lead with the hydrogen note for %s (case 6)", (chemistry) => {
    expect(fitOf({ chemistry }).notes[0]).toBe(separateH2Note(16));
  });

  it("should state the shelf load was not checked unless the weight and the shelf rating are both known (case 6)", () => {
    const rated = { ...CUSTOM_600, weightCapacityPerShelfKg: 100 };
    expect(fitOf().notes).toContain(SEPARATE_LOAD_UNCHECKED_NOTE);
    expect(fitOf({ template: rated }).notes).not.toContain(SEPARATE_LOAD_UNCHECKED_NOTE);
    expect(fitOf({ template: rated, battery: { ...BLOCK, weightKg: null } }).notes).toContain(SEPARATE_LOAD_UNCHECKED_NOTE);
  });
});

describe("withOverflowCabinets — EBATT-624 separate enclosures on an equipment scene (cases 7–8)", () => {
  const fit = fitOf();
  const chosen = fit.separate.chosen;
  const body = { ...equipmentSpatialBody(ROOM, F24, 48, "balanced", 1),
    enclosures: { footprint: enclosureFootprintM(CUSTOM_600), count: chosen } };
  const parsed = optimizationInputSchema.parse(body);
  const res = optimizeEnclosureLayout({ ...parsed, enclosures: parsed.enclosures! });
  const best = res.bestCandidate as LayoutCandidate;
  const base = bridgeEquipmentElevationToScene(best, ROOM, elevation("floor-24u-600", 24), F24, ROWS, res.roomAnalysis);
  const scene = withOverflowCabinets(withBatteriesInCabinet(base, fit, BLOCK, DEFAULT_CLEARANCES),
    best, ROOM, res.roomAnalysis, BLOCK, CUSTOM_600, DEFAULT_CLEARANCES);

  it("should draw the cabinet and every enclosure on its validated slot (case 7)", () => {
    expect(best.enclosureFootprint).toBeDefined();
    expect(scene.cabinets.map((c) => c.kind)).toEqual(["equipmentRack", ...Array(chosen).fill("cabinet")]);
    // validatedFootprintFailures: each enclosure within ±1 mm of the enclosureFootprint the server validated.
    expect(checkSceneInvariants(scene, { count: 1 + chosen, candidate: best })).toEqual([]);
    expect(summaryOf(scene).separate).toEqual(fit.separate);
    expect(scene.cabinets.some((c) => c.kind === "equipmentRack" && c.elevation.batteryTiers)).toBe(false);
  });

  it("should list one enclosure line × chosen, the 16 blocks and the separate sizing sentence (case 8)", () => {
    expect(sceneToRoomPlan(scene).cabinets).toHaveLength(1 + chosen);
    const lines = generateBom(scene).lineItems;
    expect(lines.filter((l) => l.category === "cabinet")).toEqual([
      expect.objectContaining({ model: "Custom (600×600×1200)", quantity: chosen })]);
    expect(lines.some((l) => l.description.includes("in equipment cabinet"))).toBe(false);
    expect(lines.find((l) => l.description === "Battery (in battery cabinets)")?.quantity).toBe(16);
    expect(inCabinetSizingSentence(summaryOf(scene))).toBe(`16 blocks in separate battery cabinets: fit ${F}, chosen ${F}`);
    expect(separateSizingSentence({ ...summaryOf(scene), overflowCabinets: 2 }, { fit: 3, chosen: 4 }))
      .toBe("16 blocks in separate battery cabinets: fit 3, chosen 4; 2 of 4 placed");
  });
});

/** JSON.stringify of battery-overflow.test.ts case 39's construction (`overflowScene(candidate("two", 2.5))`), captured on
 *  the pre-change tree (b5776144) with the system time fixed at 2026-10-06T00:00:00.000Z. Recaptured for BUGFIX-1655
 *  (3 of the string's 4 blocks now fill the space; 1 overflows): only fit-derived fields changed. */
const PRE_CHANGE_CASE_39 = '{"room":{"length":8,"width":6,"height":3},"cabinets":[{"kind":"equipmentRack","elevation":{"profileId":"floor-42u-800","profileName":"19″ floor cabinet 42U","heightM":2.0169,"widthM":0.6,"depthM":0.7,"plinthM":0.1,"wallMounted":false,"usableRu":42,"slots":[{"startRu":42,"ruHeight":1,"componentId":"generic-meter-panel-1u","componentType":"meter_panel","label":"generic-meter-panel-1u","modelNumber":"generic-meter-panel-1u","depthM":0.25,"reviewStatus":"unreviewed"}],"freeRu":41,"reviewStatus":"unreviewed","batteryTiers":{"batteryM":{"width":0.173,"height":0.22,"depth":0.33},"shelfThicknessM":0.01,"tierPitchM":0.53,"gapM":0.015,"blocksAcross":1,"perTier":[1,1,1]}},"position":{"x":-2.7,"y":0,"z":-1.775},"rotation":0,"data":{"project":{"name":"Generated Layout","description":"1 batteries in 19″ floor cabinet 42U","version":1,"created":"2026-10-06T00:00:00.000Z","edited":"2026-10-06T00:00:00.000Z"},"cabinet":{"cabinet_type":"19″ floor cabinet 42U","depth":0.7,"width":0.6,"height":2.0169,"wall_thickness":0.002,"lowest_shelf_height":-1.00145,"inner_width":0.596,"inner_depth":0.698,"inner_height":2.0129,"plinth_height":0,"top_vent_height":0},"charger_cabinet":{"charger_cabinet_has_blocks":false,"charger_cabinet_max_battery_shelves":0,"charger_cabinet_actual_battery_shelves":1,"battery_cabinet_shelves":1},"battery":{"name":"Battery","depth":0.1,"width":0.1,"height":0.1},"clearances":{"rear":0.025,"side":0.025,"above_terminals":0.18,"between_blocks":0.01,"shelf_thickness":0.01,"between_cabinets":0.01},"layout":{"max_num_blocks_depth":6,"max_num_blocks_width":5,"max_shelves_per_compartment":6,"max_blocks_per_shelf":30,"max_blocks_per_compartment":180,"compartments_per_cabinet":1,"available_depth_per_shelf":673,"available_width_per_shelf":0.546,"selected_num_blocks_depth":1,"selected_num_blocks_width":1,"selected_shelves_per_compartment":1,"remaining_depth_per_shelf":573,"remaining_width_per_shelf":446,"blocks_per_cabinet":1,"shelves_required":1,"shelves_containing_blocks":1,"balance_of_shelves":5,"total_blocks_in_all_cabinets":1,"num_additional_cabinets":1,"total_cabinets":1,"all_cabinets_depth":0.7,"all_cabinets_width":0.6,"all_cabinets_height":2.0169,"total_blocks_in_system":1,"total_blocks_in_system_if_equal_arrangement":1,"balance_of_blocks":0,"total_system_depth":0.7,"total_system_width":0.6,"total_system_height":2.0169,"total_system_width_with_gaps":0.6,"shelf_spacing":0.29,"max_allowable_shelf_height":0.72145,"first_battery_position_width":0.075,"first_battery_position_height":-1.00145,"battery_height_spacing":0.295,"first_battery_position_depth":0,"max_battery_position_width":0.222,"battery_width_spacing":0.001},"rendering":{"cabinet_x_offset":0.299,"cabinet_y_offset":1.00745,"cabinet_z_offset":0.349,"start_x":0,"shelf_color":"#161434","shelf_error_color":"#761414","battery_color":"#134333","battery_error_color":"#a34333"}},"isCompliant":true,"violations":[],"rackId":"rack-0","batteryCount":0},{"kind":"cabinet","position":{"x":-1.2000000000000002,"y":0,"z":-1.775},"rotation":0,"data":{"project":{"name":"Generated Layout","description":"1 batteries in 19″ floor cabinet 42U — battery cabinet","version":1,"created":"2026-10-06T00:00:00.000Z","edited":"2026-10-06T00:00:00.000Z"},"cabinet":{"cabinet_type":"19″ floor cabinet 42U — battery cabinet","depth":0.7,"width":0.6,"height":2.0169,"wall_thickness":0.003,"lowest_shelf_height":-1.00045,"inner_width":0.594,"inner_depth":0.697,"inner_height":2.0109,"plinth_height":0,"top_vent_height":0},"charger_cabinet":{"charger_cabinet_has_blocks":false,"charger_cabinet_max_battery_shelves":0,"charger_cabinet_actual_battery_shelves":1,"battery_cabinet_shelves":1},"battery":{"name":"Battery","depth":0.33,"width":0.173,"height":0.22},"clearances":{"rear":0.05,"side":0.05,"above_terminals":0.3,"between_blocks":0.015,"shelf_thickness":0.01,"between_cabinets":0.01},"layout":{"max_num_blocks_depth":1,"max_num_blocks_width":2,"max_shelves_per_compartment":3,"max_blocks_per_shelf":2,"max_blocks_per_compartment":6,"compartments_per_cabinet":1,"available_depth_per_shelf":647,"available_width_per_shelf":0.494,"selected_num_blocks_depth":1,"selected_num_blocks_width":1,"selected_shelves_per_compartment":1,"remaining_depth_per_shelf":317,"remaining_width_per_shelf":321,"blocks_per_cabinet":1,"shelves_required":1,"shelves_containing_blocks":1,"balance_of_shelves":2,"total_blocks_in_all_cabinets":1,"num_additional_cabinets":1,"total_cabinets":1,"all_cabinets_depth":0.7,"all_cabinets_width":0.6,"all_cabinets_height":2.0169,"total_blocks_in_system":1,"total_blocks_in_system_if_equal_arrangement":1,"balance_of_blocks":0,"total_system_depth":0.7,"total_system_width":0.6,"total_system_height":2.0169,"total_system_width_with_gaps":0.6,"shelf_spacing":0.53,"max_allowable_shelf_height":0.48045000000000004,"first_battery_position_width":0.1365,"first_battery_position_height":-1.00045,"battery_height_spacing":0.535,"first_battery_position_depth":0,"max_battery_position_width":0.159,"battery_width_spacing":0.001},"rendering":{"cabinet_x_offset":0.2985,"cabinet_y_offset":1.00695,"cabinet_z_offset":0.3485,"start_x":0,"shelf_color":"#161434","shelf_error_color":"#761414","battery_color":"#134333","battery_error_color":"#a34333"}},"isCompliant":true,"violations":[],"rackId":"rack-1","batteryCount":1}],"roomAnalysis":{"aspectRatio":1.33,"totalArea":48,"usableArea":40,"recommendedArrangement":"LINEAR","maxBatteryCount":20},"bestCandidateId":"two","equipmentRack":{"elevationId":"elevation-1","profileId":"floor-42u-800","templateId":"compact-wall","usedRu":1,"freeRu":41,"totalWeightKg":3,"totalHeatW":10,"moduleCount":0,"subrackCount":0,"rectifierKwInstalled":0,"reviewStatus":"unreviewed","dataGaps":[],"batteriesInCabinet":{"count":3,"required":4,"stringSize":4,"tiers":3,"perTier":[1,1,1],"zoneHeightMm":1822.45,"clearAboveMm":532.45,"limitingFactor":"height","capacity":3,"tiersMax":3,"perTierMax":1,"stringIntegrity":"split-string","stringSizeSource":"voltage","overflow":1,"splitBlocks":3,"weightKg":30,"dataGaps":[],"notes":["VRLA batteries release hydrogen on charge. Check the ventilation for the 3 blocks in this cabinet with the Hydrogen venting calculator (/tools/hydrogen-venting-calculator)."],"overflowCabinets":1}}}';

describe("EBATT-624 regression — the overflow path is unchanged (case 9)", () => {
  it("should give the pre-change JSON for a candidate with no enclosureFootprint", () => {
    const T = overflowCabinetTemplate(F42);
    const c: LayoutCandidate = {
      id: "two", arrangement: "LINEAR",
      positions: [1, 2.5].map((x, i) => ({ x, y: 1, z: 0, rackId: `rack-${i}`, rackIndex: i, rowIndex: 0 })),
      rackCount: 2, requestedCount: 2, batteriesPerRow: 2,
      scores: { spaceUtilization: 0.1, accessibility: 1, compliance: 1, composite: 0.64 },
      effectiveRackWidth: 0.6, effectiveRackDepth: 0.45, violations: [], isValid: true,
    };
    const fit = fitBatteriesBelowEquipment({
      profile: F42, occupiedStartRus: [42], equipmentWeightKg: 0, battery: BLOCK, clearances: DC_CLEARANCES,
      required: 4, stringSize: 4, stringSizeSource: "voltage", chemistry: "VRLA",
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-06T00:00:00.000Z"));
    try {
      const scene = withOverflowCabinets(withBatteriesInCabinet(
        bridgeEquipmentElevationToScene(c, ROOM, elevation("floor-42u-800", 42), F42, ROWS, roomAnalysis),
        fit, BLOCK, DC_CLEARANCES), c, ROOM, roomAnalysis, BLOCK, T, DC_CLEARANCES);
      expect(JSON.stringify(scene)).toBe(PRE_CHANGE_CASE_39);
    } finally {
      vi.useRealTimers();
    }
  });

  it("should keep the overflow unplaced note byte-identical and say \"blocks\" for separate cabinets", () => {
    expect(overflowUnplacedNote(2, 8, 1)).toBe("2 of the 8 overflow blocks are not placed: the room holds only 1 battery cabinet.");
    expect(overflowUnplacedNote(2, 8, 1, "blocks")).toBe("2 of the 8 blocks are not placed: the room holds only 1 battery cabinet.");
  });
});
