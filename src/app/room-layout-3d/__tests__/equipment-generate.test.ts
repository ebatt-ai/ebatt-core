// @vitest-environment jsdom
/** EBATT-593 Sprint 6: runEquipmentGeneratePath (spec §5 Sprint 6 cases 1–6) on a fake context,
 *  plus the hook routing / auto gate / candidate switch (case 7). fetch is stubbed; the bridge,
 *  equipment-mode.ts and sector-wiring.ts run real on the P2 hermetic fixture rows. */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { act, renderHook } from "@testing-library/react";

import fixture from "@/__tests__/calculations/fixtures/ru-slotting/components.json";
import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import { EMPTY_OVERRIDES, type PlacementOverrides } from "@/lib/3d/placement-overrides";
import type { SceneData } from "@/lib/3d/spatial-bridge";
import type { RuSlottingResult } from "@/lib/calculations/shared/ru-slotting-types";
import type { PowerComponentInput } from "@/lib/components/types";
import type { ProjectContext } from "@/lib/project-context/types";
import type { LayoutCandidate, LayoutOptimizationResult } from "@/lib/spatial/types";
import { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import { INITIAL_EQUIPMENT_FORM, validateEquipmentDesignForm, type ValidatedEquipmentInputs } from "../equipment-mode";
import { AUTO_UPDATE_DEBOUNCE_MS } from "../generation-core";
import { SIGN_IN_CTA } from "../generate-paths/generate-context";
import {
  equipmentSpatialBody, runEquipmentGeneratePath, type EquipmentGenerateContext,
} from "../generate-paths/equipment-generate";
import { useLayoutGeneration } from "../useLayoutGeneration";
import { RACK_3D_PRESET } from "@/lib/3d/camera-presets";

const ROWS = fixture as unknown as PowerComponentInput[];
const asMock = (fn: unknown): Mock => fn as Mock;
const P2_URL = "/api/v1/equipment-racks/optimize";
const SPATIAL_URL = "/api/v1/spatial/optimize";
const SHELF = "test-shelf-agnostic-1u-6pos";
const METER = "generic-meter-panel-1u";
const EQ_FORM: FormState = {
  ...INITIAL_FORM, designMode: "equipment", roomLength: "8", roomWidth: "6", roomHeight: "3",
  equipment: { ...INITIAL_EQUIPMENT_FORM, moduleComponentId: "eltek-flatpack2-48-2000-he", panelQuantities: { [METER]: "1" } },
};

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

const candidate = (id: string, x: number): LayoutCandidate => ({
  id, arrangement: "LINEAR", positions: [{ x, y: 1, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 }],
  rackCount: 1, requestedCount: 1, batteriesPerRow: 1,
  scores: { spaceUtilization: 0.1, accessibility: 1, compliance: 1, composite: 0.64 },
  effectiveRackWidth: 0.6, effectiveRackDepth: 0.45, violations: [], isValid: true,
});
const SPATIAL = {
  candidates: [candidate("layout-1", 1), candidate("layout-2", 3)], bestCandidate: candidate("layout-1", 1),
  roomAnalysis: { aspectRatio: 1.33, totalArea: 48, usableArea: 40, recommendedArrangement: "LINEAR", maxBatteryCount: 20 },
} as unknown as LayoutOptimizationResult;

const res = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  ({ ok: status >= 200 && status < 300, status, headers: new Headers(headers), json: async () => body }) as unknown as Response;
const ok = (result: unknown, headers?: Record<string, string>): Response => res(200, { success: true, result }, headers);
const fetchMock = vi.fn();
const routeFetch = (p2: Response, spatial: Response = ok(SPATIAL)): void => {
  fetchMock.mockImplementation(async (url: string) => (url === P2_URL ? p2 : spatial));
};
const bodyOf = (call: number): unknown => JSON.parse((fetchMock.mock.calls[call][1] as RequestInit).body as string);
const lastScene = (fn: unknown): SceneData => asMock(fn).mock.calls.at(-1)![0] as SceneData;

function makeCtx(over: Partial<EquipmentGenerateContext> = {}): EquipmentGenerateContext {
  return {
    form: EQ_FORM, setError: vi.fn(), setLoading: vi.fn(), setRegenerating: vi.fn(),
    manualInFlightRef: { current: true }, runSeqRef: { current: 1 }, setResult: vi.fn(), setSelectedIndex: vi.fn(),
    setAnonQuota: vi.fn(), setSceneData: vi.fn(), onSceneCommitted: vi.fn(),
    project: { id: "p" } as unknown as ProjectContext, patchContextDebounced: vi.fn(),
    currentClearances: DEFAULT_CLEARANCES, ventPorts: [], restoreConsumedRef: { current: false },
    persistedIndexRef: { current: null }, selectedIndexRef: { current: 0 },
    equipmentComponentsRef: { current: ROWS }, equipmentRebridgeRef: { current: null }, ...over,
  };
}
const run = (ctx: EquipmentGenerateContext): Promise<void> =>
  runEquipmentGeneratePath(ctx, "manual", new AbortController(), 1);

let inputs: ValidatedEquipmentInputs;
beforeAll(() => {
  const v = validateEquipmentDesignForm(EQ_FORM, ROWS);
  if (!v.ok) throw new Error(`fixture drift: ${v.error}`);
  inputs = v.inputs;
});
beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("runEquipmentGeneratePath — EBATT-593 Sprint 6", () => {
  it("should POST P2 then spatial and commit one equipmentRack unit, quota from spatial only", async () => {
    routeFetch(ok(RU, { "X-Anon-Quota-Limit": "3", "X-Anon-Quota-Remaining": "2" }),
      ok(SPATIAL, { "X-Anon-Quota-Limit": "5", "X-Anon-Quota-Remaining": "4" }));
    const ctx = makeCtx();
    await run(ctx);
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([P2_URL, SPATIAL_URL]);
    expect(bodyOf(0)).toEqual(inputs.body);
    expect(bodyOf(1)).toMatchObject({ batteryCount: 1, batteryWidth: 0.6, batteryDepth: 0.45 });
    expect(bodyOf(1)).toEqual(equipmentSpatialBody({ length: 8, width: 6, height: 3 }, inputs.profile, 48, "balanced"));
    const scene = lastScene(ctx.setSceneData);
    expect(scene.cabinets.map((c) => c.kind)).toEqual(["equipmentRack"]);
    const patch = asMock(ctx.patchContextDebounced).mock.calls[0][0];
    expect(patch.studioSelection.designMode).toBe("equipment");
    expect(patch.cabinetPlacements).toHaveLength(1);
    expect(typeof ctx.equipmentRebridgeRef.current).toBe("function");
    expect(ctx.setAnonQuota).toHaveBeenCalledTimes(1);
    expect(ctx.setAnonQuota).toHaveBeenCalledWith({ limit: 5, remaining: 4 });
    expect(ctx.setLoading).toHaveBeenCalledWith(false);
    expect(ctx.manualInFlightRef.current).toBe(false);
  });

  it("should report the P2 prune summary on zero candidates with one fetch and no scene", async () => {
    routeFetch(ok({ candidates: [], stats: { evaluated: 3, feasible: 0, pruned: { ru_overflow: 3 } }, demandResolved: null }));
    const ctx = makeCtx();
    await run(ctx);
    expect(ctx.setError).toHaveBeenCalledWith("No feasible rack elevation — 0 feasible of 3 layouts (ru_overflow ×3)");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(ctx.setSceneData).not.toHaveBeenCalled();
  });

  it("should name the incomplete row from a P2 400 and skip the spatial call", async () => {
    routeFetch(res(400, { success: false, error: { code: "validation_error", message: "m",
      details: { code: "component_incomplete", componentIds: ["x"] } } }));
    const ctx = makeCtx();
    await run(ctx);
    expect(asMock(ctx.setError).mock.calls.at(-1)![0]).toContain("Catalogue row x is missing data");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("should show the rack-elevation sign-in copy on the anonymous P2 429", async () => {
    routeFetch(res(429, {}, { "X-Anon-Quota-Limit": "3" }));
    const ctx = makeCtx();
    await run(ctx);
    expect(ctx.setError).toHaveBeenCalledWith("You have used your 3 free rack elevations. Sign in to continue.", SIGN_IN_CTA);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("should restore the persisted index and consume the one-shot only outside the reopen redraw", async () => {
    for (const restoring of [true, false]) {
      routeFetch(ok(RU));
      const ctx = makeCtx({ persistedIndexRef: { current: 1 }, restoringRef: { current: restoring } });
      await run(ctx);
      expect(ctx.setSelectedIndex).toHaveBeenCalledWith(1);
      expect(asMock(ctx.patchContextDebounced).mock.calls[0][0].selectedCandidateIndex).toBe(1);
      expect(ctx.restoreConsumedRef.current).toBe(!restoring);
    }
  });

  it("should drop a superseded run without commit, error or flag clearing", async () => {
    const runSeqRef = { current: 1 };
    fetchMock.mockImplementation(async () => { runSeqRef.current = 2; return ok(RU); });
    const ctx = makeCtx({ runSeqRef });
    await run(ctx);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(ctx.setSceneData).not.toHaveBeenCalled();
    expect(ctx.setError).not.toHaveBeenCalled();
    expect(ctx.setLoading).not.toHaveBeenCalled();
    expect(ctx.setRegenerating).not.toHaveBeenCalled();
  });

  it("should commit the derived rectifier module summary and keep it on a candidate switch (EBATT-601)", async () => {
    routeFetch(ok(RU));
    const ctx = makeCtx();
    await run(ctx);
    const MODULE = "eltek-flatpack2-48-2000-he";
    const expected = { componentId: MODULE, modelNumber: MODULE, name: MODULE, reviewStatus: "unreviewed", redundancy: "n+1" };
    expect(lastScene(ctx.setSceneData).equipmentRack?.rectifierModule).toEqual(expected);
    const switched = ctx.equipmentRebridgeRef.current!(
      candidate("layout-2", 3), { length: 8, width: 6, height: 3 }, SPATIAL.roomAnalysis,
    );
    expect(switched.equipmentRack?.rectifierModule).toEqual(expected);
  });

  it("should stamp the form's battery model on the committed scene (EBATT-635 Sprint 4)", async () => {
    routeFetch(ok(RU));
    const ctx = makeCtx({ form: { ...EQ_FORM, batteryModel: "M" } });
    await run(ctx);
    expect(lastScene(ctx.onSceneCommitted).batteryModel).toBe("M");
    expect(lastScene(ctx.setSceneData)).toBe(lastScene(ctx.onSceneCommitted));
  });
});

describe("useLayoutGeneration — EBATT-593 Sprint 6 equipment routing", () => {
  it("should route Generate to P2, never auto-run, and re-bridge a candidate switch with zero fetches", async () => {
    routeFetch(ok(RU));
    type HookParams = Parameters<typeof useLayoutGeneration>[0];
    const params: HookParams = {
      form: EQ_FORM, project: null, patchContextDebounced: vi.fn(),
      setForm: vi.fn() as unknown as HookParams["setForm"], computedSystemVoltage: 48,
      getSelectedCabinet: () => null, getSelectedCabinetTemplate: () => undefined,
      currentClearances: DEFAULT_CLEARANCES, wfState: null,
      reportResult: vi.fn() as unknown as HookParams["reportResult"], ventPorts: [],
      setSceneData: vi.fn(), setActivePreset: vi.fn(), setCameraType: vi.fn(),
      autoUpdate: true, equipmentComponents: ROWS,
    };
    const hook = renderHook((p: HookParams) => useLayoutGeneration(p), { initialProps: params });
    await act(async () => { await hook.result.current.handleGenerate(); });
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([P2_URL, SPATIAL_URL]);
    expect(lastScene(params.setSceneData).cabinets.map((c) => c.kind)).toEqual(["equipmentRack"]);

    act(() => { hook.result.current.handleCandidateSwitch(1); });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const switched = lastScene(params.setSceneData);
    expect(switched.cabinets.map((c) => c.kind)).toEqual(["equipmentRack"]);
    expect(switched.bestCandidateId).toBe("layout-2");

    vi.useFakeTimers();
    hook.rerender({ ...params, form: { ...EQ_FORM, roomLength: "9" } });
    await act(async () => { await vi.advanceTimersByTimeAsync(AUTO_UPDATE_DEBOUNCE_MS * 3); });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
describe("useLayoutGeneration — EBATT-605 per-mode scene cache", () => {
  type HookParams = Parameters<typeof useLayoutGeneration>[0];
  const CAB_FORM: FormState = { ...EQ_FORM, designMode: "cabinet", batteryCount: "9" };
  const O_eq: PlacementOverrides = { "rack-0": { x: 2, y: 1 } };
  const kinds = (s: SceneData): string[] => s.cabinets.map((c) => c.kind);
  const lastCall = (fn: unknown): unknown[] => asMock(fn).mock.calls.at(-1)!;
  const hookParams = (over: Partial<HookParams> = {}): HookParams => ({
    form: EQ_FORM, project: null, patchContextDebounced: vi.fn(),
    setForm: vi.fn() as unknown as HookParams["setForm"], computedSystemVoltage: 48,
    getSelectedCabinet: () => null, getSelectedCabinetTemplate: () => undefined,
    currentClearances: DEFAULT_CLEARANCES, wfState: null,
    reportResult: vi.fn() as unknown as HookParams["reportResult"], ventPorts: [],
    setSceneData: vi.fn(), setActivePreset: vi.fn(), setCameraType: vi.fn(),
    onSceneCommitted: vi.fn(), onModeSwitched: vi.fn(), equipmentComponents: ROWS, ...over,
  });
  const mount = (p: HookParams) => renderHook((q: HookParams) => useLayoutGeneration(q), { initialProps: p });
  const generate = async (hook: ReturnType<typeof mount>): Promise<void> => {
    await act(async () => { await hook.result.current.handleGenerate(); });
  };
  /** Mount with `over`, Generate once (equipment by default) and return the committed scene. */
  const generated = async (over: Partial<HookParams> = {}) => {
    routeFetch(ok(RU));
    const p = hookParams(over);
    const hook = mount(p);
    await generate(hook);
    return { p, hook, scene: lastScene(p.setSceneData) };
  };

  it("should clear on a switch to an uncached mode and restore each mode's scene with zero fetches", async () => {
    const { p, hook, scene: eqScene } = await generated();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect([kinds(eqScene), eqScene.bestCandidateId]).toEqual([["equipmentRack"], "layout-1"]);
    hook.rerender({ ...p, form: CAB_FORM });
    expect([lastCall(p.setSceneData)[0], hook.result.current.result]).toEqual([null, null]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await generate(hook);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const cabScene = lastScene(p.setSceneData);
    expect(kinds(cabScene)).not.toEqual(["equipmentRack"]);
    hook.rerender({ ...p, form: EQ_FORM });
    expect(lastScene(p.setSceneData)).toEqual(eqScene);
    expect(lastCall(p.onSceneCommitted)).toEqual([eqScene, "manual"]);
    hook.rerender({ ...p, form: CAB_FORM });
    expect(lastScene(p.setSceneData)).toEqual(cabScene);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("should re-bridge a candidate switch on a restored equipment scene as an equipment rack", async () => {
    const { p, hook } = await generated();
    hook.rerender({ ...p, form: CAB_FORM });
    await generate(hook);
    hook.rerender({ ...p, form: EQ_FORM });
    act(() => { hook.result.current.handleCandidateSwitch(1); });
    expect([kinds(lastScene(p.setSceneData)), lastScene(p.setSceneData).bestCandidateId])
      .toEqual([["equipmentRack"], "layout-2"]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("should show the empty state, not the stale scene, when the mode's inputs changed", async () => {
    const { p, hook } = await generated();
    hook.rerender({ ...p, form: CAB_FORM });
    hook.rerender({ ...p, form: { ...EQ_FORM, equipment: { ...EQ_FORM.equipment!, rectificationKw: "9" } } });
    const { result, error } = hook.result.current;
    expect([lastCall(p.setSceneData)[0], result, error]).toEqual([null, null, null]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("should leave project-hydrated overrides alone when nothing was drawn", () => {
    const p = hookParams({ placementOverrides: { "rack-0": { x: 4, y: 2 } } });
    mount(p).rerender({ ...p, form: { ...EQ_FORM, designMode: "rack" } });
    expect(asMock(p.onModeSwitched).mock.calls).toEqual([[null, null]]);
  });

  it("should swap overrides per mode so they never cross modes", async () => {
    const { p, hook, scene: eqScene } = await generated({ placementOverrides: EMPTY_OVERRIDES });
    hook.rerender({ ...p, placementOverrides: O_eq });
    hook.rerender({ ...p, placementOverrides: O_eq, form: CAB_FORM });
    expect(lastCall(p.onModeSwitched)[0]).toBeNull();
    expect(lastCall(p.onModeSwitched)[1]).toBe(EMPTY_OVERRIDES);
    hook.rerender({ ...p, placementOverrides: EMPTY_OVERRIDES, form: CAB_FORM });
    await generate(hook);
    hook.rerender({ ...p, placementOverrides: EMPTY_OVERRIDES, form: EQ_FORM });
    expect(lastCall(p.onModeSwitched)[0]).toEqual(eqScene);
    expect(lastCall(p.onModeSwitched)[1]).toBe(O_eq);
  });

  it("should stash the previous render's overrides when an undo changes mode and overrides at once", async () => {
    const { p, hook } = await generated({ placementOverrides: EMPTY_OVERRIDES });
    const O_cab: PlacementOverrides = { "rack-0": { x: 5, y: 3 } };
    hook.rerender({ ...p, placementOverrides: O_eq });
    hook.rerender({ ...p, placementOverrides: O_cab, form: CAB_FORM });
    hook.rerender({ ...p, placementOverrides: O_cab, form: EQ_FORM });
    expect(lastCall(p.onModeSwitched)[1]).toBe(O_eq);
  });

  it("should abort an in-flight Generate on a switch and commit nothing from it", async () => {
    fetchMock.mockImplementation((_u: string, init: RequestInit) => new Promise((_, rej) => {
      init.signal!.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" })));
    }));
    const p = hookParams();
    const hook = mount(p);
    let pending: Promise<void> = Promise.resolve();
    act(() => { pending = hook.result.current.handleGenerate(); });
    hook.rerender({ ...p, form: CAB_FORM });
    await act(async () => { await pending; });
    expect((fetchMock.mock.calls[0][1] as RequestInit).signal!.aborted).toBe(true);
    expect(hook.result.current.loading).toBe(false);
    expect(asMock(p.setSceneData).mock.calls.every(([s]) => s === null)).toBe(true);
    expect(p.onSceneCommitted).not.toHaveBeenCalled();
  });

  it("should not auto-run on a switch, but still auto-run once on a later input edit", async () => {
    const form: FormState = { ...CAB_FORM, batteryWeightKg: "30" }; // the rack auto gate would pass too
    const { p, hook } = await generated({ form, autoUpdate: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.useFakeTimers();
    const settle = async (): Promise<void> => {
      await act(async () => { await vi.advanceTimersByTimeAsync(AUTO_UPDATE_DEBOUNCE_MS * 3); });
    };
    hook.rerender({ ...p, form: { ...form, designMode: "rack" } });
    await settle();
    hook.rerender({ ...p, form });
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(hook.result.current.result).not.toBeNull();
    hook.rerender({ ...p, form: { ...form, roomLength: "6" } });
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("EBATT-609 — Rack 3D after a manual equipment commit", () => {
  type HookParams = Parameters<typeof useLayoutGeneration>[0];
  const order = (fn: unknown): number => asMock(fn).mock.invocationCallOrder[0];
  const hookParams = (form: FormState): HookParams => ({
    form, project: null, patchContextDebounced: vi.fn(),
    setForm: vi.fn() as unknown as HookParams["setForm"], computedSystemVoltage: 48,
    getSelectedCabinet: () => null, getSelectedCabinetTemplate: () => undefined,
    currentClearances: DEFAULT_CLEARANCES, wfState: null,
    reportResult: vi.fn() as unknown as HookParams["reportResult"], ventPorts: [],
    setSceneData: vi.fn(), setActivePreset: vi.fn(), setCameraType: vi.fn(),
    autoUpdate: true, equipmentComponents: ROWS,
  });

  it("should select perspective then Rack 3D between setSceneData and onSceneCommitted on a manual run (case 12)", async () => {
    const setActivePreset = vi.fn();
    const setCameraType = vi.fn();
    const ctx = makeCtx({ setActivePreset, setCameraType });
    routeFetch(ok(RU));
    await run(ctx);
    expect(setCameraType.mock.calls).toEqual([["perspective"]]);
    expect(setActivePreset).toHaveBeenCalledTimes(1);
    expect(setActivePreset.mock.calls[0][0]).toBe(RACK_3D_PRESET);
    expect(order(ctx.setSceneData)).toBeLessThan(order(setCameraType));
    expect(order(setCameraType)).toBeLessThan(order(setActivePreset));
    expect(order(setActivePreset)).toBeLessThan(order(ctx.onSceneCommitted));
  });

  it("should commit an auto run without touching the camera (case 13)", async () => {
    const setActivePreset = vi.fn();
    const setCameraType = vi.fn();
    const ctx = makeCtx({ setActivePreset, setCameraType });
    routeFetch(ok(RU));
    await runEquipmentGeneratePath(ctx, "auto", new AbortController(), 1);
    expect(ctx.setSceneData).toHaveBeenCalledTimes(1);
    expect(setActivePreset).not.toHaveBeenCalled();
    expect(setCameraType).not.toHaveBeenCalled();
  });

  it("should leave the camera alone when nothing commits: zero candidates or a superseded run (case 14)", async () => {
    const setActivePreset = vi.fn();
    const setCameraType = vi.fn();
    routeFetch(ok({ candidates: [], stats: { evaluated: 3, feasible: 0, pruned: { ru_overflow: 3 } }, demandResolved: null }));
    const empty = makeCtx({ setActivePreset, setCameraType });
    await run(empty);
    expect(empty.setSceneData).not.toHaveBeenCalled();

    const runSeqRef = { current: 1 };
    fetchMock.mockImplementation(async () => { runSeqRef.current = 2; return ok(RU); });
    const superseded = makeCtx({ runSeqRef, setActivePreset, setCameraType });
    await run(superseded);
    expect(superseded.setSceneData).not.toHaveBeenCalled();
    expect(setActivePreset).not.toHaveBeenCalled();
    expect(setCameraType).not.toHaveBeenCalled();
  });

  it("should apply the prelude null then Rack 3D on Generate, and nothing on a candidate switch (case 15)", async () => {
    const params = hookParams(EQ_FORM);
    routeFetch(ok(RU));
    const hook = renderHook((p: HookParams) => useLayoutGeneration(p), { initialProps: params });
    await act(async () => { await hook.result.current.handleGenerate(); });
    const presetCalls = asMock(params.setActivePreset).mock.calls;
    expect(presetCalls).toEqual([[null], [RACK_3D_PRESET]]);
    expect(presetCalls[1][0]).toBe(RACK_3D_PRESET);
    expect(asMock(params.setCameraType).mock.calls.at(-1)).toEqual(["perspective"]);

    act(() => { hook.result.current.handleCandidateSwitch(1); });
    expect(params.setActivePreset).toHaveBeenCalledTimes(2);
  });

  it("should not select Rack 3D after a cabinet-mode Generate (case 16)", async () => {
    const params = hookParams({ ...EQ_FORM, designMode: "cabinet", batteryCount: "9" });
    routeFetch(ok(RU));
    const hook = renderHook((p: HookParams) => useLayoutGeneration(p), { initialProps: params });
    await act(async () => { await hook.result.current.handleGenerate(); });
    expect(params.setSceneData).toHaveBeenCalled();
    expect(asMock(params.setActivePreset).mock.calls).toEqual([[null]]);
  });
});
