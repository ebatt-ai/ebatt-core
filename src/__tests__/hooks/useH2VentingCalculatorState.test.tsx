// @vitest-environment jsdom
/**
 * Tests for EBATT-COSMIC-008A-2 Sprint 1 — useH2VentingCalculatorState.
 *
 * Coverage:
 *  1. Initial state shape — all expected keys present with correct defaults.
 *  2. A form setter updates its field.
 *  3. withInteraction wraps a setter and flips hasUserInteracted.
 *  4. The debounced calc effect calls the API and populates apiResult; the
 *     `results` derivation reflects the mocked result (compliance, aperture,
 *     diameter, hydrogen production, safety status).
 *  5. Switching to Hybrid auto-fills fanFlowRate from the result.
 *  6. resetCalculator restores the calc/form defaults.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, cleanup, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// ---- Module mocks -----------------------------------------------------------

const mockResult = {
  hydrogenProduction: 0.123456,
  ventilationFlow: 10,
  apertureAreaStandard: 150,
  apertureAreaEnhanced: 200,
  gasEvolutionCurrent: 5,
  recommendations: ["Maintain unobstructed vent apertures"],
};

// EBATT-478 Sprint 2: widened from the inferred `{result, error: null}` so the
// 429/400 cases below can resolve a null result, a message and a status.
type H2CalcResponse = {
  // EBATT-822 Sprint 2: the result may carry the cl. 8.7 safety distance.
  result: (typeof mockResult & { safetyDistanceMm?: number }) | null;
  error: string | null;
  status?: number;
};

const DEFAULT_H2_RESPONSE = async (): Promise<H2CalcResponse> => ({
  result: mockResult,
  error: null,
});

const calculateH2VentingMock = vi.fn(
  async (..._args: unknown[]): Promise<H2CalcResponse> => DEFAULT_H2_RESPONSE(),
);

vi.mock("@/lib/api/calculate-client", () => ({
  calculateH2Venting: (...args: unknown[]) => calculateH2VentingMock(...args),
}));

vi.mock("@/lib/calc-gate", () => ({
  shouldGateCalculation: vi.fn(() => false),
}));

// ---- Import hook after mocks ------------------------------------------------

import { useH2VentingCalculatorState } from "@/hooks/useH2VentingCalculatorState";

// ---- Helpers ----------------------------------------------------------------

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// ---- Tests ------------------------------------------------------------------

describe("useH2VentingCalculatorState", () => {
  it("1. initial state shape — all expected keys present with correct defaults", () => {
    const { result } = renderHook(() => useH2VentingCalculatorState());
    const s = result.current;

    // Battery inputs
    expect(s.batteryType).toBe("VRLA");
    expect(s.chargingMethod).toBe("Float");
    expect(s.numCells).toBe("24");
    expect(s.batteryCapacity).toBe("100");
    expect(s.dilutionFactor).toBe("2");
    // Room dimensions
    expect(s.length).toBe("5");
    expect(s.width).toBe("4");
    expect(s.height).toBe("3");
    expect(s.batteryVolume).toBe("0.2");
    // Ventilation inputs
    expect(s.ventilationType).toBe("Natural");
    expect(s.fanFlowRate).toBe("0");
    expect(s.fanFlowMargin).toBe("20");
    expect(s.fansInParallel).toBe("1");
    expect(s.fanRedundancy).toBe("1");
    expect(s.heightDifference).toBe("1.5");
    expect(s.useStackEffect).toBe(false);
    expect(s.deltaT).toBe("5");
    // Advanced inputs
    expect(s.ambientTemp).toBe("25");
    expect(s.altitude).toBe("0");
    // Calc result/status
    expect(s.apiResult).toBeNull();
    expect(s.isCalculating).toBe(false);
    expect(s.apiError).toBeNull();
    expect(s.hasUserInteracted).toBe(false);

    // Setters present
    expect(typeof s.setBatteryType).toBe("function");
    expect(typeof s.setVentilationType).toBe("function");
    expect(typeof s.setUseStackEffect).toBe("function");
    expect(typeof s.setHasUserInteracted).toBe("function");

    // Ref
    expect(s.isAuthenticatedRef).toBeDefined();
    expect(s.isAuthenticatedRef.current).toBe(false);

    // Derived results — empty-state defaults
    expect(s.results.roomVolume).toBe("0.0");
    expect(s.results.apertureArea).toBe("100.0");
    expect(s.results.requiredDiameter).toBe("11.3");
    expect(s.results.isCompliant).toBe(false);
    expect(s.results.safetyStatus).toBe("safe");
    expect(s.results.recommendations).toEqual([]);

    // Handlers
    expect(typeof s.withInteraction).toBe("function");
    expect(typeof s.resetCalculator).toBe("function");
  });

  it("2. a form setter updates its field", () => {
    const { result } = renderHook(() => useH2VentingCalculatorState());

    act(() => {
      result.current.setNumCells("48");
    });

    expect(result.current.numCells).toBe("48");
  });

  it("3. withInteraction wraps a setter and flips hasUserInteracted", () => {
    const { result } = renderHook(() => useH2VentingCalculatorState());

    expect(result.current.hasUserInteracted).toBe(false);

    act(() => {
      result.current.withInteraction(result.current.setBatteryType)("VLA");
    });

    expect(result.current.batteryType).toBe("VLA");
    expect(result.current.hasUserInteracted).toBe(true);
  });

  it("4. debounced calc populates apiResult and results reflect the mocked result", async () => {
    const { result } = renderHook(() => useH2VentingCalculatorState());

    // Defaults (24 cells, 100 Ah) are valid; flipping interaction triggers calc.
    act(() => {
      result.current.setHasUserInteracted(true);
    });

    await waitFor(
      () => {
        expect(result.current.apiResult).not.toBeNull();
      },
      { timeout: 3000 },
    );

    expect(calculateH2VentingMock).toHaveBeenCalled();

    const r = result.current.results;
    // hydrogenProduction → toFixed(6)
    expect(r.hydrogenProduction).toBe("0.123456");
    // aperture uses enhanced (200) → toFixed(1)
    expect(r.apertureArea).toBe("200.0");
    expect(r.standardApertureArea).toBe("150.0");
    // diameter = 2 * sqrt(200 / PI) → ~15.96
    expect(r.requiredDiameter).toBe((2 * Math.sqrt(200 / Math.PI)).toFixed(1));
    // aperture 200 >= 100 and natural ACH > 0 → compliant
    expect(r.isCompliant).toBe(true);
    // safetyMargin = (200/100 - 1) * 100 = 100.0
    expect(r.safetyMargin).toBe("100.0");
    // Natural mode: forced flow stays 0
    expect(r.forcedVentFlow).toBe("0.000");
    expect(r.naturalVentFlow).toBe("10.000");
    expect(r.recommendations).toEqual(["Maintain unobstructed vent apertures"]);
  });

  it("5. switching to Hybrid auto-fills fanFlowRate from the result", async () => {
    const { result } = renderHook(() => useH2VentingCalculatorState());

    act(() => {
      result.current.setHasUserInteracted(true);
    });
    await waitFor(
      () => {
        expect(result.current.apiResult).not.toBeNull();
      },
      { timeout: 3000 },
    );

    act(() => {
      result.current.setVentilationType("Hybrid");
    });

    await waitFor(() => {
      expect(result.current.fanFlowRate).toBe("10.000");
    });
  });

  it("6. resetCalculator restores calc/form defaults", () => {
    const { result } = renderHook(() => useH2VentingCalculatorState());

    act(() => {
      result.current.setBatteryType("NiCd");
      result.current.setNumCells("96");
      result.current.setLength("12");
      result.current.setUseStackEffect(true);
      result.current.setAmbientTemp("40");
    });

    expect(result.current.numCells).toBe("96");

    act(() => {
      result.current.resetCalculator();
    });

    expect(result.current.batteryType).toBe("VRLA");
    expect(result.current.numCells).toBe("24");
    expect(result.current.length).toBe("5");
    expect(result.current.useStackEffect).toBe(false);
    expect(result.current.ambientTemp).toBe("25");
  });
});

// ---- EBATT-478 Sprint 2: HTTP status handling in the debounced calc ----------

/**
 * The client-side calc-gate is UX only. The server-side quota (a 429 from
 * POST /api/v1/calculate/h2-venting, opened to anonymous callers by Sprint 1)
 * is the enforcement point, so a visitor who clears localStorage bypasses the
 * gate and must still be redirected.
 *
 * jsdom throws "Not implemented: navigation" on a bare `location.href`
 * assignment, so window.location is replaced with a plain object — the same
 * in-repo idiom used by
 * src/__tests__/hooks/useIEEE485CalculatorState.test.tsx:322-328.
 */
describe("useH2VentingCalculatorState — HTTP status handling (EBATT-478)", () => {
  const SIGNUP_HREF =
    "/auth/signup?returnTo=" + encodeURIComponent("/tools/hydrogen-venting-calculator");
  const INITIAL_HREF = "http://localhost/";
  const QUOTA_MESSAGE =
    "Free calculator limit reached (3 calculations). Sign up to continue.";

  const originalLocation = window.location;

  beforeEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, href: INITIAL_HREF },
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
    // The file-level afterEach clears call history but not implementations, so
    // restore the success default for any later suite.
    calculateH2VentingMock.mockImplementation(DEFAULT_H2_RESPONSE);
  });

  it("7. a 429 redirects to /auth/signup with the hydrogen-venting returnTo", async () => {
    calculateH2VentingMock.mockResolvedValue({
      result: null,
      error: QUOTA_MESSAGE,
      status: 429,
    });

    const { result } = renderHook(() => useH2VentingCalculatorState());
    act(() => {
      result.current.setHasUserInteracted(true);
    });

    await waitFor(
      () => {
        expect(window.location.href).toBe(SIGNUP_HREF);
      },
      { timeout: 3000 },
    );
  });

  /**
   * R1, the highest-value assertion in this sprint. A 429 body is
   * `success: false`, so `error` is non-null. If the status branch were placed
   * BELOW the generic `if (error)` handler it would be dead code and the
   * generic branch would swallow the 429 — a test that only asserted "an error
   * was set" would still pass. This one goes red in that case.
   */
  it("8. a 429 does NOT set apiError — the status branch returns first", async () => {
    calculateH2VentingMock.mockResolvedValue({
      result: null,
      error: QUOTA_MESSAGE,
      status: 429,
    });

    const { result } = renderHook(() => useH2VentingCalculatorState());
    act(() => {
      result.current.setHasUserInteracted(true);
    });

    await waitFor(
      () => {
        expect(window.location.href).toBe(SIGNUP_HREF);
      },
      { timeout: 3000 },
    );

    expect(result.current.apiError).toBeNull();
    expect(result.current.apiResult).toBeNull();
  });

  it("9. a non-429 error still sets apiError and does not redirect", async () => {
    calculateH2VentingMock.mockResolvedValue({
      result: null,
      error: "Input validation failed",
      status: 400,
    });

    const { result } = renderHook(() => useH2VentingCalculatorState());
    act(() => {
      result.current.setHasUserInteracted(true);
    });

    await waitFor(
      () => {
        expect(result.current.apiError).toBe("Input validation failed");
      },
      { timeout: 3000 },
    );

    expect(window.location.href).toBe(INITIAL_HREF);
    expect(result.current.apiResult).toBeNull();
  });

  it("10. a 200 is unaffected — apiResult populates and there is no redirect", async () => {
    calculateH2VentingMock.mockResolvedValue({
      result: mockResult,
      error: null,
      status: 200,
    });

    const { result } = renderHook(() => useH2VentingCalculatorState());
    act(() => {
      result.current.setHasUserInteracted(true);
    });

    await waitFor(
      () => {
        expect(result.current.apiResult).not.toBeNull();
      },
      { timeout: 3000 },
    );

    expect(window.location.href).toBe(INITIAL_HREF);
    expect(result.current.apiError).toBeNull();
  });
});

// ---- EBATT-822 Sprint 2: the safety distance display field -------------------

describe("useH2VentingCalculatorState — safety distance d (EBATT-822 Sprint 2)", () => {
  it("11. maps an integer safetyDistanceMm to the display string", async () => {
    calculateH2VentingMock.mockResolvedValueOnce({
      result: { ...mockResult, safetyDistanceMm: 288 },
      error: null,
      status: 200,
    });

    const { result } = renderHook(() => useH2VentingCalculatorState());
    act(() => {
      result.current.setHasUserInteracted(true);
    });

    await waitFor(
      () => {
        expect(result.current.apiResult).not.toBeNull();
      },
      { timeout: 3000 },
    );

    expect(result.current.results.safetyDistanceMm).toBe("288");
  });

  it("12. yields undefined, without throwing, when the result predates the field", async () => {
    const { result } = renderHook(() => useH2VentingCalculatorState());
    act(() => {
      result.current.setHasUserInteracted(true);
    });

    await waitFor(
      () => {
        expect(result.current.apiResult).not.toBeNull();
      },
      { timeout: 3000 },
    );

    expect(result.current.results.safetyDistanceMm).toBeUndefined();
  });
});
