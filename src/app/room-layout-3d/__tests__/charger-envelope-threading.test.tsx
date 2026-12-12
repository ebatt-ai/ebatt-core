// @vitest-environment jsdom
/**
 * EBATT-405 Sprint 3 — the envelope reaches the committed scene (T1–T6).
 *
 * This is the sprint that makes the feature reachable from the UI, so the
 * assertions run through the REAL `useLayoutGeneration` commit path and the
 * REAL `@/lib/3d/spatial-bridge` — no bridge mock. Mocking the bridge (as the
 * EBATT-296 candidate matrix does) would defeat the point twice over: the
 * committed scene would carry no real cabinets to assert dims against, and
 * `applyChargerEnvelope` itself depends on `distributeBatteries` /
 * `processBatterySystemData` from that same module. Only `fetch` is stubbed.
 *
 * Harness (deferred-fetch queue + fake timers + renderHook) is adapted from
 * `useLayoutGeneration-candidate.test.tsx`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { DEFAULT_CLEARANCES, type CabinetTemplate } from "@/lib/3d/cabinet-templates";
import { generateBom } from "@/lib/3d/bom-generator";
import { isChargerCabinet, selectRepresentativeCabinet } from "@/lib/3d/representative-cabinet";
import type { SceneData } from "@/lib/3d/spatial-bridge";
import type { LayoutCandidate, BatteryPosition, LayoutOptimizationResult } from "@/lib/spatial/types";
import type { ChargerEnvelope } from "../charger-envelope";

import { useLayoutGeneration } from "../useLayoutGeneration";
import { INITIAL_FORM, type FormState } from "../DesignFormPanel";

type HookParams = Parameters<typeof useLayoutGeneration>[0];

const asMock = (fn: unknown): Mock => fn as Mock;

/** The battery cabinet cabinet-mode clones for the charger slot today. */
const cabinetTemplate: CabinetTemplate = {
  name: "Floor Standing Test",
  type: "floor_standing",
  width: 800,
  height: 2000,
  depth: 600,
  wall_thickness: 2,
};

/** Real vendor charger enclosure — deliberately WIDER than the clone (1800 vs 800). */
const envelope: ChargerEnvelope = {
  systemId: 12956,
  genericSystemId: "GEN-108V-750AH",
  heightMm: 2100,
  widthMm: 1800,
  depthMm: 600,
  description: "Floor-standing - IP 42-44",
  vendorDescription: "Eaton",
  reviewStatus: "unreviewed",
  dataVintage: "2019-2020",
  estimatedLandedCost: 40425,
  landedCostCurrency: "AUD",
  pick: { slot: "cheapest", chosen: false },
};

const form: FormState = {
  ...INITIAL_FORM,
  roomLength: "8",
  roomWidth: "6",
  roomHeight: "3",
  batteryWidth: "200",
  batteryHeight: "200",
  batteryDepth: "200",
  batteryCount: "60",
  includeCharger: true,
};

function makeCandidate(positionCount: number): LayoutCandidate {
  const positions: BatteryPosition[] = Array.from({ length: positionCount }, (_, i) => ({
    x: 1.5 + i * 1.5,
    y: 1.0,
    z: 0,
    rackId: `rack-${i}`,
    rackIndex: i,
    rowIndex: 0,
  }));
  return {
    id: "layout-1",
    arrangement: "LINEAR",
    positions,
    rackCount: positionCount,
    requestedCount: positionCount,
    batteriesPerRow: positionCount,
    scores: { spaceUtilization: 0.6, accessibility: 0.8, compliance: 1.0, composite: 0.78 },
    violations: [],
  } as unknown as LayoutCandidate;
}

/** Two candidates so the `:1094` candidate-switch site can be exercised too. */
function makeResult(): LayoutOptimizationResult {
  const candidates = [makeCandidate(4), makeCandidate(3)];
  return {
    candidates,
    bestCandidate: candidates[0],
    roomAnalysis: {
      aspectRatio: 1.33,
      totalArea: 48,
      usableArea: 40,
      recommendedArrangement: "LINEAR",
      maxBatteryCount: 200,
    },
  } as unknown as LayoutOptimizationResult;
}

interface PendingFetch {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
}
let pending: PendingFetch[] = [];

const fetchMock = vi.fn(
  () => new Promise((resolve, reject) => { pending.push({ resolve, reject }); }),
);

function ok(result: LayoutOptimizationResult): unknown {
  return {
    ok: true,
    status: 200,
    headers: new Headers(),
    json: async () => ({ success: true, result }),
  };
}

function makeParams(overrides: Partial<HookParams> = {}): HookParams {
  return {
    form,
    project: null,
    patchContextDebounced: vi.fn(),
    setForm: vi.fn() as unknown as HookParams["setForm"],
    computedSystemVoltage: 48,
    getSelectedCabinet: () => null,
    getSelectedCabinetTemplate: () => cabinetTemplate,
    currentClearances: DEFAULT_CLEARANCES,
    wfState: null,
    reportResult: vi.fn() as unknown as HookParams["reportResult"],
    ventPorts: [],
    setSceneData: vi.fn() as unknown as HookParams["setSceneData"],
    setActivePreset: vi.fn() as unknown as HookParams["setActivePreset"],
    setCameraType: vi.fn() as unknown as HookParams["setCameraType"],
    chargerEnvelope: envelope,
    ...overrides,
  };
}

function renderGeneration(params: HookParams) {
  return renderHook((p: HookParams) => useLayoutGeneration(p), { initialProps: params });
}

/** The scene the hook last committed via setSceneData. */
function committedScene(params: HookParams): SceneData {
  const calls = asMock(params.setSceneData).mock.calls;
  return calls[calls.length - 1][0] as SceneData;
}

function totalBatteries(scene: SceneData): number {
  return scene.cabinets.reduce((sum, c) => sum + c.batteryCount, 0);
}

/** Run a manual generate to completion and return the committed scene. */
async function generate(params: HookParams): Promise<SceneData> {
  const hook = renderGeneration(params);
  act(() => { void hook.result.current.handleGenerate(); });
  await act(async () => {
    pending[pending.length - 1].resolve(ok(makeResult()));
    await vi.advanceTimersByTimeAsync(0);
  });
  return committedScene(params);
}

describe("EBATT-405 Sprint 3 — charger envelope threading (T1–T6)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    pending = [];
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  // T1 — the generate path (`:893`) renders CHG-1 at true vendor dims, empty.
  it("should commit a battery-empty CHG-1 at the envelope's true dims on generate", async () => {
    const params = makeParams();
    const scene = await generate(params);

    const charger = scene.cabinets[0];
    expect(charger.kind).toBe("chargerCabinet");
    expect(charger.batteryCount).toBe(0);
    expect(charger.data.cabinet.width).toBeCloseTo(1.8, 9);
    expect(charger.data.cabinet.height).toBeCloseTo(2.1, 9);
    expect(charger.data.cabinet.depth).toBeCloseTo(0.6, 9);
    expect(charger.data.cabinet.cabinet_type).toBe("Floor-standing - IP 42-44");
    expect(scene.chargerEnvelope?.systemId).toBe(12956);
    // Never upgraded — the catalog's own posture reaches the scene verbatim.
    expect(scene.chargerEnvelope?.reviewStatus).toBe("unreviewed");
    expect(scene.chargerEnvelope?.priceIndicative).toBe(true);
  });

  // T2 — the checkbox still governs. No charger role ⇒ nothing to replace.
  it("should leave the scene untouched when the charger checkbox is off", async () => {
    const params = makeParams({ form: { ...form, includeCharger: false } });
    const scene = await generate(params);

    expect(scene.cabinets[0].kind).not.toBe("chargerCabinet");
    expect(scene.chargerEnvelope).toBeUndefined();
    expect(scene.cabinets[0].batteryCount).toBeGreaterThan(0);
  });

  // T3 — the fallback: no accepted DC system ⇒ today's clone, no vendor copy.
  it("should keep today's clone when the project has no accepted DC system", async () => {
    const params = makeParams({ chargerEnvelope: null });
    const scene = await generate(params);

    expect(scene.cabinets[0].kind).toBe("chargerCabinet");
    // The clone is the battery cabinet, batteries and all — unchanged behaviour.
    expect(scene.cabinets[0].batteryCount).toBeGreaterThan(0);
    expect(scene.cabinets[0].data.cabinet.width).toBeCloseTo(0.8, 9);
    expect(scene.chargerEnvelope).toBeUndefined();
  });

  // T4 — spec §7's hard fence, asserted across the WHOLE scene (not just the
  // battery-role cabinets, which would exclude slot 0 from both sides and make
  // the assertion a tautology). The envelope must move batteries, never eat them.
  it("should preserve the total placed battery count versus the no-envelope commit", async () => {
    const withEnv = makeParams();
    const withoutEnv = makeParams({ chargerEnvelope: null });

    const envScene = await generate(withEnv);
    pending = [];
    const cloneScene = await generate(withoutEnv);

    expect(totalBatteries(envScene)).toBe(totalBatteries(cloneScene));
    expect(totalBatteries(envScene)).toBeGreaterThan(0);
    expect(envScene.batteryOverflow?.shortfall ?? 0).toBe(0);
  });

  // T5 — the second call site (`:1094`). Without it the true-dims CHG-1 would
  // silently revert to the clone the moment the user picked another candidate.
  it("should re-apply the envelope when the user switches candidate", async () => {
    const params = makeParams();
    const hook = renderGeneration(params);
    act(() => { void hook.result.current.handleGenerate(); });
    await act(async () => {
      pending[pending.length - 1].resolve(ok(makeResult()));
      await vi.advanceTimersByTimeAsync(0);
    });

    asMock(params.setSceneData).mockClear();
    act(() => { hook.result.current.handleCandidateSwitch(1); });

    const scene = committedScene(params);
    expect(scene.cabinets[0].kind).toBe("chargerCabinet");
    expect(scene.cabinets[0].batteryCount).toBe(0);
    expect(scene.cabinets[0].data.cabinet.width).toBeCloseTo(1.8, 9);
    expect(scene.chargerEnvelope?.systemId).toBe(12956);
    // No extra fetch — the switch re-bridges from the held result (EBATT-296).
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // T6 — fail closed. With no cabinet template there is no geometry to
  // redistribute against, so keep the clone rather than guess one.
  it("should fall back to the clone when no cabinet template is selected", async () => {
    const params = makeParams({ getSelectedCabinetTemplate: () => undefined });
    const scene = await generate(params);

    expect(scene.chargerEnvelope).toBeUndefined();
    expect(scene.cabinets[0].kind).toBe("chargerCabinet");
  });

  // T7 — the consumer assertion T1–T6 were missing: the committed scene is not
  // the deliverable, the BOM built from it is. Before EBATT-405 Sprint 3's
  // follow-up fix this ran `generateBom` over `cabinets[0]` and reported the
  // charger enclosure (1800 × 600 × 2100) as the battery cabinet.
  it("should describe the BATTERY cabinet, not the charger, in the BOM built from the committed scene", async () => {
    const scene = await generate(makeParams());
    const bom = generateBom(scene);

    const batteryCabinetCount = scene.cabinets.length - 1;
    expect(batteryCabinetCount).toBeGreaterThan(0);
    expect(scene.cabinets[0].data.cabinet.width).toBeCloseTo(1.8, 9); // charger

    const cabinetLine = bom.lineItems.find((i) => i.category === "cabinet");
    // 800 × 600 × 2000 = the template above; the charger is 1800 × 600 × 2100.
    expect(cabinetLine?.dimensions).toBe("800 × 600 × 2000 mm");
    expect(cabinetLine?.quantity).toBe(batteryCabinetCount);

    const batteryLine = bom.lineItems.find((i) => i.category === "battery");
    // The charger's empty layout carries a 100 mm phantom default battery.
    expect(batteryLine?.dimensions).toBe("200 × 200 × 200 mm");
    expect(batteryLine?.quantity).toBe(totalBatteries(scene));

    const shelvesPerCabinet =
      scene.cabinets[1].data.charger_cabinet.charger_cabinet_actual_battery_shelves;
    const shelfLine = bom.lineItems.find((i) => i.category === "shelf");
    expect(shelfLine?.quantity).toBe(shelvesPerCabinet * batteryCabinetCount);

    // Battery cabinets at their own footprint + the charger's REAL footprint —
    // neither the charger's 1.08 m² applied to every cabinet, nor dropped.
    expect(bom.totalFootprintM2).toBeCloseTo(
      0.8 * 0.6 * batteryCabinetCount + 1.8 * 0.6,
      6,
    );
    // Every enclosure on the floor still counts as an enclosure.
    expect(bom.totalCabinets).toBe(scene.cabinets.length);
  });

  // T9 — the role-only scene: charger toggle ON, no DC system, so
  // `applyChargerEnvelope` is identity and slot 0 is still a battery cabinet
  // holding batteries. The charger ROLE must NOT shrink the per-cabinet
  // quantities there, or the BOM under-orders one cabinet and its shelves for
  // batteries the scene actually places. Control: the same scene with slot 0
  // re-tagged `cabinet` — same cabinets, same batteries, only the tag differs.
  it("should keep the untagged quantities for a charger-role scene with no envelope", async () => {
    const scene = await generate(makeParams({ chargerEnvelope: null }));
    expect(scene.chargerEnvelope).toBeUndefined();
    expect(scene.cabinets[0].kind).toBe("chargerCabinet");
    expect(scene.cabinets[0].batteryCount).toBeGreaterThan(0); // holds batteries

    const control: SceneData = {
      ...scene,
      cabinets: scene.cabinets.map((c) =>
        c.kind === "chargerCabinet" ? { ...c, kind: "cabinet" as const } : c,
      ),
    };
    const tagged = generateBom(scene);
    const untagged = generateBom(control);

    const qty = (bom: typeof tagged, category: string): number | undefined =>
      bom.lineItems.find((i) => i.category === category)?.quantity;

    expect(qty(tagged, "cabinet")).toBe(qty(untagged, "cabinet"));
    expect(qty(tagged, "cabinet")).toBe(scene.cabinets.length);
    expect(qty(tagged, "shelf")).toBe(qty(untagged, "shelf"));
    expect(qty(tagged, "battery")).toBe(totalBatteries(scene));
    expect(tagged.totalShelves).toBe(untagged.totalShelves);
    expect(tagged.totalFootprintM2).toBeCloseTo(untagged.totalFootprintM2, 9);
    expect(tagged.totalCabinets).toBe(scene.cabinets.length);
  });

  // T8 — the drawings seam. Asserts the exact selector expression
  // `RoomLayout3DClient` hands to `DrawingsPanel` as `systemData` for the
  // FLOOR / ELEVATION_2D / FLOOR3D sheets persisted to the doc register.
  it("should select a battery cabinet, not the charger, as the drawings systemData", async () => {
    const scene = await generate(makeParams());
    const rep = selectRepresentativeCabinet(scene.cabinets);

    expect(rep).not.toBeNull();
    expect(rep !== null && isChargerCabinet(rep)).toBe(false);
    expect(rep?.rackId).not.toBe(scene.cabinets[0].rackId);
    expect(rep?.batteryCount).toBeGreaterThan(0);
    expect(rep?.data.cabinet.width).toBeCloseTo(0.8, 9);
    expect(rep?.data.cabinet.height).toBeCloseTo(2.0, 9);
  });
});
