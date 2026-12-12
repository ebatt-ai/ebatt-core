// @vitest-environment jsdom
/** EBATT-BUGFIX-1622 (#1622): the cabinet Generate ran before the catalogue's first-enclosed auto-select wrote
 *  cabinetId, so the auto-select made the design stale and the EBATT-605 key (rightly) cleared it on Equipment off.
 *  Hook tests drive the real sidebar patches and the client's catalogue updater (harness from
 *  mode-keep-batteries.test.tsx); panel tests pin the fix (Generate waits for the catalogue) and the same-value no-op. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import fixture from "@/__tests__/calculations/fixtures/ru-slotting/components.json";
import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import type { SceneData } from "@/lib/3d/scene-types";
import type { RuSlottingResult } from "@/lib/calculations/shared/ru-slotting-types";
import type { PowerComponentInput } from "@/lib/components/types";
import type { LayoutCandidate, LayoutOptimizationResult } from "@/lib/spatial/types";
import DesignFormPanel, { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import { INITIAL_EQUIPMENT_FORM } from "../equipment-mode";
import { withBatteryLayout, withEquipment, type BatteryLayout } from "../studio-sidebar";
import { useLayoutGeneration } from "../useLayoutGeneration";
import { chooseStudioModeIn } from "../../../../e2e/fixtures/studio-mode";

type HookParams = Parameters<typeof useLayoutGeneration>[0];
type Patch = (prev: FormState) => FormState;
const P2_URL = "/api/v1/equipment-racks/optimize";
const METER = "generic-meter-panel-1u";
const CABINET_ID = "cab-telecom-compact"; // the preview's and prod's enclosed[0]
const START: FormState = { ...INITIAL_FORM, roomLength: "8", roomWidth: "6", roomHeight: "3", equipment: {
  ...INITIAL_EQUIPMENT_FORM, profileId: "floor-42u-800", moduleComponentId: "eltek-flatpack2-48-2000-he", panelQuantities: { [METER]: "1" } } };
const RU = {
  candidates: [{ id: "elevation-1", profileId: "floor-42u-800", templateId: "compact-wall",
    slots: [{ startRu: 42, ruHeight: 1, componentId: METER, componentType: "meter_panel", label: METER, quantity: 1 }],
    usedRu: 1, freeRu: 41, totalWeightKg: 7, totalHeatW: 300, moduleCount: 4, subrackCount: 1, rectifierKwInstalled: 8,
    scores: { heavyLow: 0.5, meterErgonomics: 0.9, contiguity: 1, headroom: 0.8, heatMargin: 0.5, composite: 0.7 },
    reviewStatus: "unreviewed", dataGaps: [] }],
  stats: { evaluated: 3, feasible: 1, pruned: {} },
  demandResolved: { moduleCount: 4, subrackCount: 1, rectifierKwInstalled: 8 },
} as unknown as RuSlottingResult;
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
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const lastCall = (fn: unknown): unknown[] => (fn as ReturnType<typeof vi.fn>).mock.calls.at(-1)!;
/** The sidebar's own patches, applied as the components apply them: prev => ({ ...prev, ...patch }). */
const layout = (l: BatteryLayout): Patch => (prev) => ({ ...prev, ...withBatteryLayout(l) });
const equipment = (on: boolean): Patch => (prev) => ({ ...prev, ...withEquipment(prev, on) });
const charger: Patch = (prev) => ({ ...prev, includeCharger: true });
/** RoomLayout3DClient's cabinet-catalogue callback updater, verbatim. */
const catalogueLands: Patch = (prev) => (prev.cabinetId ? prev : { ...prev, cabinetId: CABINET_ID });

/** Mounts the hook on START, applies `pre` then CHG-1, Generates the cabinet design, then Equipment on → Generate →
 *  off. Returns the cabinet scene and the last setSceneData argument after Equipment off. */
async function run(pre: Patch[]): Promise<{ cabinet: SceneData; shown: unknown; fetches: number; p: HookParams }> {
  const p: HookParams = {
    form: START, project: null, patchContextDebounced: vi.fn(),
    setForm: vi.fn() as unknown as HookParams["setForm"], computedSystemVoltage: 48,
    getSelectedCabinet: () => null, getSelectedCabinetTemplate: () => undefined,
    currentClearances: DEFAULT_CLEARANCES, wfState: null,
    reportResult: vi.fn() as unknown as HookParams["reportResult"], ventPorts: [],
    setSceneData: vi.fn(), setActivePreset: vi.fn(), setCameraType: vi.fn(),
    onSceneCommitted: vi.fn(), onModeSwitched: vi.fn(), equipmentComponents: fixture as unknown as PowerComponentInput[],
  };
  const hook = renderHook((q: HookParams) => useLayoutGeneration(q), { initialProps: p });
  let form = START;
  const apply = (patch: Patch): void => { form = patch(form); hook.rerender({ ...p, form }); };
  [...pre, charger].forEach(apply);
  await act(async () => { await hook.result.current.handleGenerate(); });
  const cabinet = lastCall(p.setSceneData)[0] as SceneData;
  apply(catalogueLands); // a no-op when the catalogue landed first
  apply(equipment(true));
  await act(async () => { await hook.result.current.handleGenerate(); });
  const fetches = fetchMock.mock.calls.length;
  apply(equipment(false));
  apply(layout("cabinet")); // chooseStudioMode("cabinet") re-picks the current layout after the untick
  return { cabinet, shown: lastCall(p.setSceneData)[0], fetches: fetchMock.mock.calls.length - fetches, p };
}

describe("useLayoutGeneration — #1622 mode keep after a Battery enclosure change", () => {
  it.each<[string, Patch[]]>([
    ["no enclosure change", [catalogueLands]],
    ["re-selecting Enclosed cabinets", [catalogueLands, layout("cabinet")]],
    ["Open racks then Enclosed cabinets", [layout("rack"), catalogueLands, layout("cabinet")]],
  ])("should restore the cabinet design with zero fetches after %s when the catalogue landed first", async (_, pre) => {
    const { cabinet, shown, fetches, p } = await run(pre);
    expect(shown).toEqual(cabinet);
    expect(lastCall(p.onSceneCommitted)).toEqual([cabinet, "manual"]);
    expect(fetches).toBe(0);
  });

  it("should clear a cabinet design drawn before the catalogue auto-selected a cabinet (the #1622 mechanism)", async () => {
    const { shown, fetches } = await run([layout("rack"), layout("cabinet")]);
    expect(shown).toBeNull(); // EBATT-605: drawn with cabinetId "", the form now holds CABINET_ID
    expect(fetches).toBe(0);
  });
});

describe("DesignFormPanel — #1622 fix", () => {
  const panel = (form: FormState, setForm: HookParams["setForm"], pending?: boolean): ReturnType<typeof render> => render(
    <DesignFormPanel form={form} updateField={vi.fn()} setForm={setForm} cabinets={[]} getSelectedCabinet={() => null}
      effectiveCabinet={null} batteryDims={null} currentClearances={DEFAULT_CLEARANCES} computedSystemVoltage={48}
      loading={false} handleGenerate={vi.fn(async () => {})} workflowPrePopulated={false}
      rackModeEnabled cabinetCataloguePending={pending} />,
  );

  it("should keep Generate disabled until the cabinet catalogue has settled", () => {
    expect(panel(START, vi.fn(), true).getByRole("button", { name: "Generate Layout" })).toBeDisabled();
    cleanup();
    expect(panel(START, vi.fn(), false).getByRole("button", { name: "Generate Layout" })).toBeEnabled();
  });

  it("should keep the form object identical when the Battery enclosure select re-picks the current layout", () => {
    const setForm = vi.fn();
    const view = panel(START, setForm);
    chooseStudioModeIn(view, "cabinet", fireEvent);
    const same = lastCall(setForm)[0] as Patch;
    expect(same(START)).toBe(START);
    chooseStudioModeIn(view, "rack", fireEvent);
    expect((lastCall(setForm)[0] as Patch)(START)).toEqual({ ...START, designMode: "rack" });
  });
});
