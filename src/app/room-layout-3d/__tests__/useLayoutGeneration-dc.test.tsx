// @vitest-environment jsdom
/**
 * EBATT-306 Sprint 5 — useLayoutGeneration dc generate path (spec §5-Sprint-5
 * cases 1–5, plan §7 — the Sprint-4 disclosed test deferral paid here; panel
 * cases 6–7 live in dc-form-panel.test.tsx per plan F-B).
 *
 * Harness cloned from useLayoutGeneration-rack.test.tsx: renderHook + fake
 * timers + a deferred global.fetch queue. Mock boundary: the CABINET and RACK
 * bridges stay mocked (rack-harness convention), but dc-scene-bridge runs
 * REAL — cases 1/4 assert role-tagged cabinets and the dcSystem summary,
 * which only the real bridge produces; dc-mode.ts / sector-wiring.ts run real
 * too, so request bodies and error strings are the production ones. The DC
 * path issues exactly ONE fetch per generate (no enumeration call, plan F-C).
 * Fixtures: the Sprint-2 dc-scene-bridge.test.ts row-12956 payload and
 * positioned candidates, proven against the real bridge.
 *
 * EBATT-541 Sprint 3 adds D7: the DC save site's patch carries the
 * studioSelection built from the DC form (cases D1–D7).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { act, renderHook } from "@testing-library/react";

vi.mock("@/lib/3d/spatial-bridge", () => ({
  bridgeCandidateToScene: vi.fn(() => ({ cabinets: [] })),
}));
vi.mock("@/lib/3d/rack-scene-bridge", () => ({
  bridgeRackCandidateToScene: vi.fn(() => ({ cabinets: [{ id: "rack-unit" }] })),
}));

import { bridgeCandidateToScene, type PositionedCabinet, type SceneData } from "@/lib/3d/spatial-bridge";
import { bridgeRackCandidateToScene } from "@/lib/3d/rack-scene-bridge";
import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import type { BatteryPosition, LayoutCandidate, LayoutOptimizationResult } from "@/lib/spatial/types";
import type { DcRecommendOptionPayload, DcRecommendedSystemPayload } from "@/lib/dc-systems/types";
import type { DcSendToStudioPayload } from "@/lib/dc-systems/send-to-studio";
import type { RoomAnalysis } from "../../../../generated/types";
import { useLayoutGeneration } from "../useLayoutGeneration";
import { buildOptimizeBody } from "../sector-wiring";
import { NO_DC_PAYLOAD_ERROR, dcInfeasibilityMessage, deriveDcSpatialInputs } from "../dc-mode";
import { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import type { ProjectContext } from "@/lib/project-context/types";
import { buildStudioSelection } from "../studio-selection";

type HookParams = Parameters<typeof useLayoutGeneration>[0];
const asMock = (fn: unknown): Mock => fn as Mock;

/** ADR-024: `role` exists only on the dcEnclosure member of the unit union. */
function dcRole(u: PositionedCabinet): "charger" | "battery" | undefined {
  return u.kind === "dcEnclosure" ? u.role : undefined;
}

/** Deferred-fetch queue: every fetch call parks here until the test settles it. */
let pending: Array<{ resolve: (v: unknown) => void; reject: (r?: unknown) => void }> = [];
const fetchMock = vi.fn(
  (_url: unknown, _init?: RequestInit) =>
    new Promise((resolve, reject) => { pending.push({ resolve, reject }); }),
);

function ok(result: unknown): unknown {
  // EBATT-386 Sprint 3: `headers` completes the Response surface the hook now
  // reads (readAnonQuota / the 429 branch). A real Response always has it;
  // omitting it here made the stub diverge from production.
  return {
    ok: true, status: 200, headers: new Headers(),
    json: async () => ({ success: true, result }),
  };
}

const mockRoomAnalysis: RoomAnalysis = {
  aspectRatio: 1.33, totalArea: 48, usableArea: 40,
  recommendedArrangement: "LINEAR", maxBatteryCount: 20,
};

/** Row-12956 payload literal (migration 0064) — copied verbatim from the
 *  Sprint-2 dc-scene-bridge.test.ts fixture (proven against the real bridge).
 *  dataVintage "2019-2020" — ASCII hyphen (the EBATT-305 encoding pin). */
const rec12956: DcRecommendedSystemPayload = {
  system: {
    id: 12956, batteryVoltage: 108, chargerAmps: 198, batteryCapacityAmpHours: 750,
    chargerEnclosureHeightMm: 2100, chargerEnclosureWidthMm: 1800, chargerEnclosureDepthMm: 600,
    chargerEnclosureDescription: "Floor-standing - IP 42-44",
    batteryEnclosureHeightMm: 2100, batteryEnclosureWidthMm: 1200, batteryEnclosureDepthMm: 600,
    batteryEnclosureDescription: "Floor-standing - IP42-44",
    chargerInputSupply: 3, chargerInputMcbPolesCount: 3, chargerInputMcbPolesRating: 40,
    vendorDescription: "Eaton", countryOfOrigin: "Australia",
    originLatitudeDeg: -33.92101, originLongitudeDeg: 151.184037,
    totalPrice: 38500, currencyType: "AUD",
  },
  surplusChargingCapacity: 0.12, surplusBatteryCapacity: 0.08,
  typicalHeatLoadW: 1234, footprintSqMm: 1_800_000,
  genericSystemId: "GEN-108V-750AH", landedCostCurrencyConversion: 1,
  deliveryCostFactor: 1.05, estimatedLandedCost: 40425, landedCostCurrency: "AUD",
  reviewStatus: "unreviewed", dataVintage: "2019-2020", priceIndicative: true,
};

const SEND: DcSendToStudioPayload = {
  version: 1, savedAt: 0, choice: "cheapest", recommendation: rec12956,
};

/** EBATT-377 (#541): row-10775-shaped payload — battery enclosure
 *  18 400 W × 800 D mm. Copied verbatim from dc-mode.test.ts's rec10775. */
const rec10775: DcRecommendedSystemPayload = {
  ...rec12956,
  system: {
    ...rec12956.system,
    id: 10775,
    batteryEnclosureWidthMm: 18400,
    batteryEnclosureDepthMm: 800,
  },
};

const SEND_10775: DcSendToStudioPayload = {
  version: 1, savedAt: 0, choice: "cheapest", recommendation: rec10775,
};

/** EBATT-709: the price keys a price-on-request pick must not carry, at either level. */
const PICK_PRICE_KEYS = [
  "estimatedLandedCost",
  "landedCostCurrency",
  "landedCostCurrencyConversion",
  "deliveryCostFactor",
  "priceIndicative",
] as const;
const SYSTEM_PRICE_KEYS = ["totalPrice", "currencyType"] as const;

/** The unpriced twin of a priced fixture (test-only cast: the true variant). */
function withoutPriceKeys(priced: DcRecommendedSystemPayload): DcRecommendOptionPayload {
  const out: Record<string, unknown> = { ...priced, priceOnRequest: true };
  for (const key of PICK_PRICE_KEYS) delete out[key];
  const system: Record<string, unknown> = { ...priced.system };
  for (const key of SYSTEM_PRICE_KEYS) delete system[key];
  out.system = system;
  return out as unknown as DcRecommendOptionPayload;
}

/** rec12956 with its price withheld (EBATT-709 case 4). */
const recUnpriced = withoutPriceKeys(rec12956);

const SEND_UNPRICED: DcSendToStudioPayload = {
  version: 1, savedAt: 0, choice: "smallest", recommendation: recUnpriced,
};

/** DC form: INITIAL_FORM room dims (5×4×3) validate; the stale
 *  includeCharger: true pins the no-re-tag assertion in case D1. */
const DC_FORM: FormState = { ...INITIAL_FORM, designMode: "dc", includeCharger: true };

/** INITIAL_FORM's room dims parsed — validateDcDesignForm's output. */
const V_INPUTS = { roomLength: 5, roomWidth: 4, roomHeight: 3 };

const POSITIONS: BatteryPosition[] = [
  { x: 1.5, y: 1.0, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 },
  { x: 4.5, y: 1.0, z: 0, rackId: "rack-1", rackIndex: 1, rowIndex: 0 },
  { x: 1.5, y: 3.5, z: 0, rackId: "rack-2", rackIndex: 2, rowIndex: 1 },
];

/** Sprint-2 fixture shape: conservative 1.8 × 0.6 m slots, non-rotated. */
function makeCandidate(id: string, positionCount: number): LayoutCandidate {
  return {
    id, arrangement: "LINEAR", positions: POSITIONS.slice(0, positionCount),
    rackCount: positionCount, requestedCount: positionCount, batteriesPerRow: 2,
    scores: { spaceUtilization: 0.6, accessibility: 0.8, compliance: 1.0, composite: 0.78 },
    effectiveRackWidth: 1.8, effectiveRackDepth: 0.6, violations: [], isValid: true,
  };
}

function makeDcResult(): LayoutOptimizationResult {
  const candidates = [makeCandidate("layout-dc-1", 2), makeCandidate("layout-dc-2", 3)];
  return {
    candidates, bestCandidate: candidates[0], roomAnalysis: mockRoomAnalysis,
  } as unknown as LayoutOptimizationResult;
}

/** Cabinet result for case D5 (rack-harness makeResult shape — the mocked
 *  cabinet bridge never reads positions). */
function makeCabinetResult(n: number): LayoutOptimizationResult {
  const candidates = Array.from({ length: n }, (_, i) => ({ id: `cab-${i}`, positions: [] }));
  return {
    candidates, bestCandidate: candidates[0], roomAnalysis: {},
  } as unknown as LayoutOptimizationResult;
}

function makeParams(overrides: Partial<HookParams> = {}): HookParams {
  return {
    form: INITIAL_FORM, project: null, patchContextDebounced: vi.fn(),
    setForm: vi.fn() as unknown as HookParams["setForm"],
    computedSystemVoltage: 48,
    getSelectedCabinet: () => null, getSelectedCabinetTemplate: () => undefined,
    currentClearances: DEFAULT_CLEARANCES, wfState: null,
    reportResult: vi.fn() as unknown as HookParams["reportResult"],
    ventPorts: [],
    setSceneData: vi.fn() as unknown as HookParams["setSceneData"],
    setActivePreset: vi.fn() as unknown as HookParams["setActivePreset"],
    setCameraType: vi.fn() as unknown as HookParams["setCameraType"],
    dcSend: SEND,
    ...overrides,
  };
}

function renderGeneration(params: HookParams) {
  return renderHook((p: HookParams) => useLayoutGeneration(p), { initialProps: params });
}

async function advance(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

async function resolvePending(index: number, payload: unknown): Promise<void> {
  await act(async () => {
    pending[index].resolve(ok(payload));
    await vi.advanceTimersByTimeAsync(0); // flush the promise chain
  });
}

function lastScene(params: HookParams): SceneData {
  return asMock(params.setSceneData).mock.calls.at(-1)![0] as SceneData;
}

describe("useLayoutGeneration — EBATT-306 Sprint 5 dc generate path (D1–D5)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    pending = [];
    fetchMock.mockClear();
    asMock(bridgeCandidateToScene).mockClear();
    asMock(bridgeRackCandidateToScene).mockClear();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("D1: manual dc generate POSTs /spatial/optimize once with the pinned body and commits role-tagged cabinets + dcSystem via the real bridge", async () => {
    const onSceneCommitted = vi.fn();
    const params = makeParams({ form: DC_FORM, onSceneCommitted });
    const hook = renderGeneration(params);

    act(() => { void hook.result.current.handleGenerate(); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/spatial/optimize");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("same-origin");
    expect(init.cache).toBe("no-store");
    // Pinned body: deriveDcSpatialInputs + buildOptimizeBody run REAL — the
    // Sprint-4 case-1 literal (rec12956, 5×4×3 room, "balanced" preset).
    expect(init.body).toBe(
      JSON.stringify(buildOptimizeBody(deriveDcSpatialInputs(rec12956, V_INPUTS, "balanced"))),
    );

    await resolvePending(0, makeDcResult());
    expect(fetchMock).toHaveBeenCalledTimes(1); // ONE fetch total — no enumeration

    // Real-bridge commit: role-tagged charger/battery, zero batteries,
    // dcSystem populated. The stale includeCharger: true did NOT re-tag —
    // applyChargerRole is not on this path (cabinets[1] stays "battery").
    const committed = lastScene(params);
    expect(committed.cabinets).toHaveLength(2);
    expect(committed.cabinets[0].kind).toBe("dcEnclosure");
    expect(dcRole(committed.cabinets[0])).toBe("charger");
    expect(dcRole(committed.cabinets[1])).toBe("battery");
    expect(committed.cabinets[1].kind).toBe("dcEnclosure");
    expect(committed.cabinets.every((c) => c.batteryCount === 0)).toBe(true);
    expect(committed.dcSystem?.systemId).toBe(12956);
    expect(committed.dcSystem?.genericSystemId).toBe("GEN-108V-750AH");
    expect(committed.ventPorts).toEqual([]);
    expect(asMock(bridgeCandidateToScene)).not.toHaveBeenCalled();
    expect(asMock(bridgeRackCandidateToScene)).not.toHaveBeenCalled();
    expect(onSceneCommitted).toHaveBeenCalledTimes(1);
    expect(onSceneCommitted.mock.calls[0][0]).toBe(committed);
    expect(onSceneCommitted.mock.calls[0][1]).toBe("manual");
    expect(hook.result.current.loading).toBe(false);
    expect(hook.result.current.error).toBeNull();
  });

  it("D2: optimize returning zero candidates surfaces dcInfeasibilityMessage byte-exact — no scene commit", async () => {
    const onSceneCommitted = vi.fn();
    const params = makeParams({ form: DC_FORM, onSceneCommitted });
    const hook = renderGeneration(params);

    act(() => { void hook.result.current.handleGenerate(); });
    await resolvePending(0, { candidates: [], bestCandidate: null, roomAnalysis: mockRoomAnalysis });

    expect(hook.result.current.error).toBe(dcInfeasibilityMessage(rec12956, V_INPUTS));
    // No commit: the only setSceneData call is the manual prelude's null.
    expect(asMock(params.setSceneData)).toHaveBeenCalledTimes(1);
    expect(asMock(params.setSceneData)).toHaveBeenLastCalledWith(null);
    expect(onSceneCommitted).not.toHaveBeenCalled();
    expect(hook.result.current.loading).toBe(false);
  });

  it("D6: the 10775 payload's empty-candidate response surfaces dcInfeasibilityMessage (EBATT-377 / #541)", async () => {
    const onSceneCommitted = vi.fn();
    const params = makeParams({ form: DC_FORM, dcSend: SEND_10775, onSceneCommitted });
    const hook = renderGeneration(params);

    act(() => { void hook.result.current.handleGenerate(); });
    await resolvePending(0, { candidates: [], bestCandidate: null, roomAnalysis: mockRoomAnalysis });

    expect(hook.result.current.error).toBe(dcInfeasibilityMessage(rec10775, V_INPUTS));
    expect(onSceneCommitted).not.toHaveBeenCalled();
    expect(hook.result.current.loading).toBe(false);
  });

  it("D3: dc mode with no held payload refuses with NO_DC_PAYLOAD_ERROR and zero fetches", async () => {
    const params = makeParams({ form: { ...INITIAL_FORM, designMode: "dc" }, dcSend: null });
    const hook = renderGeneration(params);

    act(() => { void hook.result.current.handleGenerate(); });
    await advance(0);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(hook.result.current.error).toBe(NO_DC_PAYLOAD_ERROR);
    expect(hook.result.current.loading).toBe(false);
  });

  it("D4: handleCandidateSwitch re-bridges from the stored dc context — zero further fetches, manual commit", async () => {
    const onSceneCommitted = vi.fn();
    const params = makeParams({ form: DC_FORM, onSceneCommitted });
    const hook = renderGeneration(params);
    act(() => { void hook.result.current.handleGenerate(); });
    await resolvePending(0, makeDcResult());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    act(() => { hook.result.current.handleCandidateSwitch(1); });

    expect(fetchMock).toHaveBeenCalledTimes(1); // zero further fetches
    const committed = lastScene(params);
    expect(committed.bestCandidateId).toBe("layout-dc-2"); // candidates[1] re-bridged
    expect(committed.cabinets).toHaveLength(2); // its extra 3rd position ignored
    expect(committed.cabinets[0].kind).toBe("dcEnclosure");
    expect(dcRole(committed.cabinets[0])).toBe("charger");
    expect(committed.dcSystem?.systemId).toBe(12956);
    expect(onSceneCommitted).toHaveBeenCalledTimes(2);
    expect(onSceneCommitted.mock.calls[1][1]).toBe("manual");
    expect(hook.result.current.selectedIndex).toBe(1);
  });

  it("D5: a cabinet generate after dc nulls the dc context — a later candidate switch takes the cabinet branch", async () => {
    const params = makeParams({ form: DC_FORM });
    const hook = renderGeneration(params);
    act(() => { void hook.result.current.handleGenerate(); });
    await resolvePending(0, makeDcResult());
    expect(lastScene(params).dcSystem).toBeDefined();

    // Switch the form to cabinet mode and generate; the payload stays held
    // (§3 step 7 — mode wins, only Remove/reload discards).
    hook.rerender({ ...params, form: INITIAL_FORM });
    act(() => { void hook.result.current.handleGenerate(); });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await resolvePending(1, makeCabinetResult(2));
    expect(asMock(bridgeCandidateToScene)).toHaveBeenCalledTimes(1);
    expect(lastScene(params).dcSystem).toBeUndefined();

    // The switch takes the CABINET branch: were the dc context still set, the
    // real dc bridge would populate dcSystem — the mocked cabinet bridge's
    // scene has none.
    act(() => { hook.result.current.handleCandidateSwitch(1); });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(asMock(bridgeCandidateToScene)).toHaveBeenCalledTimes(2);
    const switched = lastScene(params);
    expect(switched.dcSystem).toBeUndefined();
    expect(switched.cabinets).toEqual([]);
  });

  it("D7: a manual dc generate with a project saves studioSelection built from the dc form (EBATT-541)", async () => {
    const patch = vi.fn();
    const params = makeParams({
      form: DC_FORM,
      project: { stageStatuses: {} } as unknown as ProjectContext,
      patchContextDebounced: patch,
    });
    const hook = renderGeneration(params);
    act(() => { void hook.result.current.handleGenerate(); });
    await resolvePending(0, makeDcResult());

    expect(patch).toHaveBeenCalledTimes(1);
    const sel = patch.mock.calls[0][0].studioSelection;
    expect(sel).toEqual(buildStudioSelection(DC_FORM, DEFAULT_CLEARANCES));
    expect(sel).not.toBeNull();
    expect(sel.designMode).toBe("dc");
    expect(sel.includeCharger).toBe(true);
  });

  it("D9: an unpriced held pick generates a layout and the bridge withholds its price (EBATT-709 case 4)", async () => {
    const onSceneCommitted = vi.fn();
    const params = makeParams({ form: DC_FORM, dcSend: SEND_UNPRICED, onSceneCommitted });
    const hook = renderGeneration(params);

    act(() => { void hook.result.current.handleGenerate(); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/spatial/optimize");
    // The unpriced pick derives the priced twin's body: no price field feeds the optimizer.
    expect(init.body).toBe(
      JSON.stringify(buildOptimizeBody(deriveDcSpatialInputs(recUnpriced, V_INPUTS, "balanced"))),
    );

    await resolvePending(0, makeDcResult());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const committed = lastScene(params);
    expect(committed.cabinets).toHaveLength(2);
    expect(dcRole(committed.cabinets[0])).toBe("charger");
    expect(dcRole(committed.cabinets[1])).toBe("battery");
    expect(committed.dcSystem?.systemId).toBe(12956);
    expect(committed.dcSystem?.genericSystemId).toBe("GEN-108V-750AH");
    // Sprint 2's bridge withholds a pick with no price (dc-scene-bridge.ts:169-174).
    expect(committed.dcSystem?.estimatedLandedCost).toBeNull();
    expect(committed.dcSystem?.landedCostCurrency).toBeNull();
    expect(onSceneCommitted).toHaveBeenCalledTimes(1);
    expect(hook.result.current.error).toBeNull();
  });

  it("D8: a commit during the reopen redraw does not consume the one-shot restore (EBATT-588, #1361)", async () => {
    const patch = vi.fn();
    const restoringRef = { current: true };
    const hook = renderGeneration(makeParams({
      form: DC_FORM,
      project: { stageStatuses: {} } as unknown as ProjectContext,
      patchContextDebounced: patch,
      persistedCandidateIndex: 1,
      restoringRef,
    }));
    const run = async (): Promise<LayoutOptimizationResult> => {
      const result = makeDcResult();
      act(() => { void hook.result.current.handleGenerate(); });
      await resolvePending(pending.length - 1, result);
      return result;
    };

    const redraw = await run();
    expect(hook.result.current.selectedIndex).toBe(1);
    expect(patch).toHaveBeenLastCalledWith(expect.objectContaining({
      selectedCandidateIndex: 1, cabinetPlacements: redraw.candidates[1].positions,
    }));
    restoringRef.current = false;

    const first = await run();
    expect(hook.result.current.selectedIndex).toBe(1);
    expect(patch).toHaveBeenLastCalledWith(expect.objectContaining({
      selectedCandidateIndex: 1, cabinetPlacements: first.candidates[1].positions,
    }));

    const second = await run();
    expect(hook.result.current.selectedIndex).toBe(0);
    expect(patch).toHaveBeenLastCalledWith(expect.objectContaining({
      selectedCandidateIndex: 0, cabinetPlacements: second.candidates[0].positions,
    }));
  });
});
