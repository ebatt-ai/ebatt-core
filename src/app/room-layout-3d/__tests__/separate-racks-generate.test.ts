/** EBATT-626 (ENCLRACK) Sprint 4 cases 24–32: Generate sizes with the unmetered rack engine, then places the cabinet and K
 *  racks with one spatial POST. Harness copied from enclosure-generate.test.ts (the spatial stub dispatches as route.ts).
 *  Racks cases use 10 × 8 × 3 m: 8 × 6 places only 3 of RACK_CONFIG's 4 racks (separate-racks.test.ts:34). */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import fixture from "@/__tests__/calculations/fixtures/ru-slotting/components.json";
import { RACK_CONFIG, RACK_FRAME } from "@/lib/3d/__tests__/fixtures/scene-golden-inputs";
import { inCabinetSizingSentence } from "@/lib/3d/bom-battery-in-cabinet";
import { generateBom } from "@/lib/3d/bom-generator";
import { equipmentBom } from "@/lib/3d/bom-lines";
import { DEFAULT_CLEARANCES, type CabinetTemplate } from "@/lib/3d/cabinet-templates";
import { checkSceneInvariants } from "@/lib/3d/scene-invariants";
import { enclosureFootprintM } from "@/lib/3d/separate-enclosures";
import { rackFootprintM, separateRacksSizingSentence } from "@/lib/3d/separate-racks";
import type { SceneData } from "@/lib/3d/spatial-bridge";
import { EQUIPMENT_RACK_PROFILES } from "@/lib/calculations/shared/equipment-rack-profiles";
import type { RackConfigResult } from "@/lib/calculations/shared/rack-config-types";
import type { RuSlottingResult } from "@/lib/calculations/shared/ru-slotting-types";
import type { PowerComponentInput } from "@/lib/components/types";
import type { ProjectContext } from "@/lib/project-context/types";
import { optimizeEnclosureLayout } from "@/lib/spatial/enclosure-layout";
import { optimizeLayout } from "@/lib/spatial/layout-optimizer";
import { optimizationInputSchema } from "@/lib/spatial/schemas";
import type { LayoutCandidate, LayoutOptimizationResult } from "@/lib/spatial/types";
import { optimizeWallMountLayout } from "@/lib/spatial/wall-mount-layout";
import { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import { INITIAL_EQUIPMENT_FORM, type EquipmentFormState } from "../equipment-mode";
import { equipmentSpatialBody, runEquipmentGeneratePath, type EquipmentGenerateContext } from "../generate-paths/equipment-generate";
import { RACK_FRAME_MISSING_ERROR } from "../generate-paths/separate-racks-sizing";
import { validateRackDesignForm } from "../rack-mode";

const ROWS = fixture as unknown as PowerComponentInput[];
const asMock = (fn: unknown): Mock => fn as Mock;
const RACKS_URL = "/api/v1/racks/optimize";
const P2_URL = "/api/v1/equipment-racks/optimize";
const SPATIAL_URL = "/api/v1/spatial/optimize";
const SHELF = "test-shelf-agnostic-1u-6pos";
const METER = "generic-meter-panel-1u";
const ROOM = { length: 8, width: 6, height: 3 };
const ROOM10 = { length: 10, width: 8, height: 3 };
const profileOf = (id: string) => EQUIPMENT_RACK_PROFILES.find((p) => p.id === id)!;
/** enclosure-generate.test.ts's case-4 template, F and K_OVERFLOW (for case 32). */
const CASE4_TEMPLATE: CabinetTemplate = { name: "Custom (600×600×1200)", type: "floor_standing", width: 600, depth: 600,
  height: 1200, wall_thickness: 3, compartments: 1 };
const [F, K_OVERFLOW] = [3, 8];
/** The S3 RackConfigResult literal (separate-racks-sizing.test.ts), copied; "frame-2" has no row here. K = RACK_CONFIG.racksNeeded = 4. */
const CONFIG2 = { ...RACK_CONFIG, id: "rack-config-2", frameId: "frame-2", frameName: "Frame Two" };
const RACK_RESULT: RackConfigResult = { candidates: [RACK_CONFIG, CONFIG2],
  stats: { framesConsidered: 2, framesFeasible: 2, pruned: { tier_ventilation: 1 } }, requestedCount: 110 };
const [K, SET] = [RACK_CONFIG.racksNeeded, { config: RACK_CONFIG, frame: RACK_FRAME }];

const eq = (o: Partial<EquipmentFormState> = {}): EquipmentFormState => ({
  ...INITIAL_EQUIPMENT_FORM, moduleComponentId: "eltek-flatpack2-48-2000-he", panelQuantities: { [METER]: "1" },
  batteriesInCabinet: true, batteryChemistry: "VRLA", batteryEnclosure: "racks", enclosureCount: "", ...o,
});
const formWith = (o: Partial<EquipmentFormState> = {}, f: Partial<FormState> = {}): FormState => ({
  ...INITIAL_FORM, designMode: "equipment", roomLength: "8", roomWidth: "6", roomHeight: "3",
  batteryWidth: "173", batteryDepth: "330", batteryHeight: "220", batteryCount: "16", batteryNominalVoltage: "12",
  batteryWeightKg: "30", equipment: eq(o), ...f,
});
const racksForm = (o: Partial<EquipmentFormState> = {}, f: Partial<FormState> = {}): FormState =>
  formWith(o, { roomLength: "10", roomWidth: "8", ...f });

const RU: RuSlottingResult = {
  candidates: [{
    id: "elevation-1", profileId: "wall-12u-600", templateId: "compact-wall",
    slots: [
      { startRu: 12, ruHeight: 1, componentId: METER, componentType: "meter_panel", label: METER, quantity: 1 },
      { startRu: 11, ruHeight: 1, componentId: SHELF, componentType: "subrack", label: SHELF, quantity: 1, modulesFitted: 4 },
    ],
    usedRu: 2, freeRu: 10, totalWeightKg: 12, totalHeatW: 300, moduleCount: 4, subrackCount: 1, rectifierKwInstalled: 8,
    scores: { heavyLow: 0.5, meterErgonomics: 0.9, contiguity: 1, headroom: 0.8, heatMargin: 0.5, composite: 0.7 },
    reviewStatus: "unreviewed", dataGaps: [],
  }], stats: { evaluated: 3, feasible: 1, pruned: {} },
  demandResolved: { moduleCount: 4, subrackCount: 1, rectifierKwInstalled: 8 },
};
/** FB-S2-2: the bridge rejects an elevation of another profile, so floor-24u-600 gets RU at its own top RUs. */
const RU_FLOOR: RuSlottingResult = { ...RU, candidates: [{ ...RU.candidates[0], profileId: "floor-24u-600", freeRu: 22,
  slots: RU.candidates[0].slots.map((s) => ({ ...s, startRu: s.startRu + 12 })) }] };
const p2For = (b: string): RuSlottingResult => ((JSON.parse(b) as { profileIds?: string[] }).profileIds?.[0] === "floor-24u-600" ? RU_FLOOR : RU);

const ok = (result: unknown): Response =>
  ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ success: true, result }) }) as unknown as Response;
/** route.ts:122-126, in-process. */
function spatial(body: string): LayoutOptimizationResult {
  const parsed = optimizationInputSchema.parse(JSON.parse(body));
  return parsed.enclosures ? optimizeEnclosureLayout({ ...parsed, enclosures: parsed.enclosures })
    : parsed.firstUnit?.mount === "wall" ? optimizeWallMountLayout(parsed) : optimizeLayout(parsed);
}
const fetchMock = vi.fn(async (url: string, init: RequestInit) => (url === RACKS_URL ? ok(RACK_RESULT)
  : url === P2_URL ? ok(p2For(init.body as string)) : ok(spatial(init.body as string))));
const urls = (): string[] => fetchMock.mock.calls.map((c) => c[0]);
const bodyOf = (call: number): Record<string, unknown> => JSON.parse(fetchMock.mock.calls[call][1].body as string);
const lastScene = (fn: unknown): SceneData => asMock(fn).mock.calls.at(-1)![0] as SceneData;
const lastResult = (fn: unknown): LayoutOptimizationResult => asMock(fn).mock.calls.at(-1)![0] as LayoutOptimizationResult;

function makeCtx(form: FormState, over: Partial<EquipmentGenerateContext> = {}): EquipmentGenerateContext {
  return {
    form, setError: vi.fn(), setLoading: vi.fn(), setRegenerating: vi.fn(),
    manualInFlightRef: { current: true }, runSeqRef: { current: 1 }, setResult: vi.fn(), setSelectedIndex: vi.fn(),
    setAnonQuota: vi.fn(), setSceneData: vi.fn(), onSceneCommitted: vi.fn(),
    project: { id: "p" } as unknown as ProjectContext, patchContextDebounced: vi.fn(),
    currentClearances: DEFAULT_CLEARANCES, ventPorts: [], restoreConsumedRef: { current: false },
    persistedIndexRef: { current: null }, selectedIndexRef: { current: 0 },
    equipmentComponentsRef: { current: ROWS }, equipmentRebridgeRef: { current: null },
    getSelectedCabinetTemplate: undefined, rackFrames: [RACK_FRAME], ...over,
  };
}
const run = (ctx: EquipmentGenerateContext): Promise<void> => runEquipmentGeneratePath(ctx, "manual", new AbortController(), 1);
/** Runs a racks Generate and returns the committed scene and the result. */
type Generated = { ctx: EquipmentGenerateContext; scene: SceneData; result: LayoutOptimizationResult; best: LayoutCandidate };
async function generated(form: FormState): Promise<Generated> {
  const ctx = makeCtx(form);
  await run(ctx);
  expect(ctx.setError).not.toHaveBeenCalledWith(expect.any(String));
  const result = lastResult(ctx.setResult);
  return { ctx, scene: lastScene(ctx.setSceneData), result, best: result.bestCandidate ?? result.candidates[0] };
}
const openRacks = (s: SceneData) => s.cabinets.slice(1);

beforeEach(() => { vi.stubGlobal("fetch", fetchMock); });
afterEach(() => { vi.unstubAllGlobals(); fetchMock.mockClear(); });

describe("runEquipmentGeneratePath — EBATT-626 refusals spend no metered use (cases 24, 27, 28)", () => {
  it("should refuse a missing battery weight with rack mode's error and make no request (case 24)", async () => {
    const form = racksForm({}, { batteryWeightKg: "" });
    const [ctx, v] = [makeCtx(form), validateRackDesignForm(form)];
    await run(ctx);
    const error = v.ok ? "(accepted)" : v.error;
    expect(error).toMatch(/^Open-rack design needs a battery weight \(kg\)/);
    expect(ctx.setError).toHaveBeenCalledWith(error);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["no feasible configuration for the family (case 27)", { rackFrameId: "no-such" }, {}, /^No feasible rack configuration — /],
    ["no open-frame rows in the context (case 28)", {}, { rackFrames: undefined }, RACK_FRAME_MISSING_ERROR],
  ] as const)("should stop after the sizing request on %s", async (_name, f, over, error) => {
    const ctx = makeCtx(racksForm({}, f), over);
    await run(ctx);
    const shown = asMock(ctx.setError).mock.calls.at(-1)![0] as string; // setError(error, cta): cta is undefined here
    if (typeof error === "string") expect(shown).toBe(error); else expect(shown).toMatch(error);
    expect(urls()).toEqual([RACKS_URL]);
    expect(ctx.setSceneData).not.toHaveBeenCalled();
  });
});

describe("runEquipmentGeneratePath — EBATT-626 the cabinet plus K open racks (cases 25, 26, 29)", () => {
  it("should size, then place the floor cabinet and K racks with one spatial POST (cases 25, 29)", async () => {
    const { ctx, scene, result, best } = await generated(racksForm({ profileId: "floor-24u-600" }));
    expect(best.positions).toHaveLength(1 + K); // precondition: all K racks place in 10 × 8 m
    expect(urls()).toEqual([RACKS_URL, P2_URL, SPATIAL_URL]);
    const encl = { footprint: rackFootprintM(SET), count: K };
    expect(bodyOf(2)).toEqual(equipmentSpatialBody(ROOM10, profileOf("floor-24u-600"), 48, "balanced", 1, encl));
    expect("firstUnit" in bodyOf(2)).toBe(false);
    expect(scene.cabinets).toHaveLength(1 + K);
    expect(openRacks(scene).map((u) => u.kind === "openRack" && u.rack.frameId)).toEqual(Array(K).fill(RACK_CONFIG.frameId));
    expect(checkSceneInvariants(scene, { count: 1 + K, candidate: best })).toEqual([]);

    // Case 29 (D1): a candidate switch re-bridges in memory with the captured rack set — no new request.
    expect(result.candidates.length).toBeGreaterThanOrEqual(2);
    const [n, other] = [fetchMock.mock.calls.length, result.candidates[1]];
    const switched = ctx.equipmentRebridgeRef.current!(other, ROOM10, result.roomAnalysis);
    expect(switched.cabinets).toHaveLength(1 + (other.positions.length - 1));
    expect(openRacks(switched).every((u) => u.kind === "openRack")).toBe(true);
    expect(fetchMock.mock.calls.length).toBe(n);
  });

  it("should hang the wall cabinet and send the racks as enclosures in the same body (case 26)", async () => {
    const { scene, best } = await generated(racksForm({ profileId: "wall-12u-600" }));
    expect(best.positions).toHaveLength(1 + K);
    expect(bodyOf(2)).toMatchObject({ firstUnit: { mount: "wall" }, enclosures: { count: K } });
    expect(checkSceneInvariants(scene, { count: 1 + K, candidate: best })).toEqual([]);
  });
});

describe("generateBom — EBATT-626 the rack lines through the panel's path (cases 30–31)", () => {
  it("should list one frame line × K, the seated blocks and the frame weight in the total (case 30)", async () => {
    const { scene } = await generated(racksForm({ profileId: "floor-24u-600" }));
    const bom = generateBom(scene);
    expect(bom.lineItems.filter((l) => l.category === "frame").map((l) => l.quantity)).toEqual([K]);
    expect(bom.lineItems.some((l) => l.description === "Battery cabinet beside the equipment cabinet")).toBe(false);
    const seated = openRacks(scene).reduce((s, u) => s + u.batteryCount, 0);
    expect(seated).toBe(16);
    expect(bom.totalBatteries).toBe(0 + seated); // the equipment contributes no blocks
    expect(bom.totalWeightKg).toBe(equipmentBom(scene)!.totalWeightKg! + 30 * seated + 178 * K);
    expect(bom.totalWeightKg).toBe(12 + 30 * 16 + 178 * 4); // 1204
    const summary = scene.equipmentRack!.batteriesInCabinet!;
    expect(inCabinetSizingSentence(summary)).toBe(separateRacksSizingSentence(summary, summary.separateRacks!));
    expect(inCabinetSizingSentence(summary)).toMatch(/^16 blocks on separate open racks: 4 × /);
  });

  it("should report no total weight when the frame weight is unknown (case 31)", async () => {
    const ctx = makeCtx(racksForm({ profileId: "floor-24u-600" }), { rackFrames: [{ ...RACK_FRAME, frame_weight_kg: null }] });
    await run(ctx);
    expect(generateBom(lastScene(ctx.setSceneData)).totalWeightKg).toBeNull();
  });
});

describe("runEquipmentGeneratePath — EBATT-626 the other paths are unchanged (case 32)", () => {
  const wall = profileOf("wall-12u-600");
  it.each([
    ["separate enclosures", { batteryEnclosure: "separate" }, { footprint: enclosureFootprintM(CASE4_TEMPLATE), count: F }, 1],
    ["in-cabinet", { batteryEnclosure: undefined, enclosureCount: undefined }, undefined, 1 + K_OVERFLOW],
  ] as const)("should send the declared body and never size racks for %s", async (_name, o, encl, slots) => {
    const form = formWith(o);
    await run(makeCtx(form, { getSelectedCabinetTemplate: () => CASE4_TEMPLATE }));
    expect(urls()).toEqual([P2_URL, SPATIAL_URL]); // never RACKS_URL
    expect(fetchMock.mock.calls[1][1].body).toBe(JSON.stringify(equipmentSpatialBody(ROOM, wall, 48, form.sectorPreset, slots, encl, true)));
  });
});
