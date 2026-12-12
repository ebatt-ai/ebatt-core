// @vitest-environment jsdom
/** EBATT-621 (#1544), tests 14–15: the EBATT-605 per-mode scene cache through useLayoutGeneration with
 *  "Batteries in this cabinet" ticked. fetch is stubbed; the hook, the generate path, the bridge and the
 *  in-cabinet fit run real on the P2 hermetic fixture rows. Fixtures are copied from
 *  batteries-in-cabinet-generate.test.ts and the hook harness from equipment-generate.test.ts (420 lines,
 *  over the file cap, so these tests live in their own file). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { act, renderHook } from "@testing-library/react";

import fixture from "@/__tests__/calculations/fixtures/ru-slotting/components.json";
import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import type { SceneData } from "@/lib/3d/scene-types";
import type { RuSlottingResult } from "@/lib/calculations/shared/ru-slotting-types";
import type { PowerComponentInput } from "@/lib/components/types";
import type { LayoutCandidate, LayoutOptimizationResult } from "@/lib/spatial/types";
import { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import { INITIAL_EQUIPMENT_FORM } from "../equipment-mode";
import { useLayoutGeneration } from "../useLayoutGeneration";

type HookParams = Parameters<typeof useLayoutGeneration>[0];
const ROWS = fixture as unknown as PowerComponentInput[];
const asMock = (fn: unknown): Mock => fn as Mock;
const P2_URL = "/api/v1/equipment-racks/optimize";
const METER = "generic-meter-panel-1u";
/** BIC_FORM of batteries-in-cabinet-generate.test.ts: floor-42u-800, 4 × 12 V blocks 173 × 330 × 220 mm, 30 kg. */
const TICKED: FormState = {
  ...INITIAL_FORM, designMode: "equipment", roomLength: "8", roomWidth: "6", roomHeight: "3",
  batteryWidth: "173", batteryDepth: "330", batteryHeight: "220", batteryCount: "4",
  batteryNominalVoltage: "12", batteryWeightKg: "30",
  equipment: { ...INITIAL_EQUIPMENT_FORM, profileId: "floor-42u-800", moduleComponentId: "eltek-flatpack2-48-2000-he",
    panelQuantities: { [METER]: "1" }, batteriesInCabinet: true, batteryChemistry: "VRLA" },
};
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
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockImplementation(async (url: string) => (url === P2_URL ? ok(RU) : ok(SPATIAL)));
});
afterEach(() => { vi.unstubAllGlobals(); });

const lastCall = (fn: unknown): unknown[] => asMock(fn).mock.calls.at(-1)!;
const lastScene = (fn: unknown): SceneData => lastCall(fn)[0] as SceneData;
const hookParams = (): HookParams => ({
  form: TICKED, project: null, patchContextDebounced: vi.fn(),
  setForm: vi.fn() as unknown as HookParams["setForm"], computedSystemVoltage: 48,
  getSelectedCabinet: () => null, getSelectedCabinetTemplate: () => undefined,
  currentClearances: DEFAULT_CLEARANCES, wfState: null,
  reportResult: vi.fn() as unknown as HookParams["reportResult"], ventPorts: [],
  setSceneData: vi.fn(), setActivePreset: vi.fn(), setCameraType: vi.fn(),
  onSceneCommitted: vi.fn(), onModeSwitched: vi.fn(), equipmentComponents: ROWS,
});
/** Mount on TICKED, Generate once and return the committed scene. */
const drawn = async () => {
  const p = hookParams();
  const hook = renderHook((q: HookParams) => useLayoutGeneration(q), { initialProps: p });
  await act(async () => { await hook.result.current.handleGenerate(); });
  return { p, hook, scene: lastScene(p.setSceneData) };
};

describe("useLayoutGeneration — EBATT-621 mode keep with batteries in the cabinet (#1544)", () => {
  it("should restore a ticked equipment design with zero fetches when no input changed (test 14)", async () => {
    const { p, hook, scene } = await drawn();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(scene.equipmentRack?.batteriesInCabinet?.required).toBe(4);
    hook.rerender({ ...p, form: { ...TICKED, designMode: "cabinet" } });
    hook.rerender({ ...p, form: TICKED });
    expect(lastScene(p.setSceneData)).toEqual(scene);
    expect(lastCall(p.onSceneCommitted)).toEqual([scene, "manual"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each<[Partial<FormState>, typeof DEFAULT_CLEARANCES]>([
    [{ batteryCount: "8" }, DEFAULT_CLEARANCES],
    [{ batteryWeightKg: "40" }, DEFAULT_CLEARANCES],
    [{ terminalClearance: "300", clearancePreset: "custom" }, { ...DEFAULT_CLEARANCES, above_terminals: 300 }],
  ])("should show the empty state, not the stale ticked design, after a cabinet-mode edit %j (test 15)", async (edit, cl) => {
    const { p, hook } = await drawn();
    const edited: FormState = { ...TICKED, designMode: "cabinet", ...edit };
    hook.rerender({ ...p, form: edited, currentClearances: cl });
    hook.rerender({ ...p, form: { ...edited, designMode: "equipment" }, currentClearances: cl });
    expect([lastCall(p.setSceneData)[0], hook.result.current.result]).toEqual([null, null]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
