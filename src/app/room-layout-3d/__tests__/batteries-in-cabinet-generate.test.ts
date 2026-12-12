/** EBATT-606 Sprint 3: in-cabinet battery inputs (with the operator-amendment string-size derivation),
 *  the generate-path wiring, the BOM lines and the sizing sentence (spec §5 Sprint 3 cases 21–28,
 *  plan cases A2–A4). fetch is stubbed; equipment-mode.ts, the bridge and the fit run real.
 *  A separate file from equipment-generate.test.ts, which EBATT-605 edits.
 *  EBATT-617: the sentence states the space and its binding constraint apart from the placed count (6a–6h).
 *  EBATT-BUGFIX-1536: the gate mirrors studioBatteriesInCabinetSchema's bounds (parity at every bound). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import fixture from "@/__tests__/calculations/fixtures/ru-slotting/components.json";
import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import {
  fitBatteriesBelowEquipment, vrlaH2Note, withBatteriesInCabinet, type InCabinetBattery, type InCabinetFitInput,
} from "@/lib/3d/battery-in-cabinet";
import { generateBom } from "@/lib/3d/bom-generator";
import { equipmentBom } from "@/lib/3d/bom-lines";
import { inCabinetSizingSentence } from "@/lib/3d/bom-battery-in-cabinet";
import type { BatteriesInCabinetSummary, SceneData } from "@/lib/3d/scene-types";
import { EQUIPMENT_RACK_PROFILES } from "@/lib/calculations/shared/equipment-rack-profiles";
import type { RuSlottingResult } from "@/lib/calculations/shared/ru-slotting-types";
import type { PowerComponentInput } from "@/lib/components/types";
import {
  STUDIO_BATTERY_MAX_DIMENSION_MM, STUDIO_BATTERY_MAX_NOMINAL_V, STUDIO_BATTERY_MAX_WEIGHT_KG, studioBatteriesInCabinetSchema,
} from "@/lib/project-context/studio-batteries-schema";
import type { ProjectContext } from "@/lib/project-context/types";
import type { LayoutCandidate, LayoutOptimizationResult } from "@/lib/spatial/types";
import { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import {
  deriveStringSize, inCabinetBatteryInputs, INITIAL_EQUIPMENT_FORM,
  IN_CABINET_COUNT_ERROR, IN_CABINET_DIMS_ERROR, IN_CABINET_NOMINAL_V_ERROR, IN_CABINET_WEIGHT_ERROR,
} from "../equipment-mode";
import { runEquipmentGeneratePath, type EquipmentGenerateContext } from "../generate-paths/equipment-generate";
import { storedBatteries } from "../studio-selection-batteries";

const ROWS = fixture as unknown as PowerComponentInput[];
const asMock = (fn: unknown): Mock => fn as Mock;
const P2_URL = "/api/v1/equipment-racks/optimize";
const METER = "generic-meter-panel-1u";
const F42 = EQUIPMENT_RACK_PROFILES.find((p) => p.id === "floor-42u-800")!;
const BLOCK: InCabinetBattery = { widthMm: 173, depthMm: 330, heightMm: 220, weightKg: 30 };
const DC_CLEARANCES: typeof DEFAULT_CLEARANCES = {
  rear: 50, side: 50, above_terminals: 300, between_blocks: 15, shelf_thickness: 10, between_cabinets: 10,
};
const P300: typeof DEFAULT_CLEARANCES = { ...DEFAULT_CLEARANCES, above_terminals: 300 };
const BIC_FORM: FormState = {
  ...INITIAL_FORM, designMode: "equipment", roomLength: "8", roomWidth: "6", roomHeight: "3",
  batteryWidth: "173", batteryDepth: "330", batteryHeight: "220", batteryCount: "4",
  batteryNominalVoltage: "12", batteryWeightKg: "30",
  equipment: { ...INITIAL_EQUIPMENT_FORM, profileId: "floor-42u-800", moduleComponentId: "eltek-flatpack2-48-2000-he",
    panelQuantities: { [METER]: "1" }, batteriesInCabinet: true, batteryChemistry: "VRLA" },
};
const withForm = (form: Partial<FormState>, eq: Partial<NonNullable<FormState["equipment"]>> = {}): FormState =>
  ({ ...BIC_FORM, ...form, equipment: { ...BIC_FORM.equipment!, ...eq } });

const RU: RuSlottingResult = {
  candidates: [{
    id: "elevation-1", profileId: "floor-42u-800", templateId: "compact-wall",
    slots: [{ startRu: 42, ruHeight: 1, componentId: METER, componentType: "meter_panel", label: METER, quantity: 1 }],
    usedRu: 1, freeRu: 41, totalWeightKg: 7, totalHeatW: 300, moduleCount: 4, subrackCount: 1, rectifierKwInstalled: 8,
    scores: { heavyLow: 0.5, meterErgonomics: 0.9, contiguity: 1, headroom: 0.8, heatMargin: 0.5, composite: 0.7 },
    reviewStatus: "unreviewed", dataGaps: [],
  }],
  stats: { evaluated: 3, feasible: 1, pruned: {} },
  demandResolved: { moduleCount: 4, subrackCount: 1, rectifierKwInstalled: 8 },
};
const candidate = (id: string, x: number): LayoutCandidate => ({
  id, arrangement: "LINEAR", positions: [{ x, y: 1, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 }],
  rackCount: 1, requestedCount: 1, batteriesPerRow: 1,
  scores: { spaceUtilization: 0.1, accessibility: 1, compliance: 1, composite: 0.64 },
  effectiveRackWidth: 0.8, effectiveRackDepth: 0.8, violations: [], isValid: true,
});
const SPATIAL = {
  candidates: [candidate("layout-1", 1), candidate("layout-2", 3)], bestCandidate: candidate("layout-1", 1),
  roomAnalysis: { aspectRatio: 1.33, totalArea: 48, usableArea: 40, recommendedArrangement: "LINEAR", maxBatteryCount: 20 },
} as unknown as LayoutOptimizationResult;

const ok = (result: unknown): Response =>
  ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ success: true, result }) }) as unknown as Response;
const fetchMock = vi.fn();
const bodyOf = (call: number): Record<string, unknown> =>
  JSON.parse((fetchMock.mock.calls[call][1] as RequestInit).body as string) as Record<string, unknown>;
const lastScene = (fn: unknown): SceneData => asMock(fn).mock.calls.at(-1)![0] as SceneData;

function makeCtx(over: Partial<EquipmentGenerateContext> = {}): EquipmentGenerateContext {
  return {
    form: BIC_FORM, setError: vi.fn(), setLoading: vi.fn(), setRegenerating: vi.fn(),
    manualInFlightRef: { current: true }, runSeqRef: { current: 1 }, setResult: vi.fn(), setSelectedIndex: vi.fn(),
    setAnonQuota: vi.fn(), setSceneData: vi.fn(), onSceneCommitted: vi.fn(),
    project: { id: "p" } as unknown as ProjectContext, patchContextDebounced: vi.fn(),
    currentClearances: DEFAULT_CLEARANCES, ventPorts: [], restoreConsumedRef: { current: false },
    persistedIndexRef: { current: null }, selectedIndexRef: { current: 0 },
    equipmentComponentsRef: { current: ROWS }, equipmentRebridgeRef: { current: null }, ...over,
  };
}
/** One manual generate on the mocked RU + spatial responses; returns the context and the committed scene. */
async function commit(over: Partial<EquipmentGenerateContext> = {}): Promise<{ ctx: EquipmentGenerateContext; scene: SceneData }> {
  fetchMock.mockImplementation(async (url: string) => (url === P2_URL ? ok(RU) : ok(SPATIAL)));
  const ctx = makeCtx(over);
  await runEquipmentGeneratePath(ctx, "manual", new AbortController(), 1);
  expect(ctx.setError).not.toHaveBeenCalled();
  return { ctx, scene: lastScene(ctx.setSceneData) };
}
const summaryOf = (scene: SceneData): BatteriesInCabinetSummary => scene.equipmentRack!.batteriesInCabinet!;
const summary = (over: Partial<BatteriesInCabinetSummary>): BatteriesInCabinetSummary => ({
  count: 4, required: 4, stringSize: 4, tiers: 2, perTier: [2, 2], zoneHeightMm: 1822.45, clearAboveMm: 1002.45,
  capacity: 8, tiersMax: 4, perTierMax: 2, limitingFactor: "none", stringIntegrity: "whole-strings", stringSizeSource: "total", overflow: 0,
  weightKg: 30, dataGaps: [], notes: [], ...over,
});
/** EBATT-617: the sentence from a real fit (F42, top RU 42, eight 12 V blocks in strings of 4), the real mapping. */
async function sentenceFor(over: Partial<InCabinetFitInput>, extra: Partial<BatteriesInCabinetSummary> = {}): Promise<string> {
  const { scene } = await commit({ form: withForm({}, { batteriesInCabinet: false }) });
  const input: InCabinetFitInput = {
    profile: F42, occupiedStartRus: [42], equipmentWeightKg: 7, battery: BLOCK, clearances: DEFAULT_CLEARANCES,
    required: 8, stringSize: 4, stringSizeSource: "voltage", chemistry: "VRLA", ...over,
  };
  const fit = fitBatteriesBelowEquipment(input);
  return inCabinetSizingSentence({ ...summaryOf(withBatteriesInCabinet(scene, fit, input.battery, input.clearances, 12)), ...extra });
}

beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("inCabinetBatteryInputs — EBATT-606 Sprint 3", () => {
  it("should return null when the box is unticked (case 21)", () => {
    expect(inCabinetBatteryInputs(INITIAL_FORM)).toBeNull();
    expect(inCabinetBatteryInputs(withForm({}, { batteriesInCabinet: false }))).toBeNull();
  });

  it("should reject invalid dims, count and weight with the exact strings (case 22)", () => {
    expect(inCabinetBatteryInputs(withForm({ batteryWidth: "0" }))).toEqual({ ok: false, error: IN_CABINET_DIMS_ERROR });
    for (const batteryCount of ["2.5", "0", "2001"]) {
      expect(inCabinetBatteryInputs(withForm({ batteryCount }))).toEqual({ ok: false, error: IN_CABINET_COUNT_ERROR });
    }
    for (const batteryWeightKg of ["-1", "0"]) {
      expect(inCabinetBatteryInputs(withForm({ batteryWeightKg }))).toEqual({ ok: false, error: IN_CABINET_WEIGHT_ERROR });
    }
    expect(IN_CABINET_COUNT_ERROR).toBe("Battery count must be a whole number from 1 to 2000.");
  });

  it("should map an empty weight and an empty chemistry to null and keep a named chemistry (case 22b)", () => {
    const blank = inCabinetBatteryInputs(withForm({ batteryWeightKg: "" }, { batteryChemistry: "" }));
    expect(blank).toMatchObject({ ok: true, battery: { weightKg: null }, chemistry: null });
    expect(inCabinetBatteryInputs(withForm({}, { batteryChemistry: "VLA" }))).toMatchObject({ ok: true, chemistry: "VLA" });
  });

  it("should derive the string size from voltageDc / block nominal V (operator amendment, A2)", () => {
    expect(deriveStringSize(48, 12, 8)).toEqual({ stringSize: 4, stringSizeSource: "voltage" });
    expect(deriveStringSize(48, 2, 24)).toEqual({ stringSize: 24, stringSizeSource: "voltage" });
    expect(deriveStringSize(48, 12, 6)).toEqual({ stringSize: 6, stringSizeSource: "total" });
    expect(deriveStringSize(48, 5, 8)).toEqual({ stringSize: 8, stringSizeSource: "total" });
    expect(deriveStringSize(48, 0, 8)).toEqual({ stringSize: 8, stringSizeSource: "total" });
  });

  it("should carry the derived string size and fall back to one string at the studio default 2 V (A3)", () => {
    expect(inCabinetBatteryInputs(BIC_FORM)).toEqual({
      ok: true, battery: BLOCK, required: 4, stringSize: 4, stringSizeSource: "voltage", blockNominalV: 12, chemistry: "VRLA",
    });
    expect(inCabinetBatteryInputs(withForm({ batteryNominalVoltage: "2" })))
      .toMatchObject({ ok: true, stringSize: 4, stringSizeSource: "total", blockNominalV: 2 });
  });
});

describe("runEquipmentGeneratePath with batteries in the cabinet — EBATT-606 Sprint 3", () => {
  it("should report invalid dims before any metered POST (case 23)", async () => {
    const ctx = makeCtx({ form: withForm({ batteryWidth: "0" }) });
    await runEquipmentGeneratePath(ctx, "manual", new AbortController(), 1);
    expect(ctx.setError).toHaveBeenCalledWith(IN_CABINET_DIMS_ERROR);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(ctx.setLoading).toHaveBeenCalledWith(false);
  });

  it("should report a blank nominal voltage before any metered POST (#1536)", async () => {
    const ctx = makeCtx({ form: withForm({ batteryNominalVoltage: "" }) });
    await runEquipmentGeneratePath(ctx, "manual", new AbortController(), 1);
    expect(ctx.setError).toHaveBeenCalledWith(IN_CABINET_NOMINAL_V_ERROR);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(ctx.setLoading).toHaveBeenCalledWith(false);
  });

  it("should commit the fit on the scene and keep it across a candidate switch (case 24)", async () => {
    const { ctx, scene } = await commit();
    expect(summaryOf(scene)).toMatchObject({
      count: 4, required: 4, stringSize: 4, stringSizeSource: "voltage", blockNominalV: 12, perTier: [2, 2],
      limitingFactor: "none", stringIntegrity: "whole-strings", overflow: 0, weightKg: 30, notes: [vrlaH2Note(4)],
    });
    const unit = scene.cabinets.find((c) => c.kind === "equipmentRack");
    expect(unit?.kind === "equipmentRack" ? unit.elevation.batteryTiers?.perTier : null).toEqual([2, 2]);
    expect(bodyOf(1).batteryCount).toBe(1);
    const switched = ctx.equipmentRebridgeRef.current!(candidate("layout-2", 3), { length: 8, width: 6, height: 3 }, SPATIAL.roomAnalysis);
    expect(summaryOf(switched).count).toBe(4);
  });

  it("should commit no battery keys when unticked (case 25)", async () => {
    const { scene } = await commit({ form: withForm({}, { batteriesInCabinet: false }) });
    expect("batteriesInCabinet" in scene.equipmentRack!).toBe(false);
    const unit = scene.cabinets.find((c) => c.kind === "equipmentRack");
    expect(unit?.kind === "equipmentRack" && "batteryTiers" in unit.elevation).toBe(false);
    expect(generateBom(scene)).toEqual(equipmentBom(scene));
  });

  it("should append the battery and shelf lines and totals to the equipment BOM (case 26)", async () => {
    const { scene } = await commit();
    const bom = generateBom(scene);
    expect(bom.lineItems.slice(0, -2)).toEqual(equipmentBom(scene)!.lineItems);
    expect(bom.lineItems.slice(-2)).toEqual([
      { category: "battery", model: "Battery", description: "Battery (in equipment cabinet) — 2 tiers below the equipment",
        quantity: 4, dimensions: "173 × 330 × 220 mm", weightKg: 30 },
      { category: "shelf", model: "—", description: "19-inch fixed battery shelf, rated 100 kg (in equipment cabinet)",
        quantity: 2, dimensions: null, weightKg: null },
    ]);
    expect([bom.totalBatteries, bom.totalShelves, bom.totalWeightKg]).toEqual([4, 2, 7 + 120]);
  });

  it("should leave the battery weight and the BOM total null when the weight is unknown (case 27)", async () => {
    const { scene } = await commit({ form: withForm({ batteryWeightKg: "" }) });
    const bom = generateBom(scene);
    expect(bom.lineItems.find((l) => l.category === "battery")?.weightKg).toBeNull();
    expect(bom.totalWeightKg).toBeNull();
    expect(summaryOf(scene).dataGaps).toEqual(["battery-weight"]);
  });

  it("should not record a block voltage for a one-string fallback (A4, Claim ↔ Effect)", async () => {
    const { scene } = await commit({ form: withForm({ batteryNominalVoltage: "2" }) });
    expect(summaryOf(scene).stringSizeSource).toBe("total");
    expect("blockNominalV" in summaryOf(scene)).toBe(false);
    const fit = fitBatteriesBelowEquipment({
      profile: F42, occupiedStartRus: [42], equipmentWeightKg: 7, battery: BLOCK, clearances: DEFAULT_CLEARANCES,
      required: 4, stringSize: 4, stringSizeSource: "total", chemistry: "VRLA",
    });
    expect("blockNominalV" in summaryOf(withBatteriesInCabinet(scene, fit, BLOCK, DEFAULT_CLEARANCES, 12))).toBe(false);
  });
});

/** BUGFIX-1655: the 6 blocks of space are filled — 1 whole string and 2 blocks of the other, which is split. */
const PRODUCTION = "Space for 6 blocks below the equipment (3 tiers × 2 blocks, limited by height); 1 whole string of 2 "
  + "(4 × 12 V blocks each) and 2 blocks of another placed in the cabinet: 3 tiers × 2 blocks; 1 string is split: 2 of its 4 "
  + "blocks in the equipment cabinet, 2 in the battery cabinet, joined by an inter-cabinet battery link; 2 in 1 separate cabinet";

describe("inCabinetSizingSentence — EBATT-606 Sprint 3 (case 28)", () => {
  it("should name blocks for one string (28a)", async () => {
    const { scene } = await commit();
    expect(inCabinetSizingSentence(summaryOf(scene))).toBe("4 of 4 blocks fit in the cabinet: 2 tiers × 2 blocks");
  });

  it("should split the one string that does not fit at the data-centre clearances (28b, BUGFIX-1655)", async () => {
    const { scene } = await commit({ currentClearances: DC_CLEARANCES });
    expect(summaryOf(scene)).toMatchObject({ count: 3, splitBlocks: 3, overflow: 1 });
    const sentence = inCabinetSizingSentence(summaryOf(scene));
    expect(sentence).toBe("Space for 3 blocks below the equipment (3 tiers × 1 block, limited by height); 3 of 4 blocks "
      + "placed in the cabinet: 3 tiers × 1 block; 1 string is split: 3 of its 4 blocks in the equipment cabinet, 1 outside it; "
      + "1 in separate battery cabinets");
    expect(sentence).not.toContain("strings are not split");
  });

  it("should name strings and the block voltage when several strings are required (28c)", () => {
    const b = summary({ count: 6, required: 8, tiers: 3, perTier: [2, 2, 2], stringSizeSource: "voltage", blockNominalV: 12,
      limitingFactor: "height", capacity: 6, tiersMax: 3, stringIntegrity: "split-string", splitBlocks: 2, overflow: 2,
      overflowCabinets: 1 });
    expect(inCabinetSizingSentence(b)).toBe(PRODUCTION);
    expect(PRODUCTION).not.toContain("strings are not split");
  });

  it("should name 2 of 3 strings from a real fit (28d)", async () => {
    const { scene } = await commit({ form: withForm({}, { batteriesInCabinet: false }) });
    const fit = fitBatteriesBelowEquipment({
      profile: F42, occupiedStartRus: [42], equipmentWeightKg: 7, battery: BLOCK, clearances: DEFAULT_CLEARANCES,
      required: 12, stringSize: 4, stringSizeSource: "voltage", chemistry: "VRLA",
    });
    const b = summaryOf(withBatteriesInCabinet(scene, fit, BLOCK, DEFAULT_CLEARANCES, 12));
    expect(inCabinetSizingSentence(b)).toBe(
      "Space for 8 blocks below the equipment (4 tiers × 2 blocks, limited by height); 2 of 3 strings (4 × 12 V blocks each) "
      + "placed in the cabinet: 4 tiers × 2 blocks; 4 in separate battery cabinets");
  });

  it("should list uneven tiers for one string (28e)", () => {
    const b = summary({ count: 7, required: 7, stringSize: 7, perTier: [4, 3] });
    expect(inCabinetSizingSentence(b)).toBe("7 of 7 blocks fit in the cabinet: 2 tiers (4 + 3 blocks)");
  });
});

const BOUND = "1 of 2 strings (4 × 12 V blocks each) placed in the cabinet";
describe("inCabinetSizingSentence — EBATT-617 capacity and binding constraint", () => {
  it.each<[string, Partial<InCabinetFitInput>, Partial<BatteriesInCabinetSummary>, string]>([
    ["should state the space limited by height and the split string (6a production)",
      { occupiedStartRus: [41], clearances: P300 }, { overflowCabinets: 1 }, PRODUCTION],
    ["should state the space limited by shelf load (6b)", { battery: { ...BLOCK, weightKg: 60 } }, {},
      `Space for 4 blocks below the equipment (4 tiers × 1 block, limited by shelf load, 100 kg per tier); ${BOUND}: 4 tiers × 1 block; 4 in separate battery cabinets`],
    ["should omit the tier grid when the cabinet load caps the space (6c)", { equipmentWeightKg: 470 }, {},
      `Space for 4 blocks below the equipment (limited by cabinet load rating); ${BOUND}: 2 tiers × 2 blocks; 4 in separate battery cabinets`],
    ["should state the cabinet load and fill it with one split string (6d, BUGFIX-1655)", { equipmentWeightKg: 390 }, {},
      "Space for 7 blocks below the equipment (limited by cabinet load rating); 1 whole string of 2 (4 × 12 V blocks each) and 3 blocks of another placed in the cabinet: 4 tiers (2 + 2 + 2 + 1 blocks); 1 string is split: 3 of its 4 blocks in the equipment cabinet, 1 outside it; 1 in separate battery cabinets"],
    ["should state no space and drop the string note when the block is too wide (6e)", { battery: { ...BLOCK, widthMm: 420 }, required: 4 }, {},
      "No space for a block below the equipment (limited by shelf plan area); 0 of 4 blocks placed in the cabinet; 4 in separate battery cabinets"],
    ["should state no space when the block is too tall for the zone (6f)", { battery: { ...BLOCK, heightMm: 1700 }, required: 4 }, {},
      "No space for a block below the equipment (limited by height); 0 of 4 blocks placed in the cabinet; 4 in separate battery cabinets"],
    ["should keep the vented reason after the placed count with no space clause (6g)", { chemistry: "VLA" }, {},
      "0 of 2 strings (4 × 12 V blocks each) placed in the cabinet (limited by vented chemistry); 8 in separate battery cabinets"],
    ["should say fit with no space clause when every string fits (6h)", {}, {},
      "2 of 2 strings (4 × 12 V blocks each) fit in the cabinet: 4 tiers × 2 blocks"],
  ])("%s", async (_name, over, extra, expected) => {
    expect(await sentenceFor(over, extra)).toBe(expected);
  });

  it("should not attach the height reason to the placed layout (6a, the finding)", async () => {
    expect(await sentenceFor({ occupiedStartRus: [41], clearances: P300 }, { overflowCabinets: 1 }))
      .not.toContain("2 tiers × 2 blocks (limited by height)");
  });
});

/** #1536: [label, form patch, expected refusal or null when accepted]. The bounds are the save schema's. */
const D = String(STUDIO_BATTERY_MAX_DIMENSION_MM), W = String(STUDIO_BATTERY_MAX_WEIGHT_KG), V = String(STUDIO_BATTERY_MAX_NOMINAL_V);
const BOUND_ROWS: [string, Partial<FormState>, string | null][] = [
  ...(["batteryWidth", "batteryDepth", "batteryHeight"] as const).flatMap((k): [string, Partial<FormState>, string | null][] => [
    [`${k} at ${D}`, { [k]: D }, null], [`${k} at ${D}.01`, { [k]: `${D}.01` }, IN_CABINET_DIMS_ERROR],
  ]),
  [`weight at ${W}`, { batteryWeightKg: W }, null],
  [`weight at ${W}.01`, { batteryWeightKg: `${W}.01` }, IN_CABINET_WEIGHT_ERROR],
  [`nominal V at ${V}`, { batteryNominalVoltage: V }, null],
  [`nominal V at ${V}.01`, { batteryNominalVoltage: `${V}.01` }, IN_CABINET_NOMINAL_V_ERROR],
  ...["", "0", "abc", "-12"].map((v): [string, Partial<FormState>, string | null] =>
    [`nominal V "${v}"`, { batteryNominalVoltage: v }, IN_CABINET_NOMINAL_V_ERROR]),
];
/** Each earlier refusal still wins over a blank nominal V (order dims, count, weight, nominal V). */
const ORDER_ROWS: [string, Partial<FormState>, string][] = [
  ["width 2001 + blank V", { batteryWidth: "2001", batteryNominalVoltage: "" }, IN_CABINET_DIMS_ERROR],
  ["count 0 + blank V", { batteryCount: "0", batteryNominalVoltage: "" }, IN_CABINET_COUNT_ERROR],
  ["weight 1001 + blank V", { batteryWeightKg: "1001", batteryNominalVoltage: "" }, IN_CABINET_WEIGHT_ERROR],
];

describe("inCabinetBatteryInputs bounds — EBATT-BUGFIX-1536", () => {
  it("should name the save schema's ranges in the exact strings (Claim ↔ Effect)", () => {
    expect(IN_CABINET_DIMS_ERROR).toBe("Battery width, depth and height must be positive numbers up to 2000 mm.");
    expect(IN_CABINET_WEIGHT_ERROR).toBe("Battery weight must be a positive number up to 1000 kg, or empty if unknown.");
    expect(IN_CABINET_NOMINAL_V_ERROR).toBe("Battery nominal voltage must be a positive number up to 1500 V.");
  });

  it.each(BOUND_ROWS)("should gate %s at the save schema's bound", (_label, patch, expected) => {
    const r = inCabinetBatteryInputs(withForm(patch));
    expect(r === null ? null : r.ok ? null : r.error).toBe(expected);
    expect(r).not.toBeNull();
  });

  it.each(ORDER_ROWS)("should keep the existing refusal first for %s", (_label, patch, expected) => {
    expect(inCabinetBatteryInputs(withForm(patch))).toEqual({ ok: false, error: expected });
  });

  it.each(["in-cabinet", "racks"] as const)("should accept exactly what the save schema stores (%s parity)", (batteryEnclosure) => {
    for (const [label, patch] of [...BOUND_ROWS, ...ORDER_ROWS]) {
      const form = withForm(patch, { batteryEnclosure });
      const gateOk = inCabinetBatteryInputs(form)?.ok === true;
      const stored = storedBatteries(form).batteriesInCabinet;
      if (batteryEnclosure === "racks") expect(stored?.separateRacks, label).toBe(true);
      expect(studioBatteriesInCabinetSchema.safeParse(stored).success, label).toBe(gateOk);
    }
  });
});
