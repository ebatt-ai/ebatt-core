// @vitest-environment jsdom
/**
 * EBATT-296 Sprint 2 — useLayoutGeneration candidate camera/persistence/restore
 * matrix (C1–C11).
 *
 * Harness is copied verbatim from useLayoutGeneration-auto.test.tsx (renderHook +
 * fake timers + a deferred global.fetch queue the test resolves explicitly; mock
 * boundary is ONLY @/lib/3d/spatial-bridge plus fetch). New surface here:
 *   - `persistedCandidateIndex` threaded through makeParams overrides.
 *   - a non-null `project` so the write-back patch is exercised.
 *   - EBATT-588 Sprint 3 (C9–C11): `persistedCandidateIndex: undefined` with a
 *     null project is the "project still loading" state; a rerender supplies the
 *     project and its index, which is when the late restore fires.
 *
 * C1 pins the camera fix at the mock level (setActivePreset/setCameraType are NOT
 * called on the switch path); the real canvas-node-identity proof (P1 gate) is the
 * Sprint 5 §8.A runtime spec, not a unit test (spec §2.1, plan R5).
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
import { INITIAL_FORM } from "../DesignFormPanel";
import { AUTO_UPDATE_DEBOUNCE_MS } from "../generation-core";
import { buildStudioSelection } from "../studio-selection";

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

function makeResult(n: number): LayoutOptimizationResult {
  const candidates = Array.from({ length: n }, (_, i) => ({ id: i, positions: [] }));
  return {
    candidates,
    bestCandidate: candidates[0],
    roomAnalysis: {},
  } as unknown as LayoutOptimizationResult;
}

/** Minimal project so the write-back patch site runs (§4.2 both patch fields). */
function makeProject(): ProjectContext {
  return { stageStatuses: {} } as unknown as ProjectContext;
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

/** Advance fake timers inside act so timer-fired state commits flush. */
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

/** Last argument the bridge was invoked with (the chosen candidate). */
function lastBridgedCandidate(): unknown {
  const bridge = asMock(bridgeCandidateToScene);
  return bridge.mock.calls[bridge.mock.calls.length - 1][0];
}

describe("useLayoutGeneration — EBATT-296 Sprint 2 candidate matrix (C1–C11)", () => {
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

  it("C1: candidate switch never resets the camera and commits kind 'manual'", async () => {
    const onSceneCommitted = vi.fn();
    const params = makeParams({ onSceneCommitted });
    const hook = renderGeneration(params);
    await seedManualResult(hook, makeResult(3));

    // The manual seed legitimately reset the camera in its prelude — clear before
    // the never-called assertions (mirror auto T6; no clearAllMocks — it would
    // wipe the fetch counter).
    asMock(params.setActivePreset).mockClear();
    asMock(params.setCameraType).mockClear();
    asMock(params.setSceneData).mockClear();
    onSceneCommitted.mockClear();

    act(() => {
      hook.result.current.handleCandidateSwitch(1);
    });

    expect(asMock(params.setActivePreset)).not.toHaveBeenCalled();
    expect(asMock(params.setCameraType)).not.toHaveBeenCalled();
    expect(asMock(params.setSceneData)).toHaveBeenCalledTimes(1);
    expect(asMock(params.setSceneData).mock.calls[0][0]).not.toBeNull();
    expect(onSceneCommitted).toHaveBeenCalledTimes(1);
    expect(onSceneCommitted.mock.calls[0][1]).toBe("manual");
    expect(hook.result.current.selectedIndex).toBe(1);
  });

  it("C2: candidate switch persists selectedCandidateIndex alongside placements/dims", async () => {
    const patchContextDebounced = vi.fn();
    const params = makeParams({ project: makeProject(), patchContextDebounced });
    const hook = renderGeneration(params);
    await seedManualResult(hook, makeResult(3));

    patchContextDebounced.mockClear();
    act(() => {
      hook.result.current.handleCandidateSwitch(1);
    });

    expect(patchContextDebounced).toHaveBeenCalledTimes(1);
    expect(patchContextDebounced).toHaveBeenLastCalledWith(
      expect.objectContaining({
        selectedCandidateIndex: 1,
        cabinetPlacements: expect.any(Array),
        roomDimensions: expect.any(Object),
        // EBATT-541 case 9: the switch saves the live form's selection.
        studioSelection: buildStudioSelection(INITIAL_FORM, DEFAULT_CLEARANCES),
      }),
    );
  });

  it("C2b: a manual generate on a stale project sends no stageStatuses (EBATT-550)", async () => {
    const patchContextDebounced = vi.fn();
    const params = makeParams({
      project: { stageStatuses: { 9: "stale" } } as unknown as ProjectContext,
      patchContextDebounced,
    });
    const hook = renderGeneration(params);
    await seedManualResult(hook, makeResult(3));

    // runOptimize's persist site (EBATT-248 used to add {9: 'touched'} here).
    expect(patchContextDebounced).toHaveBeenCalled();
    const patch = patchContextDebounced.mock.calls.at(-1)![0];
    expect(patch).toHaveProperty("cabinetPlacements");
    expect(patch).not.toHaveProperty("stageStatuses");
  });

  it("C3: first manual generate restores the persisted candidate index", async () => {
    const patchContextDebounced = vi.fn();
    const params = makeParams({
      persistedCandidateIndex: 2,
      project: makeProject(),
      patchContextDebounced,
    });
    const hook = renderGeneration(params);

    const result = makeResult(4);
    act(() => {
      void hook.result.current.handleGenerate();
    });
    await resolvePending(pending.length - 1, result);

    expect(lastBridgedCandidate()).toBe(result.candidates[2]);
    expect(hook.result.current.selectedIndex).toBe(2);
    // EBATT-541 case 8: the generate save carries the studio selection. Non-null,
    // so the matcher below cannot pass on null === null.
    const selection = buildStudioSelection(INITIAL_FORM, DEFAULT_CLEARANCES);
    expect(selection).not.toBeNull();
    expect(patchContextDebounced).toHaveBeenLastCalledWith(
      expect.objectContaining({ selectedCandidateIndex: 2, studioSelection: selection }),
    );
  });

  it("C4: restore clamps an over-range persisted index into the fresh candidate list", async () => {
    const params = makeParams({ persistedCandidateIndex: 5, project: makeProject() });
    const hook = renderGeneration(params);

    const result = makeResult(2);
    act(() => {
      void hook.result.current.handleGenerate();
    });
    await resolvePending(pending.length - 1, result);

    expect(lastBridgedCandidate()).toBe(result.candidates[1]);
    expect(hook.result.current.selectedIndex).toBe(1);
  });

  it("C5: the restore is one-shot — a second manual generate reverts to best-candidate", async () => {
    const patchContextDebounced = vi.fn();
    const params = makeParams({
      persistedCandidateIndex: 2,
      project: makeProject(),
      patchContextDebounced,
    });
    const hook = renderGeneration(params);

    // First manual generate → restores index 2.
    const first = makeResult(4);
    act(() => {
      void hook.result.current.handleGenerate();
    });
    await resolvePending(pending.length - 1, first);
    expect(hook.result.current.selectedIndex).toBe(2);

    // Second manual generate → one-shot consumed, back to best candidate (0).
    patchContextDebounced.mockClear();
    const second = makeResult(4);
    act(() => {
      void hook.result.current.handleGenerate();
    });
    await resolvePending(pending.length - 1, second);

    expect(lastBridgedCandidate()).toBe(second.bestCandidate);
    expect(hook.result.current.selectedIndex).toBe(0);
    expect(patchContextDebounced).toHaveBeenLastCalledWith(
      expect.objectContaining({ selectedCandidateIndex: 0 }),
    );
  });

  it("C6: a failed first manual run leaves the restore unconsumed for the retry", async () => {
    const params = makeParams({ persistedCandidateIndex: 2, project: makeProject() });
    const hook = renderGeneration(params);

    // First manual run rejects with a non-abort (network) error — the code never
    // reaches the candidates>0 success block, so restoreConsumedRef stays false.
    act(() => {
      void hook.result.current.handleGenerate();
    });
    await act(async () => {
      pending[pending.length - 1].reject(new Error("network down"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(hook.result.current.error).toBe("network down");

    // Retry: the restore still applies.
    const result = makeResult(4);
    act(() => {
      void hook.result.current.handleGenerate();
    });
    await resolvePending(pending.length - 1, result);

    expect(lastBridgedCandidate()).toBe(result.candidates[2]);
    expect(hook.result.current.selectedIndex).toBe(2);
    expect(hook.result.current.error).toBeNull();
  });

  it("C7: an auto run ignores the persisted index and persists the live selection", async () => {
    const patchContextDebounced = vi.fn();
    const params = makeParams({
      autoUpdate: true,
      persistedCandidateIndex: 2,
      project: makeProject(),
      patchContextDebounced,
    });
    const hook = renderGeneration(params);

    // Manual seed (3 candidates) restores persisted index 2…
    await seedManualResult(hook, makeResult(3));
    expect(hook.result.current.selectedIndex).toBe(2);
    // …then the user switches to a different candidate (live selection = 1).
    act(() => {
      hook.result.current.handleCandidateSwitch(1);
    });
    expect(hook.result.current.selectedIndex).toBe(1);

    // Auto run with 2 candidates: keepIndex = min(1, 1) = 1, independent of the
    // persisted 2. The write-back carries the live selection, not the persisted one.
    patchContextDebounced.mockClear();
    const auto = makeResult(2);
    hook.rerender({ ...params, form: { ...INITIAL_FORM, batteryCount: "9" } });
    await advance(600);
    await resolvePending(pending.length - 1, auto);

    expect(lastBridgedCandidate()).toBe(auto.candidates[1]);
    expect(hook.result.current.selectedIndex).toBe(1);
    expect(patchContextDebounced).toHaveBeenLastCalledWith(
      expect.objectContaining({ selectedCandidateIndex: 1 }),
    );
  });

  it("C8: a commit during the reopen redraw does not consume the one-shot (EBATT-588, #1361)", async () => {
    const patchContextDebounced = vi.fn();
    const restoringRef = { current: true }; // RoomLayout3DClient's redraw in flight
    const hook = renderGeneration(makeParams({
      persistedCandidateIndex: 2,
      project: makeProject(),
      patchContextDebounced,
      restoringRef,
    }));
    const run = async (): Promise<LayoutOptimizationResult> => {
      const result = makeResult(4);
      act(() => { void hook.result.current.handleGenerate(); });
      await resolvePending(pending.length - 1, result);
      return result;
    };

    // Reopen redraw → draws the saved index.
    const redraw = await run();
    expect(lastBridgedCandidate()).toBe(redraw.candidates[2]);
    expect(hook.result.current.selectedIndex).toBe(2);
    restoringRef.current = false; // the client's .finally

    // First user Generate → still the saved index, and that is what it saves.
    const first = await run();
    expect(lastBridgedCandidate()).toBe(first.candidates[2]);
    expect(hook.result.current.selectedIndex).toBe(2);
    expect(patchContextDebounced).toHaveBeenLastCalledWith(
      expect.objectContaining({ selectedCandidateIndex: 2 }),
    );

    // Second user Generate → one-shot spent, best-first (C5 behaviour).
    const second = await run();
    expect(lastBridgedCandidate()).toBe(second.bestCandidate);
    expect(hook.result.current.selectedIndex).toBe(0);
    expect(patchContextDebounced).toHaveBeenLastCalledWith(
      expect.objectContaining({ selectedCandidateIndex: 0 }),
    );
  });

  it("C9: a commit before the project loads keeps the one-shot; the late restore switches with zero fetches (EBATT-588 Sprint 3)", async () => {
    const patch = vi.fn();
    const params = makeParams({ project: null, persistedCandidateIndex: undefined, patchContextDebounced: patch });
    const hook = renderGeneration(params);

    // Generate commits while the saved index is unknown → best-first, nothing saved.
    const r = makeResult(4);
    await seedManualResult(hook, r);
    expect(lastBridgedCandidate()).toBe(r.bestCandidate);
    expect(hook.result.current.selectedIndex).toBe(0);
    expect(patch).not.toHaveBeenCalled();

    // The project arrives with saved index 1 → client-side switch, no optimize POST.
    const fetches = fetchMock.mock.calls.length;
    const loaded = { ...params, project: makeProject(), persistedCandidateIndex: 1 };
    act(() => { hook.rerender(loaded); });
    expect(hook.result.current.selectedIndex).toBe(1);
    expect(lastBridgedCandidate()).toBe(r.candidates[1]);
    expect(fetchMock.mock.calls.length).toBe(fetches);
    expect(patch).toHaveBeenLastCalledWith(expect.objectContaining({ selectedCandidateIndex: 1 }));

    // The late restore consumed the one-shot → the next Generate is best-first (C5).
    const r2 = makeResult(4);
    await seedManualResult(hook, r2);
    expect(lastBridgedCandidate()).toBe(r2.bestCandidate);
    expect(hook.result.current.selectedIndex).toBe(0);
    expect(patch).toHaveBeenLastCalledWith(expect.objectContaining({ selectedCandidateIndex: 0 }));
  });

  it("C10: an auto commit disarms the late restore; the one-shot survives for the next Generate", async () => {
    const params = makeParams({ project: null, persistedCandidateIndex: undefined, autoUpdate: true });
    const hook = renderGeneration(params);
    await seedManualResult(hook, makeResult(4)); // pre-load manual commit → armed

    // An auto run commits over it → disarmed.
    const changedForm = { ...INITIAL_FORM, batteryCount: "9" };
    hook.rerender({ ...params, form: changedForm });
    await advance(AUTO_UPDATE_DEBOUNCE_MS);
    await resolvePending(pending.length - 1, makeResult(4));
    expect(hook.result.current.selectedIndex).toBe(0);

    // The project arrives: the auto result is not switched, and nothing is fetched.
    const fetches = fetchMock.mock.calls.length;
    const loaded = { ...params, form: changedForm, project: makeProject(), persistedCandidateIndex: 2 };
    hook.rerender(loaded);
    await advance(0);
    expect(hook.result.current.selectedIndex).toBe(0);
    expect(fetchMock.mock.calls.length).toBe(fetches);

    // The next manual Generate still restores the saved index.
    const next = makeResult(4);
    await seedManualResult(hook, next);
    expect(lastBridgedCandidate()).toBe(next.candidates[2]);
    expect(hook.result.current.selectedIndex).toBe(2);
  });

  it("C11: a card switch before the project loads disarms the late restore (the user's pick wins)", async () => {
    const params = makeParams({ project: null, persistedCandidateIndex: undefined });
    const hook = renderGeneration(params);
    const r = makeResult(4);
    await seedManualResult(hook, r);

    act(() => { hook.result.current.handleCandidateSwitch(3); });
    act(() => { hook.rerender({ ...params, project: makeProject(), persistedCandidateIndex: 1 }); });
    expect(hook.result.current.selectedIndex).toBe(3);
    expect(lastBridgedCandidate()).toBe(r.candidates[3]);

    // The one-shot is unconsumed (EBATT-296) → the next Generate restores 1.
    const next = makeResult(4);
    await seedManualResult(hook, next);
    expect(lastBridgedCandidate()).toBe(next.candidates[1]);
    expect(hook.result.current.selectedIndex).toBe(1);
  });
});
