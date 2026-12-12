// @vitest-environment jsdom
/**
 * EBATT-301 Sprint 5 — useLayoutGeneration rack generate path (R1–R8 = spec
 * §5-Sprint-5 tests #1–#8, plan §7/P12; R9 = review-pass regression — config
 * switch must never abort an in-flight manual run).
 *
 * Harness replicated from useLayoutGeneration-auto.test.tsx (renderHook + fake
 * timers + a deferred global.fetch queue the test settles explicitly) plus
 * makeProject() from useLayoutGeneration-candidate.test.tsx for the
 * persistence case. Mock boundary (P12): BOTH bridge modules the hook imports —
 * @/lib/3d/spatial-bridge (cabinet) and @/lib/3d/rack-scene-bridge (rack) —
 * plus fetch; rack-mode.ts / generation-core.ts / sector-wiring.ts run REAL, so
 * request bodies and error strings are the production ones, not stubs.
 * Enumeration fixtures nest candidates/stats/requestedCount under `result`
 * (the apiSuccess envelope shape, racks/optimize route.ts). Abort emulation per
 * hazard H-T3: the stub promise does NOT auto-reject on abort — R6 settles the
 * stale fetch with a VALID payload to prove the seq guard alone drops it.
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

import { bridgeCandidateToScene } from "@/lib/3d/spatial-bridge";
import { bridgeRackCandidateToScene } from "@/lib/3d/rack-scene-bridge";
import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import type { CabinetRow } from "@/lib/cabinets/types";
import type {
  RackConfigCandidate,
  RackConfigResult,
} from "@/lib/calculations/shared/rack-config-types";
import type { LayoutOptimizationResult } from "@/lib/spatial/types";
import type { ProjectContext } from "@/lib/project-context/types";

import { useLayoutGeneration } from "../useLayoutGeneration";
import { buildOptimizeBody } from "../sector-wiring";
import { INITIAL_FORM, type FormState } from "../DesignFormPanel";

type HookParams = Parameters<typeof useLayoutGeneration>[0];

const asMock = (fn: unknown): Mock => fn as Mock;

/** Deferred-fetch queue: every fetch call parks here until the test settles it. */
interface PendingFetch {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
  signal: AbortSignal | null | undefined;
}
let pending: PendingFetch[] = [];

const fetchMock = vi.fn(
  (_url: unknown, init?: RequestInit) =>
    new Promise((resolve, reject) => {
      pending.push({ resolve, reject, signal: init?.signal });
    }),
);

/** Success envelope — works for both the spatial result and the rack
 *  enumeration result (each nests under `result`, apiSuccess shape). */
function ok(result: unknown): unknown {
  // EBATT-386 Sprint 3: `headers` completes the Response surface the hook now
  // reads (readAnonQuota / the 429 branch). A real Response always has it;
  // omitting it here made the stub diverge from production.
  return {
    ok: true, status: 200, headers: new Headers(),
    json: async () => ({ success: true, result }),
  };
}

function makeResult(n: number): LayoutOptimizationResult {
  const candidates = Array.from({ length: n }, (_, i) => ({ id: i, positions: [] }));
  return {
    candidates,
    bestCandidate: candidates[0],
    roomAnalysis: {},
  } as unknown as LayoutOptimizationResult;
}

/** Minimal project so the write-back patch site runs (candidate-test convention). */
function makeProject(): ProjectContext {
  return { stageStatuses: {} } as unknown as ProjectContext;
}

const makeFrame = (over: Partial<CabinetRow>): CabinetRow =>
  ({
    id: "fr-1",
    name: "Open Frame",
    category: "rack_mount",
    width_mm: 600,
    height_mm: 1600,
    depth_mm: 400,
    is_open_frame: 1,
    frame_material: null,
    frame_weight_kg: 90,
    ...over,
  }) as CabinetRow;

const makeConfig = (over: Partial<RackConfigCandidate>): RackConfigCandidate => ({
  id: "rack-config-1",
  frameId: "fr-1",
  frameName: "C&D",
  tierCount: 3,
  tierSpacingMm: 400,
  tierDepthPositions: [1, 1, 1],
  unitsAlongLength: 4,
  perTierCapacity: [8, 8, 8],
  rackCapacity: 24,
  racksNeeded: 2,
  totalCapacity: 48,
  unusedPositions: 40,
  perTierLoadKg: 200,
  totalWeightKg: 380,
  footprint: { rackWidthM: 0.6, rackDepthM: 0.4, totalAreaM2: 0.48 },
  floorLoadingKgM2: 1208.3,
  seismicRating: "UBC Zone 4",
  reviewStatus: "verified",
  scores: { footprint: 0.8, accessibility: 0.9, compliance: 0.7, seismic: 1, composite: 0.87 },
  ...over,
});

const FRAMES: CabinetRow[] = [
  makeFrame({}),
  makeFrame({ id: "fr-2", name: "Alt Frame", frame_material: "steel" }),
];

const CONFIGS: RackConfigCandidate[] = [
  makeConfig({}),
  makeConfig({ id: "rack-config-2", frameId: "fr-2", frameName: "Alt", tierCount: 2 }),
];

const STATS: RackConfigResult["stats"] = {
  framesConsidered: 14,
  framesFeasible: 2,
  pruned: { tier_ventilation: 8, seismic: 4 },
};

function makeEnumResult(candidates: RackConfigCandidate[] = CONFIGS): RackConfigResult {
  return { candidates, stats: STATS, requestedCount: 8 };
}

/** Valid rack form: INITIAL_FORM passes validateDesignForm; the rack gate
 *  additionally needs a positive weight (EBATT-299 carrier field). */
const RACK_FORM: FormState = { ...INITIAL_FORM, designMode: "rack", batteryWeightKg: "25" };

function makeParams(overrides: Partial<HookParams> = {}): HookParams {
  return {
    form: INITIAL_FORM,
    project: null,
    patchContextDebounced: vi.fn(),
    setForm: vi.fn() as unknown as HookParams["setForm"],
    computedSystemVoltage: 48,
    getSelectedCabinet: () => null,
    getSelectedCabinetTemplate: () => undefined,
    currentClearances: DEFAULT_CLEARANCES,
    wfState: null,
    reportResult: vi.fn() as unknown as HookParams["reportResult"],
    ventPorts: [],
    setSceneData: vi.fn() as unknown as HookParams["setSceneData"],
    setActivePreset: vi.fn() as unknown as HookParams["setActivePreset"],
    setCameraType: vi.fn() as unknown as HookParams["setCameraType"],
    rackFrames: FRAMES,
    ...overrides,
  };
}

function renderGeneration(params: HookParams) {
  return renderHook((p: HookParams) => useLayoutGeneration(p), { initialProps: params });
}

/** Advance fake timers inside act so timer-fired state commits flush. */
async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function resolvePending(index: number, payload: unknown): Promise<void> {
  await act(async () => {
    pending[index].resolve(ok(payload));
    await vi.advanceTimersByTimeAsync(0); // flush the promise chain
  });
}

/** Manual rack generate fully settled: enumeration then placement. */
async function seedRackResult(
  hook: ReturnType<typeof renderGeneration>,
  spatial: LayoutOptimizationResult,
  enumeration: RackConfigResult = makeEnumResult(),
): Promise<void> {
  act(() => {
    void hook.result.current.handleGenerate();
  });
  await resolvePending(pending.length - 1, enumeration);
  await resolvePending(pending.length - 1, spatial);
}

describe("useLayoutGeneration — EBATT-301 Sprint 5 rack generate path (R1–R8)", () => {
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

  it("R1: manual rack generate issues exactly two POSTs in order and commits via the rack bridge", async () => {
    const onSceneCommitted = vi.fn();
    const params = makeParams({ form: RACK_FORM, onSceneCommitted });
    const hook = renderGeneration(params);

    act(() => {
      void hook.result.current.handleGenerate();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/racks/optimize");

    await resolvePending(0, makeEnumResult());
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe("/api/v1/spatial/optimize");

    const spatial = makeResult(2);
    await resolvePending(1, spatial);
    expect(fetchMock).toHaveBeenCalledTimes(2); // no third POST

    // Commit came from the rack bridge, never the cabinet one.
    expect(asMock(bridgeRackCandidateToScene)).toHaveBeenCalledTimes(1);
    expect(asMock(bridgeCandidateToScene)).not.toHaveBeenCalled();
    const bridgeArgs = asMock(bridgeRackCandidateToScene).mock.calls[0];
    expect(bridgeArgs[0]).toBe(spatial.candidates[0]); // bestCandidate pick
    expect(bridgeArgs[5]).toBe(CONFIGS[0]); // top config (manual reset to 0)
    expect(bridgeArgs[6]).toBe(FRAMES[0]); // frame looked up by frameId

    // Committed scene is the rack bridge's return + ventPorts (no charger role).
    const committed = { cabinets: [{ id: "rack-unit" }], ventPorts: [] };
    expect(asMock(params.setSceneData)).toHaveBeenLastCalledWith(committed);
    expect(onSceneCommitted).toHaveBeenCalledTimes(1);
    expect(onSceneCommitted.mock.calls[0][0]).toEqual(committed);
    expect(onSceneCommitted.mock.calls[0][1]).toBe("manual");

    expect(hook.result.current.rackConfigs).toBe(CONFIGS);
    expect(hook.result.current.rackConfigIndex).toBe(0);
    expect(hook.result.current.loading).toBe(false);
    expect(hook.result.current.error).toBeNull();
  });

  it("R2: rack persistence patch matches the cabinet-mode patch fixture in shape", async () => {
    // Cabinet-mode fixture patch.
    const cabinetPatchFn = vi.fn();
    const cabParams = makeParams({ project: makeProject(), patchContextDebounced: cabinetPatchFn });
    const cabHook = renderGeneration(cabParams);
    act(() => {
      void cabHook.result.current.handleGenerate();
    });
    await resolvePending(pending.length - 1, makeResult(2));
    expect(cabinetPatchFn).toHaveBeenCalledTimes(1);
    const cabinetPatch = cabinetPatchFn.mock.calls[0][0];
    cabHook.unmount();

    // Rack-mode patch.
    const rackPatchFn = vi.fn();
    const rackParams = makeParams({
      form: RACK_FORM,
      project: makeProject(),
      patchContextDebounced: rackPatchFn,
    });
    const rackHook = renderGeneration(rackParams);
    const spatial = makeResult(2);
    await seedRackResult(rackHook, spatial);
    expect(rackPatchFn).toHaveBeenCalledTimes(1);
    const rackPatch = rackPatchFn.mock.calls[0][0];

    // SHAPE parity (§2.3): identical key set; placements are the chosen
    // candidate's UNTIERED positions by identity (no per-tier expansion).
    expect(Object.keys(rackPatch).sort()).toEqual(Object.keys(cabinetPatch).sort());
    expect(rackPatch.cabinetPlacements).toBe(spatial.candidates[0].positions);
    expect(rackPatch.roomDimensions).toEqual(cabinetPatch.roomDimensions);
    expect(rackPatch.sectorPreset).toBe(cabinetPatch.sectorPreset);
    expect(rackPatch.selectedCandidateIndex).toBe(0);
  });

  it("R3: empty filtered configs surface the prune summary and skip the second POST", async () => {
    const params = makeParams({ form: RACK_FORM });
    const hook = renderGeneration(params);

    act(() => {
      void hook.result.current.handleGenerate();
    });
    await resolvePending(0, {
      candidates: [],
      stats: { framesConsidered: 14, framesFeasible: 0, pruned: { tier_ventilation: 8, seismic: 6 } },
      requestedCount: 8,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1); // no spatial POST
    expect(hook.result.current.error).toBe(
      "No feasible rack configuration — 0 feasible of 14 frames (seismic ×6, tier_ventilation ×8)",
    );
    expect(hook.result.current.loading).toBe(false);
    expect(asMock(bridgeRackCandidateToScene)).not.toHaveBeenCalled();
  });

  it("R4: handleRackConfigSwitch re-POSTs only /spatial/optimize with the NEW config's re-looked-up frame; camera untouched", async () => {
    const params = makeParams({ form: RACK_FORM });
    const hook = renderGeneration(params);
    await seedRackResult(hook, makeResult(2));
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // The manual seed legitimately reset the camera in its prelude — clear
    // before the never-called assertions (auto-test T6 convention).
    asMock(params.setActivePreset).mockClear();
    asMock(params.setCameraType).mockClear();

    act(() => {
      hook.result.current.handleRackConfigSwitch(1);
    });
    expect(fetchMock).toHaveBeenCalledTimes(3); // exactly one further POST…
    expect(fetchMock.mock.calls[2][0]).toBe("/api/v1/spatial/optimize"); // …spatial only
    expect(hook.result.current.regenerating).toBe(true);

    const spatial = makeResult(2);
    await resolvePending(2, spatial);

    expect(asMock(params.setActivePreset)).not.toHaveBeenCalled();
    expect(asMock(params.setCameraType)).not.toHaveBeenCalled();
    expect(hook.result.current.rackConfigIndex).toBe(1);
    expect(hook.result.current.regenerating).toBe(false);

    // The placement ran with config[1] and the frame re-looked-up for ITS
    // frameId (fr-2 — a different family than the seeded fr-1, plan P6).
    const lastBridge = asMock(bridgeRackCandidateToScene).mock.calls.at(-1)!;
    expect(lastBridge[5]).toBe(CONFIGS[1]);
    expect(lastBridge[6]).toBe(FRAMES[1]);
  });

  it("R5: handleCandidateSwitch in rack mode re-bridges with the stored config — zero fetches", async () => {
    const params = makeParams({ form: RACK_FORM });
    const hook = renderGeneration(params);
    const spatial = makeResult(2);
    await seedRackResult(hook, spatial);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(asMock(bridgeRackCandidateToScene)).toHaveBeenCalledTimes(1);

    act(() => {
      hook.result.current.handleCandidateSwitch(1);
    });

    expect(fetchMock).toHaveBeenCalledTimes(2); // zero further fetches
    expect(asMock(bridgeRackCandidateToScene)).toHaveBeenCalledTimes(2);
    const lastBridge = asMock(bridgeRackCandidateToScene).mock.calls.at(-1)!;
    expect(lastBridge[0]).toBe(spatial.candidates[1]);
    expect(lastBridge[5]).toBe(CONFIGS[0]); // stored rack context reused
    expect(lastBridge[6]).toBe(FRAMES[0]);
    expect(asMock(bridgeCandidateToScene)).not.toHaveBeenCalled();
    expect(hook.result.current.selectedIndex).toBe(1);
  });

  it("R6: a manual run preempts an in-flight rack auto run — abort observed, stale seq never commits", async () => {
    const params = makeParams({ form: RACK_FORM, autoUpdate: true });
    const hook = renderGeneration(params);
    await seedRackResult(hook, makeResult(2));
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Auto run A: a form edit arms the debounce; its enumeration stays pending.
    hook.rerender({ ...params, form: { ...RACK_FORM, batteryCount: "9" } });
    await advance(600);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2][0]).toBe("/api/v1/racks/optimize");
    expect(pending[2].signal?.aborted).toBe(false);

    // Manual run preempts A mid-enumeration (latest wins across the 2-fetch sequence).
    act(() => {
      void hook.result.current.handleGenerate();
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(pending[2].signal?.aborted).toBe(true); // abort observed
    expect(pending[3].signal?.aborted).toBe(false);

    // Settle the STALE enumeration with a VALID payload after preemption: the
    // seq guard alone must drop it — no spatial POST, no bridge, no commit.
    asMock(bridgeRackCandidateToScene).mockClear();
    asMock(params.setSceneData).mockClear();
    await resolvePending(2, makeEnumResult());
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(asMock(bridgeRackCandidateToScene)).not.toHaveBeenCalled();
    expect(asMock(params.setSceneData)).not.toHaveBeenCalled();

    // The manual run proceeds to placement and commits normally.
    await resolvePending(3, makeEnumResult());
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(fetchMock.mock.calls[4][0]).toBe("/api/v1/spatial/optimize");
    await resolvePending(4, makeResult(2));
    expect(asMock(bridgeRackCandidateToScene)).toHaveBeenCalledTimes(1);
    expect(hook.result.current.error).toBeNull();
    expect(hook.result.current.loading).toBe(false);
    expect(hook.result.current.regenerating).toBe(false);
  });

  it("R7: missing battery weight refuses with the exact §4.2 error and zero fetches", async () => {
    // INITIAL_FORM's batteryWeightKg is "" — the carrier field unset.
    const params = makeParams({ form: { ...INITIAL_FORM, designMode: "rack" } });
    const hook = renderGeneration(params);

    act(() => {
      void hook.result.current.handleGenerate();
    });
    await advance(0);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(hook.result.current.error).toBe(
      "Open-rack design needs a battery weight (kg) — pick a battery with a datasheet weight or enter one.",
    );
    expect(hook.result.current.loading).toBe(false);
  });

  it("R8: cabinet-mode requests send today's body plus the enclosed declaration (fixture diff)", async () => {
    const params = makeParams(); // INITIAL_FORM — designMode "cabinet", rack props threaded
    const hook = renderGeneration(params);

    act(() => {
      void hook.result.current.handleGenerate();
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/spatial/optimize");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("same-origin");
    expect(init.cache).toBe("no-store");
    // Body fixture: buildOptimizeBody runs REAL in this harness — today's cabinet
    // construction (no template, no weight, no charger → count passthrough, mm→m)
    // now declaring batteryUnits enclosed (EBATT-632, Sprint 5).
    expect(init.body).toBe(
      JSON.stringify(
        buildOptimizeBody({
          room: { length: 5, width: 4, height: 3 },
          batteryWidth: 137 / 1000,
          batteryDepth: 228 / 1000,
          batteryHeight: 213 / 1000,
          batteryCount: 8,
          systemVoltage: 48,
          sectorPreset: "balanced",
          unitWeightKg: undefined, enclosed: true,
        }),
      ),
    );

    await resolvePending(0, makeResult(2));
    expect(asMock(bridgeCandidateToScene)).toHaveBeenCalledTimes(1);
    expect(asMock(bridgeRackCandidateToScene)).not.toHaveBeenCalled();
    expect(hook.result.current.rackConfigs).toBeNull();
    expect(hook.result.current.error).toBeNull();
  });

  it("R9: a config switch during an in-flight manual generate is a no-op — flags clear on settle, auto-update stays alive", async () => {
    const params = makeParams({ form: RACK_FORM, autoUpdate: true });
    const hook = renderGeneration(params);
    await seedRackResult(hook, makeResult(2)); // populates rackConfigs — the select is live
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Second MANUAL generate: its enumeration parks pending (two-fetch flight).
    act(() => {
      void hook.result.current.handleGenerate();
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(hook.result.current.loading).toBe(true);

    // Config switch mid-flight: must NOT abort the manual run, fire a fetch,
    // move the index, or enter the regenerating state.
    act(() => {
      hook.result.current.handleRackConfigSwitch(1);
    });
    expect(fetchMock).toHaveBeenCalledTimes(3); // no fourth POST
    expect(pending[2].signal?.aborted).toBe(false); // manual run not aborted
    expect(hook.result.current.rackConfigIndex).toBe(0);
    expect(hook.result.current.regenerating).toBe(false);

    // The manual run settles normally and clears its own flags.
    await resolvePending(2, makeEnumResult());
    expect(fetchMock.mock.calls[3][0]).toBe("/api/v1/spatial/optimize");
    await resolvePending(3, makeResult(2));
    expect(hook.result.current.loading).toBe(false);
    expect(hook.result.current.regenerating).toBe(false);
    expect(hook.result.current.error).toBeNull();

    // manualInFlightRef cleared, observed behaviourally: the auto effect's
    // "never abort a manual run" guard no longer blocks — a form edit fires
    // an auto run after the debounce. (A stuck ref would block it forever.)
    hook.rerender({ ...params, form: { ...RACK_FORM, batteryCount: "9" } });
    await advance(600);
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(fetchMock.mock.calls[4][0]).toBe("/api/v1/racks/optimize");

    // And a post-settle config switch works again (not permanently dead).
    await resolvePending(4, makeEnumResult());
    await resolvePending(5, makeResult(2));
    act(() => {
      hook.result.current.handleRackConfigSwitch(1);
    });
    expect(hook.result.current.rackConfigIndex).toBe(1);
    await resolvePending(pending.length - 1, makeResult(2));
    expect(hook.result.current.regenerating).toBe(false);
  });

  it("R10: a commit during the reopen redraw does not consume the one-shot restore (EBATT-588, #1361)", async () => {
    const patch = vi.fn();
    const restoringRef = { current: true };
    const hook = renderGeneration(makeParams({
      form: RACK_FORM,
      project: makeProject(),
      patchContextDebounced: patch,
      persistedCandidateIndex: 1,
      restoringRef,
    }));
    const bridged = (): unknown => asMock(bridgeRackCandidateToScene).mock.calls.at(-1)![0];

    const redraw = makeResult(3);
    await seedRackResult(hook, redraw);
    expect(bridged()).toBe(redraw.candidates[1]);
    expect(hook.result.current.selectedIndex).toBe(1);
    restoringRef.current = false;

    const first = makeResult(3);
    await seedRackResult(hook, first);
    expect(bridged()).toBe(first.candidates[1]);
    expect(hook.result.current.selectedIndex).toBe(1);
    expect(patch).toHaveBeenLastCalledWith(expect.objectContaining({ selectedCandidateIndex: 1 }));

    const second = makeResult(3);
    await seedRackResult(hook, second);
    expect(bridged()).toBe(second.bestCandidate);
    expect(hook.result.current.selectedIndex).toBe(0);
    expect(patch).toHaveBeenLastCalledWith(expect.objectContaining({ selectedCandidateIndex: 0 }));
  });
});
