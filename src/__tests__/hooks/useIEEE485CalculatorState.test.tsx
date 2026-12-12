// @vitest-environment jsdom
/**
 * Tests for EBATT-COSMIC-006 Sprint 0.5 — useIEEE485CalculatorState.
 *
 * Coverage:
 *  1. Initial state shape — all expected keys present with correct defaults.
 *  2. handleVoltageChange updates systemVoltage.
 *  3. addLoad increases loads.length by 1.
 *  4. removeLoad removes the correct load by id.
 *  5. toggleSection adds section to expandedSections; second call removes it.
 *  6. handleClearBattery clears selectedBattery, selectedBatteryDischargeRates,
 *     and sets showDischargeRates to false.
 *  7. designMarginError is null for a valid margin; non-null for out-of-range.
 *  8. isClient becomes true after mount (via useEffect).
 *  9. StrictMode double-mount safety — isClient is true (not thrown by double-effect).
 *
 * EBATT-363 Sprint 3 — calculateCapacity gate/quota behaviour (cases 10-14):
 * the client calc-gate is UX only; the server 429 is the enforcement point.
 *
 * EBATT-371 — the load pre-flight gate (T1-T7).
 * EBATT-413 Sprint 2 — agingFactor on the wire (A2-A8); the initial-shape
 * assertions for it live in case 1, this file's declared home for them.
 * EBATT-540 Sprint 2 — restoreResult shows a saved result without the API (R1),
 * applied after the caller's same-batch setters commit (R2, D-5).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, cleanup, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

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
  calculateIEEE485: vi.fn(async () => ({
    result: null,
    error: "mock — not testing calculateCapacity here",
  })),
}));

vi.mock("@/lib/calc-gate", () => ({
  shouldGateCalculation: vi.fn(() => false),
}));

// ---- Import hook after mocks ------------------------------------------------

import { useIEEE485CalculatorState } from "@/hooks/useIEEE485CalculatorState";
import { calculateIEEE485 } from "@/lib/api/calculate-client";
import { shouldGateCalculation } from "@/lib/calc-gate";
import type { IEEE485Result, LoadStep } from "@/lib/calculations/shared/types";
// EBATT-371 T7: the REAL server contract, deliberately NOT mocked. schemas.ts
// imports only `zod` (no `server-only`), so it executes as-is under vitest.
import { ieee485InputSchema } from "@/lib/calculations/shared/schemas";
import {
  LITHIUM_CATALOGUE_FIELD_ORDER,
  catalogueLithiumFill,
} from "@/lib/batteries/lithium-catalogue-fill";
import type { PickerBattery } from "@/lib/batteries/schemas";
import type { LithiumModuleFill } from "@/lib/batteries/lithium-module-schemas";
import {
  EMPTY_LITHIUM_FIELDS,
  buildLithiumQuery,
} from "@/hooks/useLithiumSizingInputs";

// ---- Helpers ----------------------------------------------------------------

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// ---- Tests ------------------------------------------------------------------

describe("useIEEE485CalculatorState", () => {
  it("1. initial state shape — all expected keys present with correct defaults", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());
    const s = result.current;

    // State values
    expect(s.batteryType).toBe("vrla");
    expect(s.industry).toBe("dataCenter");
    expect(typeof s.systemVoltage).toBe("string");
    expect(typeof s.temperature).toBe("string");
    expect(s.designMargin).toBe("1.15");
    expect(s.agingFactor).toBe(""); // EBATT-413: "" = omitted, chemistry default
    expect(s.selectedBattery).toBeNull();
    expect(s.selectedBatteryDischargeRates).toBeNull();
    expect(s.showBatteryPicker).toBe(false);
    expect(s.showDischargeRates).toBe(false);
    expect(s.selectionResult).toBeNull();
    expect(s.selectionLoading).toBe(false);
    expect(s.selectionError).toBeNull();
    expect(Array.isArray(s.loads)).toBe(true);
    expect(s.loads.length).toBe(1);
    expect(s.calculatedCapacity).toBeNull();
    expect(s.calculationDetails).toBeNull();
    expect(Array.isArray(s.warnings)).toBe(true);
    expect(s.warnings.length).toBe(0);
    expect(s.ieee485Result).toBeNull();
    expect(s.isCalculating).toBe(false);
    expect(s.expandedSections instanceof Set).toBe(true);
    expect(s.expandedSections.has("config")).toBe(true);
    expect(s.expandedSections.has("loads")).toBe(true);
    expect(s.chartDataUrl).toBeNull();

    // Setters present
    expect(typeof s.setBatteryType).toBe("function");
    expect(typeof s.setIndustry).toBe("function");
    expect(typeof s.setSystemVoltage).toBe("function");
    expect(typeof s.setTemperature).toBe("function");
    expect(typeof s.setDesignMargin).toBe("function");
    expect(typeof s.setAgingFactor).toBe("function"); // EBATT-413
    expect(typeof s.setLoads).toBe("function");
    expect(typeof s.setShowBatteryPicker).toBe("function");

    // Ref
    expect(s.isAuthenticatedRef).toBeDefined();
    expect(s.isAuthenticatedRef.current).toBe(false);

    // Derived
    expect(s.designMarginError).toBeNull(); // 1.15 → 15% is valid
    expect(s.agingFactorError).toBeNull(); // EBATT-413: blank is valid
    expect(Array.isArray(s.availableVoltages)).toBe(true);
    expect(Array.isArray(s.chartData)).toBe(true);

    // Handlers
    expect(typeof s.toggleSection).toBe("function");
    expect(typeof s.handleBatterySelected).toBe("function");
    expect(typeof s.handleCatalogBatterySelected).toBe("function");
    expect(typeof s.handleClearBattery).toBe("function");
    expect(typeof s.handleFindBestBattery).toBe("function");
    expect(typeof s.addLoad).toBe("function");
    expect(typeof s.removeLoad).toBe("function");
    expect(typeof s.updateLoad).toBe("function");
    expect(typeof s.handleVoltageChange).toBe("function");
    expect(typeof s.calculateCapacity).toBe("function");
    expect(typeof s.getChartDataURL).toBe("function");
    expect(typeof s.generateLoadProfileData).toBe("function");
    expect(typeof s.calculateCurrent).toBe("function");
  });

  it("2. handleVoltageChange updates systemVoltage", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.handleVoltageChange("24");
    });

    expect(result.current.systemVoltage).toBe("24");
  });

  it("3. addLoad increases loads.length by 1", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());
    const initialLength = result.current.loads.length;

    act(() => {
      result.current.addLoad();
    });

    expect(result.current.loads.length).toBe(initialLength + 1);
  });

  it("4. removeLoad removes the correct load by id", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    // Add a second load so we have two
    act(() => {
      result.current.addLoad();
    });

    expect(result.current.loads.length).toBe(2);
    const firstLoadId = result.current.loads[0].id;

    act(() => {
      result.current.removeLoad(firstLoadId);
    });

    expect(result.current.loads.length).toBe(1);
    expect(result.current.loads.find((l) => l.id === firstLoadId)).toBeUndefined();
  });

  it("5. toggleSection adds section to expandedSections; second call removes it", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    // "methodology" is not open by default
    expect(result.current.expandedSections.has("methodology")).toBe(false);

    act(() => {
      result.current.toggleSection("methodology");
    });

    expect(result.current.expandedSections.has("methodology")).toBe(true);

    act(() => {
      result.current.toggleSection("methodology");
    });

    expect(result.current.expandedSections.has("methodology")).toBe(false);
  });

  it("6. handleClearBattery clears battery state", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    // Simulate a selected battery by calling handleBatterySelected
    act(() => {
      result.current.handleBatterySelected(
        {
          id: 1,
          model_name: "TestBat",
          chemistry: "VRLA-AGM",
          nominal_voltage: 12,
          nominal_capacity_ah: 100,
          manufacturer: "TestMfr",
          weight_kg: 30,
          design_life_years: 10,
          dimensions: { length_mm: 300, width_mm: 200, height_mm: 200 },
          source: "catalog",
        } as any,
        { "1h": { "100": 100 }, "8h": { "100": 80 } },
      );
    });

    expect(result.current.selectedBattery).not.toBeNull();
    expect(result.current.showBatteryPicker).toBe(false);

    act(() => {
      result.current.handleClearBattery();
    });

    expect(result.current.selectedBattery).toBeNull();
    expect(result.current.selectedBatteryDischargeRates).toBeNull();
    expect(result.current.showDischargeRates).toBe(false);
  });

  it("7. designMarginError is null for valid margin; non-null for out-of-range", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    // Default 1.15 → 15% is valid (10–50% range)
    expect(result.current.designMarginError).toBeNull();

    // 1.05 → 5% — below the 10% minimum
    act(() => {
      result.current.setDesignMargin("1.05");
    });

    expect(result.current.designMarginError).not.toBeNull();
    expect(typeof result.current.designMarginError).toBe("string");

    // 1.60 → 60% — above the 50% maximum
    act(() => {
      result.current.setDesignMargin("1.60");
    });

    expect(result.current.designMarginError).not.toBeNull();

    // 1.25 → 25% — valid (boundary)
    act(() => {
      result.current.setDesignMargin("1.25");
    });

    expect(result.current.designMarginError).toBeNull();
  });

  it("8. isClient becomes true after mount", async () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    // isClient starts as false
    // After effects run it should be true
    await waitFor(() => {
      expect(result.current.isClient).toBe(true);
    });
  });

  it("9. StrictMode double-mount safety — isClient is true without errors", async () => {
    const { result } = renderHook(() => useIEEE485CalculatorState(), {
      wrapper: ({ children }) =>
        React.createElement(React.StrictMode, null, children),
    });

    await waitFor(() => {
      expect(result.current.isClient).toBe(true);
    });

    // Core state should still be intact after double-mount
    expect(result.current.batteryType).toBe("vrla");
    expect(result.current.loads.length).toBeGreaterThanOrEqual(1);
    expect(result.current.expandedSections.has("config")).toBe(true);
  });
});

// ---- EBATT-363 Sprint 3: calculateCapacity gate + server quota --------------

/**
 * The client-side calc-gate is UX only. The server-side quota (a 429 from
 * POST /api/v1/calculate/ieee485) is the enforcement point, so a visitor who
 * clears localStorage bypasses the gate and must still be redirected.
 *
 * jsdom throws "Not implemented: navigation" on a bare `location.href`
 * assignment, so window.location is replaced with a plain object — the proven
 * in-repo idiom from src/__tests__/credits/credits-return-to.test.tsx:37-48 and
 * src/__tests__/components/header-auth-cta-and-menu.test.tsx:135-138.
 */
describe("useIEEE485CalculatorState — calculateCapacity (EBATT-363)", () => {
  const SIGNUP_HREF =
    "/auth/signup?returnTo=" + encodeURIComponent("/tools/ieee-485-battery-sizing");
  const INITIAL_HREF = "http://localhost/";

  // Minimal shape consumed by the hook's success path (requiredCellCapacity,
  // warnings, and the CalculationDetails mapping fields).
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

  const originalLocation = window.location;

  beforeEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, href: INITIAL_HREF },
    });
    // Explicit per-test defaults: vi.clearAllMocks() clears call history but
    // keeps implementations, so each case must state what it needs.
    vi.mocked(shouldGateCalculation).mockReturnValue(false);
    vi.mocked(calculateIEEE485).mockResolvedValue({
      result: FAKE_RESULT,
      error: null,
      status: 200,
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  it("10. anonymous + gate open + 200 → calls the API once and does not redirect", async () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    await act(async () => {
      await result.current.calculateCapacity();
    });

    expect(calculateIEEE485).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe(INITIAL_HREF);
    expect(result.current.ieee485Result).not.toBeNull();
    expect(result.current.calculatedCapacity).toBe(123.4);
  });

  it("11. anonymous + client gate closed → redirects to signup without hitting the API", async () => {
    vi.mocked(shouldGateCalculation).mockReturnValue(true);
    const { result } = renderHook(() => useIEEE485CalculatorState());

    await act(async () => {
      await result.current.calculateCapacity();
    });

    expect(window.location.href).toBe(SIGNUP_HREF);
    expect(calculateIEEE485).not.toHaveBeenCalled();
  });

  it("12. anonymous + gate open but server returns 429 → redirects to signup", async () => {
    vi.mocked(calculateIEEE485).mockResolvedValue({
      result: null,
      error: "Free calculation limit reached. Sign up to continue.",
      status: 429,
    });
    const { result } = renderHook(() => useIEEE485CalculatorState());

    await act(async () => {
      await result.current.calculateCapacity();
    });

    // The server quota — not the localStorage counter — drove this redirect.
    expect(calculateIEEE485).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe(SIGNUP_HREF);
    expect(result.current.isCalculating).toBe(false);
  });

  it("13. authenticated → client gate is never consulted and no redirect happens", async () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());
    result.current.isAuthenticatedRef.current = true;

    await act(async () => {
      await result.current.calculateCapacity();
    });

    expect(shouldGateCalculation).not.toHaveBeenCalled();
    expect(calculateIEEE485).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe(INITIAL_HREF);
  });

  it("14. non-429 error → warning is surfaced and no redirect happens", async () => {
    vi.mocked(calculateIEEE485).mockResolvedValue({
      result: null,
      error: "Input validation failed",
      status: 400,
    });
    const { result } = renderHook(() => useIEEE485CalculatorState());

    await act(async () => {
      await result.current.calculateCapacity();
    });

    expect(window.location.href).toBe(INITIAL_HREF);
    expect(result.current.warnings).toContain("Input validation failed");
    expect(result.current.isCalculating).toBe(false);
  });
});

// ---- EBATT-371 — the load pre-flight gate -----------------------------------
//
// The load table is pre-seeded with one VALID row, so `addLoad` appends a
// SECOND row whose power is 0 — a state the UI can reach but the server
// rejects at `loads.N.power`. Before EBATT-371 that produced a generic
// "Input validation failed" 400 banner naming neither row nor field.
//
// NOTE ON IDS: `loadIdCounterRef` is a `useRef(0)` pre-increment, and both the
// state initialiser and `addLoad` bump it, so ids drift under StrictMode
// double-invocation. Every assertion below derives the id from rendered state.
// A literal `2` here would be a latent flake.

describe("useIEEE485CalculatorState — load pre-flight gate (EBATT-371)", () => {
  const SIGNUP_HREF =
    "/auth/signup?returnTo=" + encodeURIComponent("/tools/ieee-485-battery-sizing");
  const INITIAL_HREF = "http://localhost/";
  const POWER_MSG = "power must be greater than 0";

  const originalLocation = window.location;

  beforeEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, href: INITIAL_HREF },
    });
    vi.mocked(shouldGateCalculation).mockReturnValue(false);
    vi.mocked(calculateIEEE485).mockResolvedValue({
      result: null,
      error: "mock — the gate cases assert call/no-call, not the response",
      status: 400,
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  it("T1. a zero-power appended row blocks the request and names the row", async () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.addLoad();
    });

    const appendedId = result.current.loads[1].id;

    await act(async () => {
      await result.current.calculateCapacity();
    });

    expect(calculateIEEE485).not.toHaveBeenCalled();
    expect(result.current.warnings).toContain(`Load ${appendedId}: ${POWER_MSG}`);
    // F-1: setIsCalculating(true) sits BELOW this gate, so the spinner never
    // started and the button cannot stick on "Calculating…".
    expect(result.current.isCalculating).toBe(false);
  });

  it("T2. with both rows' powers > 0 the request is sent and every load power is > 0", async () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.addLoad();
    });

    const appendedId = result.current.loads[1].id;

    act(() => {
      result.current.updateLoad(appendedId, "power", 10);
    });

    await act(async () => {
      await result.current.calculateCapacity();
    });

    expect(calculateIEEE485).toHaveBeenCalledTimes(1);
    const body = vi.mocked(calculateIEEE485).mock.calls[0][0] as { loads: LoadStep[] };
    expect(body.loads).toHaveLength(2);
    for (const load of body.loads) {
      expect(load.power).toBeGreaterThan(0);
    }
  });

  it("T3. loadErrors is empty on first render and non-empty immediately after addLoad", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    // The pre-seeded row is valid (power: 10).
    expect(result.current.loadErrors.size).toBe(0);

    act(() => {
      result.current.addLoad();
    });

    const appendedId = result.current.loads[1].id;
    expect(result.current.loadErrors.size).toBe(1);
    expect(result.current.loadErrors.get(appendedId)).toBe(POWER_MSG);
  });

  it("T4. clearing a power to 0 populates loadErrors for that id only", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.addLoad();
    });

    const seededId = result.current.loads[0].id;
    const appendedId = result.current.loads[1].id;

    // Fill the appended row so the map starts clean, then clear row 1 —
    // the CosmicIEEE485SizingCalculator.tsx:1212 "" → 0 entry path.
    act(() => {
      result.current.updateLoad(appendedId, "power", 10);
    });
    expect(result.current.loadErrors.size).toBe(0);

    act(() => {
      result.current.updateLoad(seededId, "power", 0);
    });

    expect([...result.current.loadErrors.keys()]).toEqual([seededId]);
    expect(result.current.loadErrors.get(appendedId)).toBeUndefined();
  });

  it("T5. the designMargin gate still wins when both conditions hold", async () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.addLoad(); // zero-power row → loadErrors non-empty
      result.current.setDesignMargin("1.05"); // 5% → out of the 10-50% range
    });

    expect(result.current.designMarginError).not.toBeNull();
    expect(result.current.loadErrors.size).toBeGreaterThan(0);

    await act(async () => {
      await result.current.calculateCapacity();
    });

    // BUG-FIX-196's gate sets [] and returns first; the row message never runs.
    expect(result.current.warnings).toEqual([]);
    expect(calculateIEEE485).not.toHaveBeenCalled();
  });

  it("T6. a zero-power row is named rather than triggering the signup redirect (D-11)", async () => {
    vi.mocked(shouldGateCalculation).mockReturnValue(true);
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.addLoad();
    });

    const appendedId = result.current.loads[1].id;

    await act(async () => {
      await result.current.calculateCapacity();
    });

    // Precedence: you cannot ask someone to sign up in order to submit a body
    // the server would reject anyway.
    expect(result.current.warnings).toContain(`Load ${appendedId}: ${POWER_MSG}`);
    expect(window.location.href).toBe(INITIAL_HREF);
    expect(window.location.href).not.toBe(SIGNUP_HREF);
    expect(calculateIEEE485).not.toHaveBeenCalled();
  });

  // ---- T7: schema-parity proof (UNMOCKED server contract) -------------------
  //
  // A Workers preview cannot be stood up in a dispatch (spec §7 — #333,
  // workerd hangs), so this is the in-dispatch runtime substitute: proof that
  // the new CLIENT mirror agrees with the REAL `ieee485InputSchema`, which is
  // exactly what a vitest mock cannot give you.
  //
  // It is NOT a substitute for spec §8.A and must not be reported as one.
  // What it does buy: the day someone edits schemas.ts:14 without editing the
  // memo, this goes red.

  describe("T7. loadErrors agrees with the real ieee485InputSchema", () => {
    function row(over: Partial<LoadStep> & { id: number }): LoadStep {
      return {
        type: "dc",
        power: 10,
        current: 208.33,
        startTime: 0,
        endTime: 60,
        duration: 60,
        powerFactor: 1,
        inverterEfficiency: 0.92,
        description: "",
        ...over,
      } as LoadStep;
    }

    const SEEDED = row({ id: 1, description: "Main DC Load" });
    const ADD_LOAD_DEFAULTS = row({ id: 2, power: 0, current: 0 });

    const FIXTURES: { name: string; loads: LoadStep[] }[] = [
      { name: "the pre-seeded row alone", loads: [SEEDED] },
      {
        name: "pre-seeded row + addLoad defaults (power: 0)",
        loads: [SEEDED, ADD_LOAD_DEFAULTS],
      },
      {
        // §2.3's two-step duty cycle — measured to requiredCellCapacity: 1892.
        name: "both rows filled (the corrected body)",
        loads: [
          row({ id: 1, endTime: 180, duration: 180, description: "Main DC Load" }),
          row({ id: 2, power: 10 }),
        ],
      },
      {
        name: "a negative power",
        loads: [SEEDED, row({ id: 2, power: -5, current: 0 })],
      },
    ];

    /** Indices of loads the REAL schema rejects specifically at `.power`. */
    function schemaPowerFailures(body: unknown): number[] {
      const parsed = ieee485InputSchema.safeParse(body);
      if (parsed.success) return [];
      return parsed.error.issues
        .filter(
          (i) =>
            i.path.length === 3 && i.path[0] === "loads" && i.path[2] === "power",
        )
        .map((i) => Number(i.path[1]));
    }

    for (const fixture of FIXTURES) {
      it(`${fixture.name} — client mirror and server schema agree`, () => {
        const { result } = renderHook(() => useIEEE485CalculatorState());

        act(() => {
          result.current.setLoads(fixture.loads);
        });

        // Build the body exactly as calculateCapacity does.
        //
        // EBATT-413: the sixth key is computed the same way the hook computes
        // it. With the default state ("") it is `undefined`, which the real
        // schema accepts because `agingFactor` is `.optional()` (schemas.ts:36).
        // It is mirrored here so the sentence above stays true.
        const parsedAging =
          result.current.agingFactor.trim() === ""
            ? undefined
            : parseFloat(result.current.agingFactor);
        const body = {
          loads: result.current.loads,
          batteryType: result.current.batteryType,
          temperature: parseFloat(result.current.temperature) || 25,
          designMargin: parseFloat(result.current.designMargin) || 1.15,
          systemVoltage: parseFloat(result.current.systemVoltage) || 48,
          agingFactor: Number.isFinite(parsedAging as number)
            ? parsedAging
            : undefined,
        };

        const failingIdx = schemaPowerFailures(body);
        const loadErrors = result.current.loadErrors;

        // The biconditional.
        expect(loadErrors.size > 0).toBe(failingIdx.length > 0);

        // …and, when non-empty, the client names EXACTLY the rows the server
        // rejects — same rows, no more, no fewer.
        const expectedIds = failingIdx
          .map((i) => fixture.loads[i].id)
          .sort((a, b) => a - b);
        expect([...loadErrors.keys()].sort((a, b) => a - b)).toEqual(expectedIds);
      });
    }
  });
});

// ---- EBATT-413 Sprint 2 — agingFactor reaches the wire ----------------------
//
// Sprint 2 threads `agingFactor` from the hook to `calculateIEEE485`. It adds NO
// UI (that is Sprint 3), so the only observable surface is the request body.
//
// The load-bearing case is A5: a user who never touches the field must send the
// byte-identical body they sent before this sprint. `Object.keys` is asserted on
// the JSON round-trip, not on the raw mock argument — the raw object literal
// carries an own `agingFactor` key whose value is `undefined`, and it is
// `JSON.stringify` inside `fetchApi` (calculate-client.ts:30) that drops it. The
// wire body is the contract; the raw object is checked separately.

describe("useIEEE485CalculatorState — agingFactor (EBATT-413)", () => {
  const INITIAL_HREF = "http://localhost/";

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

  const WIRE_KEYS_BEFORE_THIS_SPRINT = [
    "batteryType",
    "designMargin",
    "loads",
    "systemVoltage",
    "temperature",
  ];

  const originalLocation = window.location;

  beforeEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, href: INITIAL_HREF },
    });
    vi.mocked(shouldGateCalculation).mockReturnValue(false);
    vi.mocked(calculateIEEE485).mockResolvedValue({
      result: FAKE_RESULT,
      error: null,
      status: 200,
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  /** The body as it goes over the wire — after fetchApi's JSON.stringify. */
  function wireBody(): Record<string, unknown> {
    const raw = vi.mocked(calculateIEEE485).mock.calls[0][0];
    return JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
  }

  it("A2. an in-range value produces no error", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.setAgingFactor("1.5");
    });

    expect(result.current.agingFactorError).toBeNull();
  });

  it("A3. values outside the schema's 1.0-2.0 bound produce an error at both ends", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.setAgingFactor("0.9");
    });
    expect(result.current.agingFactorError).not.toBeNull();

    act(() => {
      result.current.setAgingFactor("2.1");
    });
    expect(result.current.agingFactorError).not.toBeNull();
  });

  it("A4. clearing back to blank is valid — blank means 'use the chemistry default'", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.setAgingFactor("1.5");
    });
    expect(result.current.agingFactorError).toBeNull();

    act(() => {
      result.current.setAgingFactor("");
    });
    expect(result.current.agingFactorError).toBeNull();
  });

  it("A5. NON-REGRESSION: an untouched agingFactor sends the identical five-key wire body", async () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    await act(async () => {
      await result.current.calculateCapacity();
    });

    expect(calculateIEEE485).toHaveBeenCalledTimes(1);

    // The wire body — what the server actually receives.
    const wire = wireBody();
    expect(Object.keys(wire).sort()).toEqual(WIRE_KEYS_BEFORE_THIS_SPRINT);
    expect("agingFactor" in wire).toBe(false);

    // The raw argument does carry the key, with the sentinel value that
    // JSON.stringify drops. Asserting five keys on THIS object would fail.
    const raw = vi.mocked(calculateIEEE485).mock.calls[0][0];
    expect(raw.agingFactor).toBeUndefined();
  });

  it("A6. a set value reaches the wire as a number", async () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.setAgingFactor("1.5");
    });

    await act(async () => {
      await result.current.calculateCapacity();
    });

    expect(calculateIEEE485).toHaveBeenCalledTimes(1);
    expect(wireBody().agingFactor).toBe(1.5);
  });

  it("A7. an out-of-range value gates the request — the API is never called", async () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.setAgingFactor("2.5");
    });
    expect(result.current.agingFactorError).not.toBeNull();

    await act(async () => {
      await result.current.calculateCapacity();
    });

    expect(calculateIEEE485).not.toHaveBeenCalled();
    // Same shape as the designMargin gate: inline per-field error, no banner.
    expect(result.current.warnings).toEqual([]);
    expect(result.current.isCalculating).toBe(false);
  });

  // ---- A8: the UNMOCKED server contract ------------------------------------
  //
  // `ieee485InputSchema` is imported un-mocked (see the import block above, next
  // to the EBATT-371 T7 note on the real server contract) and depends only on
  // zod, so this executes the real server-side validator in-process. It is not a
  // mock of the contract; it is the contract. It is NOT a substitute for spec
  // §8.A's browser assertions, which Sprint 4 owns.

  it("A8. the exact body the hook builds is accepted by the real ieee485InputSchema", async () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.setAgingFactor("1.5");
    });

    await act(async () => {
      await result.current.calculateCapacity();
    });

    const wire = wireBody();
    const parsed = ieee485InputSchema.safeParse(wire);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.agingFactor).toBe(1.5);
    }

    // …and the server rejects an out-of-range value at the right path, which is
    // the bound the client validator mirrors.
    const rejected = ieee485InputSchema.safeParse({ ...wire, agingFactor: 2.5 });
    expect(rejected.success).toBe(false);
    if (!rejected.success) {
      expect(
        rejected.error.issues.some(
          (i) => i.path.length === 1 && i.path[0] === "agingFactor",
        ),
      ).toBe(true);
    }
  });
});

// ─── EBATT-441 Sprint 5 — the voltage-window payload ──────────────────────────
//
// Spec §5 Sprint 5 tests 2 and 6. These live HERE, not in the new DOM file
// (`src/__tests__/tools/ieee485-voltage-window-controls.test.tsx`), because
// `vi.mock` is hoisted and module-scoped: a module that mocks
// `useIEEE485CalculatorState` cannot also exercise the real hook, and the
// request-body assertion needs the real one. This file already mocks
// `@/lib/api/calculate-client` and drives the hook through `renderHook`.
//
// Spec §5 Sprint 5 test 6 is explicit that asserting mere control presence "is
// how this regression class ships invisibly" — case V5 below is the falsifier
// for the stale-closure defect that presence-only tests cannot see.

describe("useIEEE485CalculatorState — voltage window (EBATT-441 Sprint 5)", () => {
  const INITIAL_HREF = "http://localhost/";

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

  /** The five keys the hook sent BEFORE EBATT-413 and before this sprint. */
  const WIRE_KEYS_JOURNEY_A = [
    "batteryType",
    "designMargin",
    "loads",
    "systemVoltage",
    "temperature",
  ];

  const VOLTAGE_FIELDS = [
    { key: "endOfDischargeVoltage", setter: "setEndOfDischargeVoltage", raw: "1.75", parsed: 1.75 },
    { key: "equalizeVoltage", setter: "setEqualizeVoltage", raw: "2.40", parsed: 2.4 },
    { key: "minOperatingVoltage", setter: "setMinOperatingVoltage", raw: "43.2", parsed: 43.2 },
    { key: "maxChargeVoltage", setter: "setMaxChargeVoltage", raw: "56", parsed: 56 },
  ] as const;

  const originalLocation = window.location;

  beforeEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, href: INITIAL_HREF },
    });
    vi.mocked(shouldGateCalculation).mockReturnValue(false);
    vi.mocked(calculateIEEE485).mockResolvedValue({
      result: FAKE_RESULT,
      error: null,
      status: 200,
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  /** The body as it goes over the wire — after fetchApi's JSON.stringify. */
  function wireBodyAt(call: number): Record<string, unknown> {
    const raw = vi.mocked(calculateIEEE485).mock.calls[call][0];
    return JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
  }

  it("V1. initial state — all four are blank, with setters exposed", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    for (const f of VOLTAGE_FIELDS) {
      expect(result.current[f.key]).toBe("");
      expect(typeof result.current[f.setter]).toBe("function");
    }
  });

  it("V2. Journey A — all four blank sends the pre-EBATT-441 body, byte for byte", async () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    await act(async () => {
      await result.current.calculateCapacity();
    });

    expect(calculateIEEE485).toHaveBeenCalledTimes(1);

    // The raw argument carries all four keys with the `undefined` sentinel …
    const raw = vi.mocked(calculateIEEE485).mock.calls[0][0];
    for (const f of VOLTAGE_FIELDS) {
      expect(raw[f.key]).toBeUndefined();
    }

    // … and JSON.stringify drops every one of them, so the wire body is the
    // same five-key body it was before this sprint. This is the client-side
    // half of spec §8.A RA-1.
    const wire = wireBodyAt(0);
    expect(Object.keys(wire).sort()).toEqual(WIRE_KEYS_JOURNEY_A);
    const serialised = JSON.stringify(wire);
    for (const f of VOLTAGE_FIELDS) {
      expect(serialised).not.toContain(f.key);
    }
  });

  it.each(VOLTAGE_FIELDS)(
    "V3. $key set alone reaches the wire as a NUMBER, the other three omitted",
    async ({ key, setter, raw, parsed }) => {
      const { result } = renderHook(() => useIEEE485CalculatorState());

      act(() => {
        (result.current[setter] as (v: string) => void)(raw);
      });

      await act(async () => {
        await result.current.calculateCapacity();
      });

      const wire = wireBodyAt(0);
      // The number, not the string: a string here is a Zod 400 at the boundary.
      expect(wire[key]).toBe(parsed);
      expect(typeof wire[key]).toBe("number");
      for (const other of VOLTAGE_FIELDS) {
        if (other.key !== key) expect(other.key in wire).toBe(false);
      }
    },
  );

  it("V4. unparseable input is OMITTED, never sent as NaN", async () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.setEqualizeVoltage("abc");
    });

    await act(async () => {
      await result.current.calculateCapacity();
    });

    const raw = vi.mocked(calculateIEEE485).mock.calls[0][0];
    expect(raw.equalizeVoltage).toBeUndefined();
    // NaN would serialise as `null` and produce a Zod 400 for what is really an
    // empty control, which is the whole reason optionalVoltage guards it.
    expect("equalizeVoltage" in wireBodyAt(0)).toBe(false);
  });

  it("V5. the stale-closure falsifier — a CHANGED value reaches the SECOND call", async () => {
    // If the four states are omitted from calculateCapacity's useCallback
    // dependency array, the second call closes over the first render's values
    // and this reddens — while every control-presence test still passes.
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.setMinOperatingVoltage("43.2");
    });
    await act(async () => {
      await result.current.calculateCapacity();
    });
    expect(wireBodyAt(0).minOperatingVoltage).toBe(43.2);

    act(() => {
      result.current.setMinOperatingVoltage("45.6");
    });
    await act(async () => {
      await result.current.calculateCapacity();
    });

    expect(calculateIEEE485).toHaveBeenCalledTimes(2);
    expect(wireBodyAt(1).minOperatingVoltage).toBe(45.6);
  });

  it("V6. the exact body the hook builds is accepted by the real ieee485InputSchema", async () => {
    // `ieee485InputSchema` is imported un-mocked (see the import block at the
    // top of this file); it depends only on zod, so this executes the real
    // server-side validator in-process. It is the contract, not a mock of it.
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.setEndOfDischargeVoltage("1.75");
      result.current.setMinOperatingVoltage("43.2");
    });

    await act(async () => {
      await result.current.calculateCapacity();
    });

    const parsed = ieee485InputSchema.safeParse(wireBodyAt(0));
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.endOfDischargeVoltage).toBe(1.75);
      expect(parsed.data.minOperatingVoltage).toBe(43.2);
    }
  });
});

/**
 * EBATT-540 Sprint 2 (#1127) — restoreResult.
 *
 * A result saved on the project is shown through the same applyResult path a
 * calculation uses, without calling the calculate API. It is applied one render
 * after it is queued (D-5), so a battery type set in the same batch is the one
 * the CalculationDetails mapping reads.
 */
describe("useIEEE485CalculatorState — restoreResult (EBATT-540)", () => {
  // Same minimal shape as the EBATT-363 FAKE_RESULT, with values a default
  // state never holds so a restore is distinguishable from no restore.
  const RESTORED_RESULT = {
    requiredCellCapacity: 321.5,
    warnings: ["restored warning"],
    temperatureFactor: 1.0,
    totalDurationHours: 8,
    avgCurrent: 10,
    peakCurrent: 20,
    peakToAverageRatio: 2,
    agingFactor: 1.25,
    effectiveEfficiency: 0.95,
    designMargin: 1.15,
  } as unknown as IEEE485Result;

  // BATTERY_SPECS_DISPLAY peukertN (constants-public.ts:168-169).
  const VRLA_PEUKERT_N = 1.15;
  const VLA_PEUKERT_N = 1.12;

  it("R1. should show the restored result in the panel without calling the calculate API", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.restoreResult(RESTORED_RESULT);
    });

    expect(result.current.ieee485Result).toBe(RESTORED_RESULT);
    expect(result.current.calculatedCapacity).toBe(321.5);
    expect(result.current.warnings).toEqual(["restored warning"]);
    expect(result.current.calculationDetails?.finalCapacity).toBe(321.5);
    expect(result.current.expandedSections.has("results")).toBe(true);
    expect(calculateIEEE485).not.toHaveBeenCalled();
  });

  it("R2. should map the battery type set in the same batch, not the pre-batch default (D-5)", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.setBatteryType("vla");
      result.current.restoreResult(RESTORED_RESULT);
    });

    expect(
      result.current.calculationDetails?.temperatureFactors.adjustedPeukertN,
    ).toBe(VLA_PEUKERT_N);
  });

  it("R2 control. should map the default VRLA chemistry when no battery type is set", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.restoreResult(RESTORED_RESULT);
    });

    expect(
      result.current.calculationDetails?.temperatureFactors.adjustedPeukertN,
    ).toBe(VRLA_PEUKERT_N);
  });
});

// ─── EBATT-914 Sprint 1 — lithium form and chemistry rules ────────────────────
//
// Spec §4.2/§5 test cases 9-12: the per-chemistry margin, the cleared ageing
// factor, the omitted lithium margin on the wire and the error gate. These live
// in this file because it drives the REAL hook through `renderHook`; the module
// mock of `@/lib/api/calculate-client` lets the test inspect the request object.
describe("EBATT-914 — lithium form and chemistry rules", () => {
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
    designMargin: 1.1,
  } as unknown as IEEE485Result;

  beforeEach(() => {
    vi.mocked(shouldGateCalculation).mockReturnValue(false);
    vi.mocked(calculateIEEE485).mockResolvedValue({
      result: FAKE_RESULT,
      error: null,
      status: 200,
    });
  });

  it("9. an untouched switch sets 1.1 for lithium and restores 1.15 for VRLA", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.setBatteryType("lithium");
    });
    expect(result.current.designMargin).toBe("1.1");

    act(() => {
      result.current.setBatteryType("vrla");
    });
    expect(result.current.designMargin).toBe("1.15");
  });

  it("10. a typed margin survives a switch and a typed ageing factor is cleared", () => {
    const margin = renderHook(() => useIEEE485CalculatorState());
    act(() => {
      margin.result.current.setDesignMargin("1.2");
    });
    act(() => {
      margin.result.current.setBatteryType("lithium");
    });
    expect(margin.result.current.designMargin).toBe("1.2");

    const ageing = renderHook(() => useIEEE485CalculatorState());
    act(() => {
      ageing.result.current.setAgingFactor("1.5");
    });
    act(() => {
      ageing.result.current.setBatteryType("lithium");
    });
    expect(ageing.result.current.agingFactor).toBe("");
  });

  it("11. a lithium request omits designMargin and carries lithium; VRLA keeps five keys", async () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.setBatteryType("lithium");
    });
    act(() => {
      result.current.lithiumInputs.setField("cellsInSeries", 36);
    });

    await act(async () => {
      await result.current.calculateCapacity();
    });

    const raw = vi.mocked(calculateIEEE485).mock.calls[0][0];
    expect(raw.designMargin).toBeUndefined();
    expect(raw.lithium).toEqual({ cellsInSeries: 36 });

    const wire = JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
    expect(wire.lithium).toEqual({ cellsInSeries: 36 });
    expect("designMargin" in wire).toBe(false);

    const vrla = renderHook(() => useIEEE485CalculatorState());
    await act(async () => {
      await vrla.result.current.calculateCapacity();
    });
    const vrlaWire = JSON.parse(
      JSON.stringify(vi.mocked(calculateIEEE485).mock.calls[1][0]),
    ) as Record<string, unknown>;
    expect(Object.keys(vrlaWire).sort()).toEqual([
      "batteryType",
      "designMargin",
      "loads",
      "systemVoltage",
      "temperature",
    ]);
  });

  it("12. a lithium form error blocks the request without a banner", async () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.setBatteryType("lithium");
    });
    act(() => {
      result.current.lithiumInputs.setField("usablePercent", 0);
    });

    await act(async () => {
      await result.current.calculateCapacity();
    });

    expect(calculateIEEE485).not.toHaveBeenCalled();
    expect(result.current.warnings).toEqual([]);
    expect(result.current.isCalculating).toBe(false);
  });
});

// ─── EBATT-953 — catalogue pick fills the lithium ratings ─────────────────────
//
// SPEC §5 S1 case 7 / plan Sprint 2 cases C1-C8: the pick fills the derived
// mark set through the shipped setters, a cutoff-bearing pick clears an entered
// temperature table, and the pick reaches the request exactly as
// `buildLithiumQuery` builds it.
describe("EBATT-953 — catalogue pick fills the lithium ratings", () => {
  const MODULE: LithiumModuleFill = {
    cells_in_series: 16,
    module_low_voltage_disconnect_v: null,
    charge_voltage_v: 58.4,
    bms_discharge_cutoff_a: 100,
    short_time_peak_w: null,
    short_time_peak_w_seconds: null,
    short_time_peak_a: 230,
    short_time_peak_a_seconds: 10,
    charge_current_limit_a: 80,
    charge_temp_min_c: 0,
    charge_temp_max_c: 45,
    discharge_temp_min_c: -10,
    discharge_temp_max_c: 55,
    cycle_life_cycles: null,
    cycle_life_rate_c: null,
    cycle_life_temp_c: null,
    cycle_life_depth_pct: null,
    cycle_life_end_soh_pct: null,
    calendar_life_years: null,
  };
  const BLANK_ROW = { temperatureC: "", continuousC: "" };

  function fictionalBattery(overrides: Partial<PickerBattery> = {}): PickerBattery {
    return {
      id: 9001,
      source: "catalog",
      manufacturer: "Fictional Cells",
      model_name: "FICTIONAL-LFP-230",
      product_range: null,
      chemistry: "LiFePO4",
      nominal_voltage: 51.2,
      cell_count: 16,
      nominal_capacity_ah: 230,
      weight_kg: null,
      dimensions: { length_mm: 0, width_mm: 0, height_mm: 0 },
      design_life_years: null,
      lithium_module: MODULE,
      ...overrides,
    };
  }

  beforeEach(() => {
    vi.mocked(shouldGateCalculation).mockReturnValue(false);
    vi.mocked(calculateIEEE485).mockResolvedValue({
      result: {
        requiredCellCapacity: 123.4,
        warnings: [],
        temperatureFactor: 1.0,
        totalDurationHours: 8,
        avgCurrent: 10,
        peakCurrent: 20,
        peakToAverageRatio: 2,
        agingFactor: 1.25,
        effectiveEfficiency: 0.95,
        designMargin: 1.1,
      } as unknown as IEEE485Result,
      error: null,
      status: 200,
    });
  });

  it("C1. a fresh hook has an empty catalogue mark set", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());
    expect(result.current.lithiumCatalogueFields instanceof Set).toBe(true);
    expect(result.current.lithiumCatalogueFields.size).toBe(0);
  });

  it("C2. the fictional module fills every stated value and marks all ten fields", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());
    const battery = fictionalBattery();

    act(() => {
      result.current.handleBatterySelected(battery, {});
    });

    const fields = result.current.lithiumInputs.fields;
    expect(fields.cellsInSeries).toBe(16);
    expect(fields.rackAh).toBe(230);
    expect(fields.continuousC).toBe(0.43);
    expect(fields.tiers[0]).toEqual({ cRating: 1, durationSeconds: 10 });
    expect(fields.minDischargeTemperature).toBe(-10);
    expect(fields.maxDischargeTemperature).toBe(55);
    expect(fields.chargeCurrentLimitA).toBe(80);
    expect(fields.chargeTemperatureMinC).toBe(0);
    expect(fields.chargeTemperatureMaxC).toBe(45);
    expect(fields.cellChargeMaxV).toBe(3.65);
    expect(fields.ratingRows).toEqual([
      BLANK_ROW,
      BLANK_ROW,
      BLANK_ROW,
      BLANK_ROW,
      BLANK_ROW,
      BLANK_ROW,
    ]);
    expect([...result.current.lithiumCatalogueFields]).toEqual(
      LITHIUM_CATALOGUE_FIELD_ORDER,
    );
    expect(result.current.selectedBattery).toEqual(battery);
    expect(result.current.batteryType).toBe("lithium");
  });

  it("C3. a cutoff-bearing pick clears an entered table; a cutoff-less pick leaves it", () => {
    const positive = renderHook(() => useIEEE485CalculatorState());
    act(() => {
      positive.result.current.lithiumInputs.setRatingRow(0, "temperatureC", 25);
      positive.result.current.lithiumInputs.setRatingRow(0, "continuousC", 0.5);
    });
    act(() => {
      positive.result.current.handleBatterySelected(fictionalBattery(), {});
    });
    expect(positive.result.current.lithiumInputs.fields.ratingRows).toEqual([
      BLANK_ROW,
      BLANK_ROW,
      BLANK_ROW,
      BLANK_ROW,
      BLANK_ROW,
      BLANK_ROW,
    ]);

    const negative = renderHook(() => useIEEE485CalculatorState());
    act(() => {
      negative.result.current.lithiumInputs.setRatingRow(0, "temperatureC", 25);
      negative.result.current.lithiumInputs.setRatingRow(0, "continuousC", 0.5);
    });
    act(() => {
      negative.result.current.handleBatterySelected(
        fictionalBattery({
          lithium_module: { ...MODULE, bms_discharge_cutoff_a: null },
        }),
        {},
      );
    });
    expect(negative.result.current.lithiumInputs.fields.ratingRows[0]).toEqual({
      temperatureC: 25,
      continuousC: 0.5,
    });
  });

  it("C4. a VRLA row carrying a module block changes no field and sets no mark", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());
    act(() => {
      result.current.lithiumInputs.setField("cellsInSeries", 24);
    });
    act(() => {
      result.current.handleBatterySelected(fictionalBattery({ chemistry: "VRLA" }), {});
    });
    expect(result.current.lithiumInputs.fields.cellsInSeries).toBe(24);
    expect(result.current.lithiumInputs.fields.continuousC).toBe("");
    expect(result.current.lithiumCatalogueFields.size).toBe(0);
  });

  it("C5. an LFP row without a module block changes no field and sets no mark", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());
    act(() => {
      result.current.handleBatterySelected(
        fictionalBattery({ lithium_module: undefined }),
        {},
      );
    });
    expect(result.current.lithiumInputs.fields.cellsInSeries).toBe("");
    expect(result.current.lithiumInputs.fields.continuousC).toBe("");
    expect(result.current.lithiumCatalogueFields.size).toBe(0);
  });

  it("C6. editing a filled value removes only its mark; restoring it restores the mark", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());
    act(() => {
      result.current.handleBatterySelected(fictionalBattery(), {});
    });
    act(() => {
      result.current.lithiumInputs.setField("continuousC", 0.5);
    });
    expect(result.current.lithiumCatalogueFields.has("continuousC")).toBe(false);
    expect(result.current.lithiumCatalogueFields.has("tier1")).toBe(true);
    expect(result.current.lithiumCatalogueFields.size).toBe(9);

    act(() => {
      result.current.lithiumInputs.setField("continuousC", 0.43);
    });
    expect([...result.current.lithiumCatalogueFields]).toEqual(
      LITHIUM_CATALOGUE_FIELD_ORDER,
    );
  });

  it("C7. clearing the battery empties the marks and keeps the form values", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());
    act(() => {
      result.current.handleBatterySelected(fictionalBattery(), {});
    });
    act(() => {
      result.current.handleClearBattery();
    });
    expect(result.current.lithiumCatalogueFields.size).toBe(0);
    expect(result.current.selectedBattery).toBeNull();
    expect(result.current.lithiumInputs.fields.continuousC).toBe(0.43);
    expect(result.current.lithiumInputs.fields.rackAh).toBe(230);
  });

  it("C8. the pick reaches the request exactly as buildLithiumQuery builds it", async () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());
    act(() => {
      result.current.handleBatterySelected(fictionalBattery(), {});
    });
    act(() => {
      result.current.setBatteryType("lithium");
    });

    await act(async () => {
      await result.current.calculateCapacity();
    });

    const fill = catalogueLithiumFill(fictionalBattery());
    expect(fill).not.toBeNull();
    const expected = buildLithiumQuery({ ...EMPTY_LITHIUM_FIELDS, ...(fill ?? {}) });
    expect(expected.errors).toEqual({});

    const raw = vi.mocked(calculateIEEE485).mock.calls[0][0];
    expect(raw.lithium).toEqual(expected.query);
  });
});
