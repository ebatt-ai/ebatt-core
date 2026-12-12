// @vitest-environment jsdom
/**
 * EBATT-BUGFIX-953 — the chart-capture timer in useIEEE485CalculatorState must
 * be owned: cleared before rescheduling, cleared on unmount, and unable to
 * setState after unmount.
 *
 * Background (ebatt-ai/ebatt#953): calculateCapacity scheduled a bare, unowned
 * `setTimeout(async () => { ... }, 500)`. Nothing stored the id and nothing
 * cleared it, so when vitest tore down jsdom inside that 500 ms window the
 * callback ran against a dead global and `new Image()` threw
 * `ReferenceError: Image is not defined`. Vitest reported `Errors 1` and exited
 * non-zero on a suite with zero failing tests. The same timer is
 * fire-and-forget in the browser, where it resolves after unmount and calls
 * setChartDataUrl on an unmounted component.
 *
 * Two distinct leak windows, and both must be closed:
 *   Window 1 — timer pending, not yet fired. Closed by clearTimeout in the
 *              unmount cleanup. Covered by Tests A and B.
 *   Window 2 — timer already fired, async body suspended on the await. A
 *              clearTimeout cannot help; closed by the isMountedRef guard
 *              placed AFTER the await. Verified by review, not by a test here
 *              (see the note at the foot of this file).
 *
 * This file is deliberately separate from
 * src/__tests__/hooks/useIEEE485CalculatorState.test.tsx: these cases need
 * vi.useFakeTimers() and a stubbed global Image, and introducing either into
 * that 1086-line suite would perturb ~40 unrelated renderHook cases that run on
 * real timers.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, cleanup, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// ---- Module mocks -----------------------------------------------------------

vi.mock("next/navigation", () => ({
  useSearchParams: () => ({ get: (_key: string): string | null => null }),
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("@/lib/api/calculate-client", () => ({
  calculateIEEE485: vi.fn(),
}));

vi.mock("@/lib/calc-gate", () => ({
  shouldGateCalculation: vi.fn(() => false),
}));

// ---- Import hook after mocks ------------------------------------------------

import { useIEEE485CalculatorState } from "@/hooks/useIEEE485CalculatorState";
import { calculateIEEE485 } from "@/lib/api/calculate-client";
import { shouldGateCalculation } from "@/lib/calc-gate";
import type { IEEE485Result } from "@/lib/calculations/shared/types";

// ---- Fixtures ---------------------------------------------------------------

/**
 * Minimal shape consumed by calculateCapacity's success path — mirrors
 * useIEEE485CalculatorState.test.tsx:309-320. The gate must be open and the API
 * must resolve 200, or execution never reaches the chart-capture timer.
 */
const FAKE_RESULT = {
  requiredCellCapacity: 123.4,
  warnings: [],
  temperatureFactor: 1.0,
  totalDurationHours: 8,
  avgCurrent: 10,
  peakCurrent: 20,
  peakToAverageRatio: 2,
  agingFactor: 1.25,
  effectiveEfficiency: 0.95,
  designMargin: 1.15,
} as unknown as IEEE485Result;

/** The delay calculateCapacity schedules the chart capture at. */
const CHART_CAPTURE_DELAY_MS = 500;

describe("EBATT-BUGFIX-953 — chart-capture timer ownership", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(shouldGateCalculation).mockReturnValue(false);
    vi.mocked(calculateIEEE485).mockResolvedValue({
      result: FAKE_RESULT,
      error: null,
      status: 200,
    });
  });

  afterEach(() => {
    cleanup();
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("A. clears the pending chart-capture timer on unmount (leak window 1)", async () => {
    const { result, unmount } = renderHook(() => useIEEE485CalculatorState());

    // Baseline taken AFTER render so React's own mount-time timers, if any, are
    // already counted and are not attributed to the chart capture.
    const baseline = vi.getTimerCount();

    await act(async () => {
      await result.current.calculateCapacity();
    });

    const afterCalculation = vi.getTimerCount();
    expect(afterCalculation).toBe(baseline + 1);

    unmount();

    // Pre-fix this stays at baseline + 1: nothing ever clears the timer, so it
    // survives teardown and fires against a dead environment.
    expect(vi.getTimerCount()).toBe(baseline);
  });

  it("B. never runs the capture callback after unmount — no `new Image()` (leak window 1)", async () => {
    // Test-local stub, NOT a global Image polyfill. The spec forbids adding an
    // Image polyfill to the vitest SETUP to suppress the symptom suite-wide;
    // vitest.setup.ts is untouched. This spy exists solely to observe whether
    // the timer callback body executed, and is removed by vi.unstubAllGlobals()
    // in afterEach. It reproduces the exact frame from the issue's stack trace:
    // `new Image()` reached from `Timeout._onTimeout`.
    const ImageSpy = vi.fn();
    vi.stubGlobal("Image", ImageSpy);

    const { result, unmount } = renderHook(() => useIEEE485CalculatorState());

    await act(async () => {
      await result.current.calculateCapacity();
    });

    expect(ImageSpy).not.toHaveBeenCalled(); // not yet — still inside the 500 ms window

    unmount();

    await act(async () => {
      vi.advanceTimersByTime(CHART_CAPTURE_DELAY_MS + 100);
    });

    // Pre-fix the orphaned timer fires here, getChartDataURL runs, and the
    // constructor is invoked — which is the ReferenceError in CI once jsdom is
    // gone. Post-fix the timer was cleared, so the body never runs.
    expect(ImageSpy).not.toHaveBeenCalled();
  });

  it("C. does not stack timers when calculations repeat", async () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    const baseline = vi.getTimerCount();

    await act(async () => {
      await result.current.calculateCapacity();
    });
    expect(vi.getTimerCount()).toBe(baseline + 1);

    await act(async () => {
      await result.current.calculateCapacity();
    });

    // Pre-fix this is baseline + 2: the second calculation schedules a fresh
    // timer without clearing the first. Post-fix the in-flight timer is cleared
    // before rescheduling, so only one capture is ever pending.
    expect(vi.getTimerCount()).toBe(baseline + 1);
  });
});

/**
 * Leak window 2 (the timer has already fired and the async body is suspended on
 * `await getChartDataURL()` when unmount happens) is NOT asserted here. It is
 * closed in the hook by `if (!isMountedRef.current) return;` placed after the
 * await, and is verified by code review.
 *
 * Why no test: under jsdom the image never actually loads, so `img.onload` does
 * not fire and the promise returned by getChartDataURL cannot be resolved
 * on demand without stubbing getChartDataURL itself. After unmount()
 * `result.current` is frozen at the last render, so "chartDataUrl stayed null"
 * is not a signal that can fail. React 18 removed the setState-on-unmounted
 * warning, so a console.error spy would pass whether or not the guard exists —
 * a test that cannot fail is worse than an honest gap.
 */
