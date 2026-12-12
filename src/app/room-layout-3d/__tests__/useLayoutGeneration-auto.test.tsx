// @vitest-environment jsdom
/**
 * EBATT-294 Sprint 2 — useLayoutGeneration manual/auto split (T4–T11).
 *
 * Harness: renderHook + fake timers + a deferred global.fetch queue the test
 * resolves explicitly. Mock boundary is ONLY @/lib/3d/spatial-bridge (record
 * bridgeCandidateToScene args) plus fetch — generation-core and sector-wiring
 * run real; computeLayout stays off-path via getSelectedCabinetTemplate
 * returning undefined. Abort emulation per hazard H-T3: the stub promise does
 * NOT auto-reject on abort — tests assert signal.aborted and, where real fetch
 * would reject, manually reject with an error whose name === "AbortError".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { act, renderHook } from "@testing-library/react";

vi.mock("@/lib/3d/spatial-bridge", () => ({
  bridgeCandidateToScene: vi.fn(() => ({ cabinets: [] })),
}));

import { bridgeCandidateToScene } from "@/lib/3d/spatial-bridge";
import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import type { LayoutOptimizationResult } from "@/lib/spatial/types";
import type { ProjectContext } from "@/lib/project-context/types";

import { useLayoutGeneration } from "../useLayoutGeneration";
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

function ok(result: LayoutOptimizationResult): unknown {
  // EBATT-386 Sprint 3: `headers` completes the Response surface the hook now
  // reads (readAnonQuota / the 429 branch). A real Response always has it;
  // omitting it here made the stub diverge from production.
  return {
    ok: true, status: 200, headers: new Headers(),
    json: async () => ({ success: true, result }),
  };
}

/** Real fetch rejects aborts with a DOMException named AbortError — the hook detects by name. */
function abortError(): Error {
  return Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
}

function makeResult(n: number): LayoutOptimizationResult {
  const candidates = Array.from({ length: n }, (_, i) => ({ id: i, positions: [] }));
  return {
    candidates,
    bestCandidate: candidates[0],
    roomAnalysis: {},
  } as unknown as LayoutOptimizationResult;
}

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
    ...overrides,
  };
}

function renderGeneration(params: HookParams) {
  return renderHook((p: HookParams) => useLayoutGeneration(p), { initialProps: params });
}

/** Advance fake timers inside act so timer-fired state commits flush (H-T2). */
async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function resolvePending(index: number, result: LayoutOptimizationResult): Promise<void> {
  await act(async () => {
    pending[index].resolve(ok(result));
    await vi.advanceTimersByTimeAsync(0); // flush the promise chain
  });
}

/** Manual run + resolve: opens the hasResultRef gate for the auto effect. */
async function seedManualResult(
  hook: ReturnType<typeof renderGeneration>,
  result: LayoutOptimizationResult,
): Promise<void> {
  act(() => {
    void hook.result.current.handleGenerate();
  });
  await resolvePending(pending.length - 1, result);
}

describe("useLayoutGeneration — EBATT-294 Sprint 2 manual/auto matrix", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    pending = [];
    fetchMock.mockClear();
    asMock(bridgeCandidateToScene).mockClear();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("T4: manual generate keeps the reset-and-reframe prelude and commits kind 'manual'", async () => {
    const onSceneCommitted = vi.fn();
    const params = makeParams({ onSceneCommitted });
    const hook = renderGeneration(params);

    act(() => {
      void hook.result.current.handleGenerate();
    });

    // Synchronous prelude — asserted before the fetch resolves.
    expect(asMock(params.setActivePreset)).toHaveBeenCalledTimes(1);
    expect(asMock(params.setActivePreset)).toHaveBeenCalledWith(null);
    expect(asMock(params.setCameraType)).toHaveBeenCalledTimes(1);
    expect(asMock(params.setCameraType)).toHaveBeenCalledWith("perspective");
    expect(asMock(params.setSceneData)).toHaveBeenCalledWith(null);
    expect(onSceneCommitted).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(hook.result.current.loading).toBe(true);

    await resolvePending(0, makeResult(2));

    expect(onSceneCommitted).toHaveBeenCalledTimes(1);
    const [scene, kind] = onSceneCommitted.mock.calls[0];
    expect(kind).toBe("manual");
    expect(scene).toEqual({ cabinets: [], ventPorts: [] });
    expect(asMock(params.setSceneData)).toHaveBeenLastCalledWith(scene);
    expect(hook.result.current.loading).toBe(false);
    expect(hook.result.current.error).toBeNull();
  });

  it("T5: auto effect does not re-arm on project identity churn (§2.5 self-retrigger guard)", async () => {
    const projectA = { stageStatuses: {} } as unknown as ProjectContext;
    const params = makeParams({ autoUpdate: true, project: projectA });
    const hook = renderGeneration(params);
    await seedManualResult(hook, makeResult(2));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // One real form edit arms the debounce and fires exactly one auto run.
    const formB: FormState = { ...INITIAL_FORM };
    hook.rerender({ ...params, form: formB });
    await advance(600);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await resolvePending(1, makeResult(2));

    // Write-back simulation: NEW project identity, SAME form reference (H-T1 —
    // a fresh form clone here would legitimately re-arm and invalidate the test).
    const projectB = { ...projectA } as ProjectContext;
    hook.rerender({ ...params, form: formB, project: projectB });
    await advance(5000);
    expect(fetchMock).toHaveBeenCalledTimes(2); // unchanged — no self-retrigger
  });

  it("T6: auto run never touches the three camera-reset vectors and commits kind 'auto'", async () => {
    const onSceneCommitted = vi.fn();
    const params = makeParams({ autoUpdate: true, onSceneCommitted });
    const hook = renderGeneration(params);
    await seedManualResult(hook, makeResult(2));

    // The seed legitimately reset the camera — clear before the never-called
    // assertions (H-T4; no vi.clearAllMocks — it would wipe the fetch counter).
    asMock(params.setActivePreset).mockClear();
    asMock(params.setCameraType).mockClear();
    asMock(params.setSceneData).mockClear();
    onSceneCommitted.mockClear();

    hook.rerender({ ...params, form: { ...INITIAL_FORM } });
    await advance(600);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(hook.result.current.regenerating).toBe(true);
    expect(hook.result.current.loading).toBe(false); // Generate button never disables

    await resolvePending(1, makeResult(2));

    expect(asMock(params.setActivePreset)).not.toHaveBeenCalled();
    expect(asMock(params.setCameraType)).not.toHaveBeenCalled();
    const sceneCalls = asMock(params.setSceneData).mock.calls;
    expect(sceneCalls.length).toBeGreaterThan(0);
    for (const call of sceneCalls) expect(call[0]).not.toBeNull(); // all three vectors covered
    expect(onSceneCommitted).toHaveBeenCalledTimes(1);
    expect(onSceneCommitted.mock.calls[0][1]).toBe("auto");
    expect(hook.result.current.regenerating).toBe(false);
  });

  it("T7: rapid edits collapse to exactly one auto fetch, 600 ms after the last", async () => {
    const params = makeParams({ autoUpdate: true });
    const hook = renderGeneration(params);
    await seedManualResult(hook, makeResult(2));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    hook.rerender({ ...params, form: { ...INITIAL_FORM, batteryCount: "9" } });
    await advance(100);
    hook.rerender({ ...params, form: { ...INITIAL_FORM, batteryCount: "10" } });
    await advance(100);
    hook.rerender({ ...params, form: { ...INITIAL_FORM, batteryCount: "11" } });
    await advance(100);
    expect(fetchMock).toHaveBeenCalledTimes(1); // still debouncing

    await advance(499);
    expect(fetchMock).toHaveBeenCalledTimes(1); // 599 ms after the last edit — nothing
    await advance(1);
    expect(fetchMock).toHaveBeenCalledTimes(2); // fires exactly at 600
    await resolvePending(1, makeResult(2));
  });

  it("T8: latest-wins — superseded auto run is aborted and its AbortError never surfaces", async () => {
    const params = makeParams({ autoUpdate: true });
    const hook = renderGeneration(params);
    await seedManualResult(hook, makeResult(2));

    // Auto run A — left pending.
    hook.rerender({ ...params, form: { ...INITIAL_FORM, batteryCount: "9" } });
    await advance(600);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(pending[1].signal?.aborted).toBe(false);

    // Auto run B supersedes A.
    hook.rerender({ ...params, form: { ...INITIAL_FORM, batteryCount: "10" } });
    await advance(600);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(pending[1].signal?.aborted).toBe(true);
    expect(pending[2].signal?.aborted).toBe(false);

    // A rejects the way real fetch rejects an abort — silent, no error state.
    await act(async () => {
      pending[1].reject(abortError());
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(hook.result.current.error).toBeNull();

    // B commits normally.
    asMock(params.setSceneData).mockClear();
    await resolvePending(2, makeResult(2));
    expect(asMock(params.setSceneData)).toHaveBeenCalledTimes(1);
    expect(asMock(params.setSceneData).mock.calls[0][0]).toMatchObject({ cabinets: [] });
    expect(hook.result.current.error).toBeNull();
    expect(hook.result.current.regenerating).toBe(false);
  });

  it("T9: auto preserves the selected candidate and clamps when fewer return", async () => {
    const params = makeParams({ autoUpdate: true });
    const hook = renderGeneration(params);
    await seedManualResult(hook, makeResult(3));
    expect(hook.result.current.selectedIndex).toBe(0);

    act(() => {
      hook.result.current.handleCandidateSwitch(1);
    });
    expect(hook.result.current.selectedIndex).toBe(1);

    // Auto run 1: two candidates → keepIndex = min(1, 1) = 1.
    const resultTwo = makeResult(2);
    hook.rerender({ ...params, form: { ...INITIAL_FORM, batteryCount: "9" } });
    await advance(600);
    await resolvePending(1, resultTwo);
    const bridge = asMock(bridgeCandidateToScene);
    expect(bridge.mock.calls[bridge.mock.calls.length - 1][0]).toBe(resultTwo.candidates[1]);
    expect(hook.result.current.selectedIndex).toBe(1);

    // Auto run 2: one candidate → clamps to 0.
    const resultOne = makeResult(1);
    hook.rerender({ ...params, form: { ...INITIAL_FORM, batteryCount: "10" } });
    await advance(600);
    await resolvePending(2, resultOne);
    expect(bridge.mock.calls[bridge.mock.calls.length - 1][0]).toBe(resultOne.candidates[0]);
    expect(hook.result.current.selectedIndex).toBe(0);
  });

  it("T10a: autoUpdate OFF — form changes never fire an auto fetch (seeded)", async () => {
    const params = makeParams({ autoUpdate: false });
    const hook = renderGeneration(params);
    await seedManualResult(hook, makeResult(2));

    hook.rerender({ ...params, form: { ...INITIAL_FORM, batteryCount: "9" } });
    await advance(5000);
    expect(fetchMock).toHaveBeenCalledTimes(1); // the manual seed only
  });

  it("T10b: autoUpdate ON but no prior result — form changes fire nothing", async () => {
    const params = makeParams({ autoUpdate: true });
    const hook = renderGeneration(params);

    hook.rerender({ ...params, form: { ...INITIAL_FORM, batteryCount: "9" } });
    await advance(5000);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("T10c: invalid form — silent gate, no fetch and no error churn", async () => {
    const params = makeParams({ autoUpdate: true });
    const hook = renderGeneration(params);
    await seedManualResult(hook, makeResult(2));

    hook.rerender({ ...params, form: { ...INITIAL_FORM, batteryCount: "" } });
    await advance(5000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(hook.result.current.error).toBeNull();
  });

  it("T11: manual precedence — armed auto timer is skipped while a manual run is in flight", async () => {
    const params = makeParams({ autoUpdate: true });
    const hook = renderGeneration(params);
    await seedManualResult(hook, makeResult(2));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Arm the auto debounce with a form edit…
    hook.rerender({ ...params, form: { ...INITIAL_FORM, batteryCount: "9" } });
    await advance(100);

    // …then start a manual run before it fires. The prelude's state updates do
    // NOT clear the armed timer (effect deps are exactly [form, autoUpdate]).
    act(() => {
      void hook.result.current.handleGenerate();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const manual = pending[1];
    expect(manual.signal?.aborted).toBe(false);

    // Timer fires mid-manual-flight → auto skipped, manual's signal untouched.
    await advance(600);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(manual.signal?.aborted).toBe(false);

    await resolvePending(1, makeResult(2));
    expect(hook.result.current.loading).toBe(false);
    expect(hook.result.current.error).toBeNull();
  });
});
