/** EBATT-624 (ENCLUI) Sprint 2: the generate path sends `enclosures`, and the mode key keeps the cabinet fields
 *  (spec §5 Sprint 2 cases 10–17). The harness is copied from equipment-generate.test.ts, not imported. The spatial
 *  response is real: the stub parses the body and dispatches exactly as route.ts does (enclosures → wall → battery). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import fixture from "@/__tests__/calculations/fixtures/ru-slotting/components.json";
import { DEFAULT_CLEARANCES, type CabinetTemplate } from "@/lib/3d/cabinet-templates";
import { checkSceneInvariants } from "@/lib/3d/scene-invariants";
import {
  enclosureFootprintM, SEPARATE_COUNT_ERROR, SEPARATE_ENCLOSURE_PICK_ERROR, separateFitsNoneError,
} from "@/lib/3d/separate-enclosures";
import type { SceneData } from "@/lib/3d/spatial-bridge";
import { EQUIPMENT_RACK_PROFILES } from "@/lib/calculations/shared/equipment-rack-profiles";
import type { RuSlottingResult } from "@/lib/calculations/shared/ru-slotting-types";
import type { PowerComponentInput } from "@/lib/components/types";
import type { ProjectContext } from "@/lib/project-context/types";
import { optimizeEnclosureLayout } from "@/lib/spatial/enclosure-layout";
import { optimizeLayout } from "@/lib/spatial/layout-optimizer";
import { optimizationInputSchema } from "@/lib/spatial/schemas";
import type { LayoutOptimizationResult } from "@/lib/spatial/types";
import { optimizeWallMountLayout } from "@/lib/spatial/wall-mount-layout";
import { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import { INITIAL_EQUIPMENT_FORM, type EquipmentFormState } from "../equipment-mode";
import {
  equipmentSpatialBody, runEquipmentGeneratePath, type EquipmentGenerateContext,
} from "../generate-paths/equipment-generate";
import { modeInputsKey, type ModeKeyExtras } from "../mode-scene-cache";

const ROWS = fixture as unknown as PowerComponentInput[];
const asMock = (fn: unknown): Mock => fn as Mock;
const P2_URL = "/api/v1/equipment-racks/optimize";
const SPATIAL_URL = "/api/v1/spatial/optimize";
const SHELF = "test-shelf-agnostic-1u-6pos";
const METER = "generic-meter-panel-1u";
const ROOM = { length: 8, width: 6, height: 3 };
const profileOf = (id: string) => EQUIPMENT_RACK_PROFILES.find((p) => p.id === id)!;
/** The S1 case-4 design: Custom 600×600×1200, 16 × 173×330×220 mm, 30 kg; F pinned in separate-enclosures.test.ts. */
const CASE4_TEMPLATE: CabinetTemplate = {
  name: "Custom (600×600×1200)", type: "floor_standing", width: 600, depth: 600, height: 1200, wall_thickness: 3, compartments: 1,
};
const F = 3;
/** JSON.stringify of the in-cabinet overflow spatial body (wall-12u-600, box ticked, 16 blocks ⇒ 1 + 8 slots), captured
 *  on the pre-change tree (17bc181f) through runEquipmentGeneratePath before any EBATT-624 Sprint 2 edit. */
const PRE_CHANGE_OVERFLOW_BODY = '{"room":{"length":8,"width":6,"height":3},"batteryWidth":0.6,"batteryDepth":0.45,"batteryHeight":1.8834000000000002,"batteryCount":9,"systemVoltage":48,"weights":{"spaceUtilization":0.4,"accessibility":0.3,"compliance":0.3},"firstUnit":{"mount":"wall"}}';
const K_OVERFLOW = 8;

const eq = (o: Partial<EquipmentFormState> = {}): EquipmentFormState => ({
  ...INITIAL_EQUIPMENT_FORM, moduleComponentId: "eltek-flatpack2-48-2000-he", panelQuantities: { [METER]: "1" },
  batteriesInCabinet: true, batteryChemistry: "VRLA", batteryEnclosure: "separate", enclosureCount: "", ...o,
});
const formWith = (o: Partial<EquipmentFormState> = {}, f: Partial<FormState> = {}): FormState => ({
  ...INITIAL_FORM, designMode: "equipment", roomLength: "8", roomWidth: "6", roomHeight: "3",
  batteryWidth: "173", batteryDepth: "330", batteryHeight: "220", batteryCount: "16", batteryNominalVoltage: "12",
  batteryWeightKg: "30", equipment: eq(o), ...f,
});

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
  }],
  stats: { evaluated: 3, feasible: 1, pruned: {} },
  demandResolved: { moduleCount: 4, subrackCount: 1, rectifierKwInstalled: 8 },
};
/** FB-S2-2: the bridge rejects an elevation of another profile, so floor-24u-600 gets RU at its own top RUs. */
const RU_FLOOR: RuSlottingResult = { ...RU, candidates: [{ ...RU.candidates[0], profileId: "floor-24u-600", freeRu: 22,
  slots: RU.candidates[0].slots.map((s) => ({ ...s, startRu: s.startRu + 12 })) }] };
const p2For = (body: string): RuSlottingResult =>
  ((JSON.parse(body) as { profileIds?: string[] }).profileIds?.[0] === "floor-24u-600" ? RU_FLOOR : RU);

const ok = (result: unknown): Response =>
  ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ success: true, result }) }) as unknown as Response;
/** route.ts:122-126, in-process. */
function spatial(body: string): LayoutOptimizationResult {
  const parsed = optimizationInputSchema.parse(JSON.parse(body));
  return parsed.enclosures ? optimizeEnclosureLayout({ ...parsed, enclosures: parsed.enclosures })
    : parsed.firstUnit?.mount === "wall" ? optimizeWallMountLayout(parsed) : optimizeLayout(parsed);
}
const fetchMock = vi.fn(async (url: string, init: RequestInit) =>
  (url === P2_URL ? ok(p2For(init.body as string)) : ok(spatial(init.body as string))));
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
    getSelectedCabinetTemplate: () => CASE4_TEMPLATE, ...over,
  };
}
const run = (ctx: EquipmentGenerateContext): Promise<void> =>
  runEquipmentGeneratePath(ctx, "manual", new AbortController(), 1);

beforeEach(() => { vi.stubGlobal("fetch", fetchMock); });
afterEach(() => { vi.unstubAllGlobals(); fetchMock.mockClear(); });

describe("runEquipmentGeneratePath — EBATT-624 separate errors before any POST (cases 10–11)", () => {
  it("should ask for an enclosure and make no request when no template getter is wired (case 10)", async () => {
    const ctx = makeCtx(formWith(), { getSelectedCabinetTemplate: undefined });
    await run(ctx);
    expect(ctx.setError).toHaveBeenCalledWith(SEPARATE_ENCLOSURE_PICK_ERROR);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("should reject a typed count of 0 and an enclosure no block fits, with no request (case 11)", async () => {
    const bad = makeCtx(formWith({ enclosureCount: "0" }));
    await run(bad);
    expect(bad.setError).toHaveBeenCalledWith(SEPARATE_COUNT_ERROR);
    const small: CabinetTemplate = { ...CASE4_TEMPLATE, name: "Custom (200×200×300)", width: 200, depth: 200, height: 300 };
    const tiny = makeCtx(formWith(), { getSelectedCabinetTemplate: () => small });
    await run(tiny);
    expect(tiny.setError).toHaveBeenCalledWith(separateFitsNoneError("Custom (200×200×300)"));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("runEquipmentGeneratePath — EBATT-624 one spatial POST with enclosures (cases 12–14)", () => {
  it("should send one body with enclosures and draw the cabinet plus F enclosures on validated slots (cases 12, 14)", async () => {
    const form = formWith({ profileId: "floor-24u-600" });
    const ctx = makeCtx(form);
    await run(ctx);
    expect(ctx.setError).not.toHaveBeenCalledWith(expect.any(String));
    expect(urls()).toEqual([P2_URL, SPATIAL_URL]);
    const encl = { footprint: enclosureFootprintM(CASE4_TEMPLATE), count: F };
    expect(bodyOf(1)).toEqual(equipmentSpatialBody(ROOM, profileOf("floor-24u-600"), 48, form.sectorPreset, 1, encl, true));
    expect(bodyOf(1)).toMatchObject({ batteryCount: 1 });
    expect("firstUnit" in bodyOf(1)).toBe(false);
    const scene = lastScene(ctx.setSceneData);
    const result = lastResult(ctx.setResult);
    expect(scene.cabinets).toHaveLength(1 + F);
    expect(checkSceneInvariants(scene, { count: 1 + F, candidate: result.bestCandidate! })).toEqual([]);
    expect(scene.equipmentRack!.batteriesInCabinet!.separate).toEqual({ fit: F, chosen: F });

    // Case 14 (D1): a candidate switch re-bridges in memory — 1 + F units, no new request.
    expect(result.candidates.length).toBeGreaterThan(1);
    const calls = fetchMock.mock.calls.length;
    const switched = ctx.equipmentRebridgeRef.current!(result.candidates[1], ROOM, result.roomAnalysis);
    expect(switched.cabinets).toHaveLength(1 + F);
    expect(checkSceneInvariants(switched, { count: 1 + F, candidate: result.candidates[1] })).toEqual([]);
    expect(fetchMock.mock.calls.length).toBe(calls);
  });

  it("should hang a wall cabinet and send enclosures in the same body (case 13)", async () => {
    const ctx = makeCtx(formWith());
    await run(ctx);
    expect(urls()).toEqual([P2_URL, SPATIAL_URL]);
    expect(bodyOf(1)).toMatchObject({ batteryCount: 1, firstUnit: { mount: "wall" },
      enclosures: { footprint: enclosureFootprintM(CASE4_TEMPLATE), count: F } });
    const scene = lastScene(ctx.setSceneData);
    expect(checkSceneInvariants(scene, { count: 1 + F, candidate: lastResult(ctx.setResult).bestCandidate! })).toEqual([]);
  });
});

describe("runEquipmentGeneratePath — EBATT-624 the in-cabinet overflow body declares its units (case 15)", () => {
  const wall = profileOf("wall-12u-600");
  it("should send the declared overflow body (today's bytes plus batteryUnits)", async () => {
    const form = formWith({ batteryEnclosure: undefined, enclosureCount: undefined });
    await run(makeCtx(form));
    const raw = fetchMock.mock.calls[1][1].body as string;
    expect(raw).toBe(JSON.stringify(equipmentSpatialBody(ROOM, wall, 48, form.sectorPreset, 1 + K_OVERFLOW, undefined, true)));
    expect(JSON.stringify(equipmentSpatialBody(ROOM, wall, 48, form.sectorPreset, 1 + K_OVERFLOW))).toBe(PRE_CHANGE_OVERFLOW_BODY);
    expect("enclosures" in bodyOf(1)).toBe(false);
    expect(bodyOf(1)).toMatchObject({ batteryUnits: { kind: "enclosed" } });
  });

  it("should send today's single-slot body when the box is unticked, even with separate chosen", async () => {
    const form = formWith({ batteriesInCabinet: false });
    await run(makeCtx(form));
    const raw = fetchMock.mock.calls[1][1].body as string;
    expect(raw).toBe(JSON.stringify(equipmentSpatialBody(ROOM, wall, 48, form.sectorPreset, 1)));
    expect("enclosures" in bodyOf(1)).toBe(false);
  });
});

describe("modeInputsKey — EBATT-624 the cabinet fields in separate mode (cases 16–17)", () => {
  const X: ModeKeyExtras = { chargerEnvelope: null, dcSendSavedAt: null };
  const keyOf = (form: FormState): string => modeInputsKey(form, "equipment", X);
  const CABINET_EDITS: Partial<FormState>[] = [{ cabinetId: "cab-x" }, { cabinetMode: "custom" }, { customCabinetWidth: "900" }];

  it.each(CABINET_EDITS)("should key %j while separate enclosures are chosen (case 16)", (edit) => {
    expect(keyOf(formWith({}, edit))).not.toBe(keyOf(formWith()));
  });

  it("should ignore includeCharger while separate enclosures are chosen (case 16)", () => {
    expect(keyOf(formWith({}, { includeCharger: !INITIAL_FORM.includeCharger }))).toBe(keyOf(formWith()));
  });

  it.each([
    ["in-cabinet, ticked", { batteryEnclosure: undefined }],
    ["unticked", { batteriesInCabinet: false, batteryEnclosure: undefined }],
    ["unticked with separate chosen (gate shut)", { batteriesInCabinet: false }],
  ] as const)("should ignore a cabinetId change when %s (case 17, EBATT-621)", (_label, o) => {
    expect(keyOf(formWith(o, { cabinetId: "cab-x" }))).toBe(keyOf(formWith(o)));
  });
});
