/** EBATT-606 Sprint 5: overflow battery cabinets beside the equipment cabinet (rule 7) — spec §5 Sprint 5
 *  cases 36–43, plus 40b (partial placement, plan addition) and 44 (the generate-path wiring).
 *  Fixtures are copied from battery-in-cabinet.test.ts and batteries-in-cabinet-generate.test.ts, not imported. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeMaxBatteries, DEFAULT_CLEARANCES } from "../cabinet-templates";
import {
  fitBatteriesBelowEquipment, overflowCabinetCount, overflowCabinetTemplate, overflowUnplacedNote,
  withBatteriesInCabinet, withOverflowCabinets, type InCabinetBattery, type InCabinetFitInput,
} from "../battery-in-cabinet";
import { inCabinetSizingSentence, SPLIT_STRING_LINK_DESCRIPTION, WHOLE_STRINGS_NOTE } from "../bom-battery-in-cabinet";
import { generateBom } from "../bom-generator";
import { equipmentBom, type BomLineItem } from "../bom-lines";
import { bridgeEquipmentElevationToScene } from "../equipment-scene-bridge";
import { checkSceneInvariants, viewVolumeFailures } from "../scene-invariants";
import { FRONT_ELEVATION } from "../camera-presets";
import type { BatteriesInCabinetSummary, SceneData } from "../scene-types";
import type { LayoutCandidate, LayoutOptimizationResult } from "../../spatial/types";
import type { PowerComponentInput } from "../../components/types";
import type { RackElevation, RuSlottingResult } from "../../calculations/shared/ru-slotting-types";
import type { RoomAnalysis } from "../../../../generated/types";
import type { ProjectContext } from "../../project-context/types";
import fixture from "../../../__tests__/calculations/fixtures/ru-slotting/components.json";
import { EQUIPMENT_RACK_PROFILES } from "@/lib/calculations/shared/equipment-rack-profiles";
import { INITIAL_FORM, type FormState } from "@/app/room-layout-3d/DesignFormPanel";
import { INITIAL_EQUIPMENT_FORM } from "@/app/room-layout-3d/equipment-mode";
import {
  equipmentSpatialBody, runEquipmentGeneratePath, type EquipmentGenerateContext,
} from "@/app/room-layout-3d/generate-paths/equipment-generate";

const ROWS = fixture as unknown as PowerComponentInput[];
const F42 = EQUIPMENT_RACK_PROFILES.find((p) => p.id === "floor-42u-800")!;
const T = overflowCabinetTemplate(F42);
const BLOCK: InCabinetBattery = { widthMm: 173, depthMm: 330, heightMm: 220, weightKg: 30 };
const BLOCK_DIMS = { width: BLOCK.widthMm, height: BLOCK.heightMm, depth: BLOCK.depthMm };
/** Equals CLEARANCE_PRESETS.data_centre plus DEFAULT_CLEARANCES.between_cabinets (as battery-in-cabinet.test.ts). */
const DC_CLEARANCES: typeof DEFAULT_CLEARANCES = {
  rear: 50, side: 50, above_terminals: 300, between_blocks: 15, shelf_thickness: 10, between_cabinets: 10,
};
const ROOM = { length: 8, width: 6, height: 3 };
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
/** A candidate with the rack at x = 1 m and a battery-cabinet slot at each further x (spatial-engine metres). */
const candidate = (id: string, ...xs: number[]): LayoutCandidate => ({
  id, arrangement: "LINEAR",
  positions: [1, ...xs].map((x, i) => ({ x, y: 1, z: 0, rackId: `rack-${i}`, rackIndex: i, rowIndex: 0 })),
  rackCount: 1 + xs.length, requestedCount: 1 + xs.length, batteriesPerRow: 1 + xs.length,
  scores: { spaceUtilization: 0.1, accessibility: 1, compliance: 1, composite: 0.64 },
  effectiveRackWidth: 0.6, effectiveRackDepth: 0.45, violations: [], isValid: true,
});
/** Spec case 11: F42, meter at RU 42, BLOCK (VRLA), data-centre clearances — capacity 3. BUGFIX-1655: 3 of the
 *  string of 4 now fill that space and 1 overflows (a split string). */
const fitInput = (o: Partial<InCabinetFitInput> = {}): InCabinetFitInput => ({
  profile: F42, occupiedStartRus: [42], equipmentWeightKg: 0, battery: BLOCK, clearances: DC_CLEARANCES,
  required: 4, stringSize: 4, stringSizeSource: "voltage", chemistry: "VRLA", ...o,
});
const withFit = (c: LayoutCandidate, o: Partial<InCabinetFitInput> = {}): SceneData => {
  const fit = fitBatteriesBelowEquipment(fitInput(o));
  const scene = bridgeEquipmentElevationToScene(c, ROOM, ELEVATION, F42, ROWS, roomAnalysis);
  return withBatteriesInCabinet(scene, fit, o.battery ?? BLOCK, o.clearances ?? DC_CLEARANCES);
};
const overflowScene = (c: LayoutCandidate, o: Partial<InCabinetFitInput> = {}): SceneData =>
  withOverflowCabinets(withFit(c, o), c, ROOM, roomAnalysis, o.battery ?? BLOCK, T, o.clearances ?? DC_CLEARANCES);
const summaryOf = (s: SceneData): BatteriesInCabinetSummary => s.equipmentRack!.batteriesInCabinet!;
/** BUGFIX-1655: the equipment takes the cabinet's whole load rating, so the in-cabinet capacity is 0 and every block
 *  overflows (the count-0 vehicle cases 39–42 were written against). */
const NO_SPACE: Partial<InCabinetFitInput> = { equipmentWeightKg: F42.maxLoadKg };

describe("overflowCabinetTemplate / overflowCabinetCount — EBATT-606 rule 7", () => {
  it("should give a floor battery cabinet with the 42U profile's footprint, height and load rating (case 36)", () => {
    expect(T).toEqual({
      name: "19″ floor cabinet 42U — battery cabinet", type: "floor_standing", width: 600, height: 2016.9, depth: 700,
      wall_thickness: 3, maxTotalLoadKg: 600, weightCapacityPerShelfKg: 100,
    });
  });

  it("should need 1 cabinet for 4 blocks, 0 for no overflow and 0 when the block fits none (case 37)", () => {
    expect(overflowCabinetCount(T, BLOCK, 4, DC_CLEARANCES)).toBe(1);
    expect(overflowCabinetCount(T, BLOCK, 0, DC_CLEARANCES)).toBe(0);
    expect(overflowCabinetCount(T, { ...BLOCK, widthMm: 800 }, 4, DC_CLEARANCES)).toBe(0);
  });

  it("should default the spatial body to one slot and carry a larger slot count (case 38)", () => {
    expect(equipmentSpatialBody(ROOM, F42, 48, "balanced")).toEqual(equipmentSpatialBody(ROOM, F42, 48, "balanced", 1));
    expect(equipmentSpatialBody(ROOM, F42, 48, "balanced", 2).batteryCount).toBe(2);
  });
});

describe("withOverflowCabinets — EBATT-606 rule 7", () => {
  it("should place the 4 overflow blocks in one battery cabinet at the rack's rotation (case 39)", () => {
    const scene = overflowScene(candidate("two", 2.5), NO_SPACE);
    expect(summaryOf(scene)).toMatchObject({ count: 0, overflow: 4, overflowCabinets: 1, notes: [] });
    expect(scene.cabinets.map((c) => c.kind)).toEqual(["equipmentRack", "cabinet"]);
    expect(scene.cabinets[1]).toMatchObject({ batteryCount: 4, rotation: scene.cabinets[0].rotation });
    expect(scene.batteryOverflow).toBeUndefined();
    expect(checkSceneInvariants(scene, { count: 2 })).toEqual([]);
    expect(inCabinetSizingSentence(summaryOf(scene))).toMatch(/; 4 in 1 separate cabinet$/);
  });

  it("should add no unit and record 0 cabinets when the block fits no battery cabinet (case 40)", () => {
    // An 800 mm block fits neither the rack shelf nor a battery cabinet, so k = 0 and no slot is bridged.
    const wide = { ...BLOCK, widthMm: 800 };
    const scene = overflowScene(candidate("two", 2.5), { battery: wide });
    expect(scene.cabinets.map((c) => c.kind)).toEqual(["equipmentRack"]);
    expect(summaryOf(scene)).toMatchObject({ overflow: 4, overflowCabinets: 0, notes: [] });
    expect(inCabinetSizingSentence(summaryOf(scene))).toMatch(/4 not placed: the block fits no battery cabinet$/);
  });

  it("should not claim the block fits no cabinet when only the room is short of slots (case 40, plan R5.3)", () => {
    const scene = overflowScene(candidate("one"), NO_SPACE);
    expect(scene.cabinets.map((c) => c.kind)).toEqual(["equipmentRack"]);
    expect("overflowCabinets" in summaryOf(scene)).toBe(false);
    expect(summaryOf(scene).notes).toEqual([overflowUnplacedNote(4, 4, 0)]);
    expect(overflowUnplacedNote(4, 4, 0)).toBe("4 of the 4 overflow blocks are not placed: the room holds no battery cabinet.");
    expect(inCabinetSizingSentence(summaryOf(scene))).not.toContain("fits no battery cabinet");
  });

  it("should note the unplaced blocks when the room holds fewer cabinets than the overflow needs (case 40b)", () => {
    // 8 required as one string: none fit in the rack (capacity 0), k = ceil(8 / 6) = 2, one slot after the rack.
    const max = computeMaxBatteries(T, BLOCK_DIMS, DC_CLEARANCES);
    expect(max).toBeLessThan(8); // precondition: one battery cabinet cannot hold all 8
    expect(overflowCabinetCount(T, BLOCK, 8, DC_CLEARANCES)).toBe(2);
    const scene = overflowScene(candidate("two", 2.5), { ...NO_SPACE, required: 8, stringSize: 8 });
    expect(scene.cabinets[1].batteryCount).toBe(max);
    expect(summaryOf(scene).overflowCabinets).toBe(1);
    expect(scene.batteryOverflow).toMatchObject({ requested: 8, placed: max, shortfall: 8 - max });
    expect(summaryOf(scene).notes.at(-1)).toBe(overflowUnplacedNote(8 - max, 8, 1));
    expect(overflowUnplacedNote(2, 8, 1)).toBe("2 of the 8 overflow blocks are not placed: the room holds only 1 battery cabinet.");
  });

  it("should return an all-fit scene as the same object (case 41)", () => {
    const scene = withFit(candidate("two", 2.5), { clearances: DEFAULT_CLEARANCES });
    expect(summaryOf(scene).overflow).toBe(0);
    expect(withOverflowCabinets(scene, candidate("two", 2.5), ROOM, roomAnalysis, BLOCK, T, DEFAULT_CLEARANCES)).toBe(scene);
  });
});

describe("overflow BOM lines — EBATT-606 Sprint 5", () => {
  it("should list the battery cabinet, its blocks and shelves after the equipment lines (case 42)", () => {
    const scene = overflowScene(candidate("two", 2.5), NO_SPACE);
    const eq = equipmentBom(scene)!;
    const bom = generateBom(scene);
    expect(bom.lineItems.slice(0, eq.lineItems.length)).toEqual(eq.lineItems);
    const added = bom.lineItems.slice(eq.lineItems.length);
    expect(added.map((l) => l.description)).toEqual([
      "Battery cabinet beside the equipment cabinet", "Battery (in battery cabinets)", expect.stringMatching(/^Mounting shelf \(\d+ per cabinet\)$/),
    ]);
    expect(added[0]).toMatchObject({ model: "19″ floor cabinet 42U — battery cabinet", quantity: 1 });
    expect(added[1]).toMatchObject({ quantity: 4, weightKg: 30 });
    expect(bom.lineItems.some((l) => l.description.startsWith("Battery (in equipment cabinet)"))).toBe(false);
    expect(bom.totalBatteries).toBe(eq.totalBatteries + 4);
    expect(eq.totalBatteries).toBe(0);
    expect(bom.totalCabinets).toBe(eq.totalCabinets);
    expect(bom.totalShelves).toBe(eq.totalShelves + added[2].quantity);
    expect(bom.totalFootprintM2).toBeCloseTo(eq.totalFootprintM2 + 0.6 * 0.7, 9);
  });

  it("should add both the in-cabinet and the overflow blocks when two of three strings fit", () => {
    const scene = overflowScene(candidate("two", 2.5), { clearances: DEFAULT_CLEARANCES, required: 12 });
    const eq = equipmentBom(scene)!;
    const bom = generateBom(scene);
    expect(summaryOf(scene)).toMatchObject({ count: 8, overflow: 4, overflowCabinets: 1 });
    expect(bom.lineItems.slice(eq.lineItems.length).map((l) => l.description.split(" — ")[0])).toEqual([
      "Battery (in equipment cabinet)", expect.stringContaining("19-inch fixed battery shelf"),
      "Battery cabinet beside the equipment cabinet", "Battery (in battery cabinets)", expect.stringMatching(/^Mounting shelf/),
    ]);
    expect(bom.totalBatteries).toBe(eq.totalBatteries + 12);
    expect(bom.totalWeightKg).toBe(eq.totalWeightKg === null ? null : eq.totalWeightKg + 12 * 30);
  });

  it("should name the in-cabinet and overflow battery rows from SceneData.batteryModel (EBATT-635 S5 cases 4, 6)", () => {
    const scene = overflowScene(candidate("two", 2.5), { clearances: DEFAULT_CLEARANCES, required: 12 });
    const battery = (s: SceneData): BomLineItem[] => generateBom(s).lineItems.filter((l) => l.category === "battery");
    expect(battery({ ...scene, batteryModel: "M" }).map((l) => [l.description.split(" — ")[0], l.model])).toEqual([
      ["Battery (in equipment cabinet)", "M"], ["Battery (in battery cabinets)", "M"],
    ]);
    expect(battery(scene).map((l) => l.model)).toEqual(["Battery", "Battery"]);
  });
});

describe("split string — BUGFIX-1655", () => {
  const links = (scene: SceneData): BomLineItem[] => generateBom(scene).lineItems.filter((l) => l.category === "cable");

  it("should fill the space, overflow the rest and list one inter-cabinet link when a battery cabinet is placed", () => {
    const scene = overflowScene(candidate("two", 2.5));
    const eq = equipmentBom(scene)!;
    const bom = generateBom(scene);
    expect(summaryOf(scene)).toMatchObject({ count: 3, overflow: 1, splitBlocks: 3, stringIntegrity: "split-string", overflowCabinets: 1 });
    expect(scene.cabinets[1].batteryCount).toBe(1);
    expect(links(scene)).toEqual([{ category: "cable", model: "—", description: SPLIT_STRING_LINK_DESCRIPTION,
      quantity: 1, dimensions: null, weightKg: null }]);
    expect(bom.lineItems.at(-1)!.category).toBe("cable");
    expect(bom.totalBatteries).toBe(eq.totalBatteries + 4);
    expect(bom.totalWeightKg).toBe(eq.totalWeightKg === null ? null : eq.totalWeightKg + 4 * 30);
    const sentence = inCabinetSizingSentence(summaryOf(scene));
    expect(sentence).toBe("Space for 3 blocks below the equipment (3 tiers × 1 block, limited by height); 3 of 4 blocks placed "
      + "in the cabinet: 3 tiers × 1 block; 1 string is split: 3 of its 4 blocks in the equipment cabinet, 1 in the battery "
      + "cabinet, joined by an inter-cabinet battery link; 1 in 1 separate cabinet");
    expect(sentence).not.toContain(WHOLE_STRINGS_NOTE);
  });

  it("should list no link and claim none when no battery cabinet was placed", () => {
    for (const scene of [overflowScene(candidate("one")), withFit(candidate("two", 2.5))]) {
      expect(summaryOf(scene).splitBlocks).toBe(3);
      expect(links(scene)).toEqual([]);
      const sentence = inCabinetSizingSentence(summaryOf(scene));
      expect(sentence).toContain("1 string is split: 3 of its 4 blocks in the equipment cabinet, 1 outside it");
      expect(sentence).not.toContain("link");
    }
  });

  it("should not claim a whole string when only part of one of 2 strings fits", () => {
    const sentence = inCabinetSizingSentence(summaryOf(overflowScene(candidate("two", 2.5), { required: 8 })));
    expect(sentence).toBe("Space for 3 blocks below the equipment (3 tiers × 1 block, limited by height); 3 blocks of 1 of 2 "
      + "strings (4 blocks each) placed in the cabinet: 3 tiers × 1 block; 1 string is split: 3 of its 4 blocks in the "
      + "equipment cabinet, 1 in the battery cabinet, joined by an inter-cabinet battery link; 5 in 1 separate cabinet");
    expect(sentence).not.toMatch(/whole string|another/);
  });

  it("should list no link for whole strings, a vented chemistry or no space", () => {
    for (const o of [{ clearances: DEFAULT_CLEARANCES, required: 12 }, { chemistry: "VLA" as const }, NO_SPACE]) {
      const scene = overflowScene(candidate("two", 2.5), o);
      expect("splitBlocks" in summaryOf(scene)).toBe(false);
      expect(links(scene)).toEqual([]);
      expect(inCabinetSizingSentence(summaryOf(scene))).not.toContain("split:");
    }
  });
});

describe("Front elevation invariant scoping — EBATT-606 Sprint 5", () => {
  it("should check the rack only in Front elevation and still catch a cabinet outside the room in Plan (case 43)", () => {
    const scene = overflowScene(candidate("beside", 4)); // the battery cabinet 3 m beside the rack
    const front = (s: SceneData): string[] => viewVolumeFailures(s).filter((f) => f.endsWith(`the ${FRONT_ELEVATION} view volume`));
    expect(front(scene)).toEqual([]);
    expect(checkSceneInvariants(scene, { count: 2 })).toEqual([]);
    const moved: SceneData = { ...scene, cabinets: scene.cabinets.map((u, i) => (i === 1 ? { ...u, position: { ...u.position, x: 10 } } : u)) };
    expect(checkSceneInvariants(moved, { count: 2 })).toContain(`${moved.cabinets[1].rackId} outside the plan view volume`);
  });
});

// Case 44 — the generate path: k from the fit, 1 + k spatial slots, overflow kept across a candidate switch.
const METER = "generic-meter-panel-1u";
const BIC_FORM: FormState = {
  ...INITIAL_FORM, designMode: "equipment", roomLength: "8", roomWidth: "6", roomHeight: "3",
  batteryWidth: "173", batteryDepth: "330", batteryHeight: "220", batteryCount: "4",
  batteryNominalVoltage: "12", batteryWeightKg: "30",
  equipment: { ...INITIAL_EQUIPMENT_FORM, profileId: "floor-42u-800", moduleComponentId: "eltek-flatpack2-48-2000-he",
    panelQuantities: { [METER]: "1" }, batteriesInCabinet: true, batteryChemistry: "VRLA" },
};
const RU: RuSlottingResult = {
  candidates: [{ ...ELEVATION, totalWeightKg: 7, moduleCount: 4, subrackCount: 1, rectifierKwInstalled: 8 }],
  stats: { evaluated: 3, feasible: 1, pruned: {} },
  demandResolved: { moduleCount: 4, subrackCount: 1, rectifierKwInstalled: 8 },
};
const SPATIAL = {
  candidates: [candidate("layout-1", 2.5), candidate("layout-2", 4)], bestCandidate: candidate("layout-1", 2.5),
  roomAnalysis,
} as unknown as LayoutOptimizationResult;
const ok = (result: unknown): Response =>
  ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ success: true, result }) }) as unknown as Response;
const fetchMock = vi.fn();
const makeCtx = (form: FormState): EquipmentGenerateContext => ({
  form, setError: vi.fn(), setLoading: vi.fn(), setRegenerating: vi.fn(),
  manualInFlightRef: { current: true }, runSeqRef: { current: 1 }, setResult: vi.fn(), setSelectedIndex: vi.fn(),
  setAnonQuota: vi.fn(), setSceneData: vi.fn(), onSceneCommitted: vi.fn(),
  project: { id: "p" } as unknown as ProjectContext, patchContextDebounced: vi.fn(),
  currentClearances: DC_CLEARANCES, ventPorts: [], restoreConsumedRef: { current: false },
  persistedIndexRef: { current: null }, selectedIndexRef: { current: 0 },
  equipmentComponentsRef: { current: ROWS }, equipmentRebridgeRef: { current: null },
});

describe("runEquipmentGeneratePath with overflow — EBATT-606 Sprint 5", () => {
  beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("should send k overflow cabinets as declared enclosures in the one spatial POST and keep the battery cabinet across a switch (case 44)", async () => {
    fetchMock.mockImplementation(async (url: string) => (url === "/api/v1/equipment-racks/optimize" ? ok(RU) : ok(SPATIAL)));
    const ctx = makeCtx(BIC_FORM);
    await runEquipmentGeneratePath(ctx, "manual", new AbortController(), 1);
    expect(ctx.setError).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse((fetchMock.mock.calls[1][1] as RequestInit).body as string)).toMatchObject({ batteryCount: 1, enclosures: { count: 1 }, batteryUnits: { kind: "enclosed" } });
    const scene = (ctx.setSceneData as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0] as SceneData;
    expect(scene.cabinets.map((c) => c.kind)).toEqual(["equipmentRack", "cabinet"]);
    // BUGFIX-1655: 3 of the string's 4 blocks fill the cabinet's space; the 1 left goes to the battery cabinet.
    expect(summaryOf(scene)).toMatchObject({ count: 3, overflow: 1, splitBlocks: 3, overflowCabinets: 1 });
    const switched = ctx.equipmentRebridgeRef.current!(candidate("layout-2", 4), ROOM, roomAnalysis);
    expect(switched.cabinets.map((c) => c.kind)).toEqual(["equipmentRack", "cabinet"]);
    expect(switched.cabinets[1].batteryCount).toBe(1);
  });

  it("should name the battery cabinet in the no-fit message", async () => {
    fetchMock.mockImplementation(async (url: string) => (url === "/api/v1/equipment-racks/optimize"
      ? ok(RU) : ok({ ...SPATIAL, candidates: [], bestCandidate: null })));
    const ctx = makeCtx(BIC_FORM);
    await runEquipmentGeneratePath(ctx, "manual", new AbortController(), 1);
    expect(ctx.setError).toHaveBeenCalledWith(
      "The 19″ floor cabinet 42U and 1 battery cabinet does not fit a 8 × 6 m room — increase the room size.");
  });
});
