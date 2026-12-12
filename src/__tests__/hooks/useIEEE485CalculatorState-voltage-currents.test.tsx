// @vitest-environment jsdom
/**
 * EBATT-776 (PRD Z1): the voltage setter the hook returns recomputes every
 * load's `current` in the same batch.
 *
 * Project hydration and the workflow pre-fill in both calculators call
 * `setSystemVoltage` directly, so before EBATT-776 a 125 V project kept the
 * seeded row's 48 V current. Cases 3 and 4 replay the two batch orders the
 * calculators use (functional update after the setter; whole-array replacement
 * after it). Case 7 pins the setter's identity, because both calculators list
 * it in a workflow effect's deps.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, cleanup, act } from "@testing-library/react";

// ---- Module mocks (as useIEEE485CalculatorState.test.tsx) -------------------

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

import { useIEEE485CalculatorState } from "@/hooks/useIEEE485CalculatorState";
import { projectStepsToCalculatorLoads } from "@/lib/project-context/calculator-hydrate";
import { SEEDED_DC_LOAD, loadCurrentAmps } from "@/lib/calculations/shared/load-current";

const DIGITS = 9;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("useIEEE485CalculatorState — voltage setter recomputes currents (EBATT-776)", () => {
  it("1. should open with the seeded row unchanged", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());
    const first = result.current.loads[0];
    expect(first).toEqual({ id: first.id, ...SEEDED_DC_LOAD });
  });

  it("2. should recompute the seeded row's current when setSystemVoltage is called", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());
    act(() => result.current.setSystemVoltage("125"));
    expect(result.current.systemVoltage).toBe("125");
    expect(result.current.loads[0].current).toBeCloseTo(80, DIGITS);
  });

  it("3. should keep the recomputed current when a functional setLoads follows in the same batch", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());
    act(() => {
      result.current.setSystemVoltage("125");
      result.current.setLoads((prev) =>
        prev.length === 1 ? [{ ...prev[0], endTime: 480, duration: 480 }] : prev,
      );
    });
    expect(result.current.loads[0].current).toBeCloseTo(80, DIGITS);
    expect(result.current.loads[0].endTime).toBe(480);
  });

  it("4. should let a whole-array setLoads after the setter win, at the same voltage", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());
    act(() => {
      result.current.setSystemVoltage("125");
      result.current.setLoads(
        projectStepsToCalculatorLoads([{ durationMinutes: 60, loadKw: 2.5, label: "A" }], 125),
      );
    });
    expect(result.current.loads).toHaveLength(1);
    expect(result.current.loads[0].current).toBeCloseTo(20, DIGITS);
  });

  it("5. should recompute through handleVoltageChange, and updateLoad should read the new voltage", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());
    act(() => result.current.handleVoltageChange("24"));
    expect(result.current.loads[0].current).toBeCloseTo((10 * 1000) / 24, DIGITS);

    const id = result.current.loads[0].id;
    act(() => result.current.updateLoad(id, "power", 5));
    expect(result.current.loads[0].current).toBeCloseTo((5 * 1000) / 24, DIGITS);
  });

  it("6. should recompute an AC row with its power factor and inverter efficiency", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());
    act(() => result.current.addLoad());
    const id2 = result.current.loads[1].id;
    act(() => result.current.updateLoad(id2, "type", "ac"));
    act(() => result.current.updateLoad(id2, "power", 10));

    act(() => result.current.setSystemVoltage("125"));
    expect(result.current.loads[1].current).toBeCloseTo(
      loadCurrentAmps(10, 125, "ac", 1, 0.92),
      DIGITS,
    );
  });

  it("7. should keep setSystemVoltage's identity across an unrelated re-render", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());
    const before = result.current.setSystemVoltage;
    act(() => result.current.setTemperature("30"));
    expect(result.current.temperature).toBe("30");
    expect(result.current.setSystemVoltage).toBe(before);
  });
});
