// @vitest-environment jsdom
/**
 * EBATT-786 (PRD Z2): the hook's chart samples come from `buildLoadProfile`,
 * so two loads that touch at minute 480 are not summed there.
 *
 * The rows are the REAL `projectStepsToCalculatorLoads` output for a two-step
 * project, so the project-derived path is covered here (Legacy never loads a
 * project's steps). Case 3 reads the PDF chart SVG through a test-local Image
 * stub; vitest.setup.ts is untouched, as ieee485-chart-capture-timer requires.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, cleanup, act } from "@testing-library/react";

// ---- Module mocks (as useIEEE485CalculatorState-voltage-currents.test.tsx) --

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

const PROJECT_VOLTAGE_V = 125;
const ROWS = projectStepsToCalculatorLoads(
  [
    { durationMinutes: 480, loadKw: 1.25, label: "Standing load" },
    { durationMinutes: 60, loadKw: 3.75, label: "Breaker close" },
  ],
  PROJECT_VOLTAGE_V,
);
const Y_AXIS_GROUP = /<g fill="#334155" font-size="10" text-anchor="end">([\s\S]*?)<\/g>/;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("useIEEE485CalculatorState — load-profile samples (EBATT-786)", () => {
  it("1. should build chartData with no 5 kW sample for two touching project rows", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());
    act(() => result.current.setLoads(ROWS));

    const totals = result.current.chartData.map((d) => d.total);
    expect(Math.max(...totals)).toBe(3.75);
    expect(result.current.chartData[480].total).toBe(3.75);
    expect(totals).not.toContain(5);
  });

  it("2. should return from generateLoadProfileData the same samples as chartData", () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());
    act(() => result.current.setLoads(ROWS));

    expect(result.current.generateLoadProfileData()).toEqual(result.current.chartData);
  });

  it("3. should draw the PDF chart with a 5 kW axis top for those rows", async () => {
    const sources: string[] = [];
    class ImageStub {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(value: string) {
        sources.push(value);
        this.onerror?.();
      }
    }
    vi.stubGlobal("Image", ImageStub);

    const { result } = renderHook(() => useIEEE485CalculatorState());
    act(() => result.current.setLoads(ROWS));

    await expect(result.current.getChartDataURL()).resolves.toBeNull();
    expect(sources).toHaveLength(1);
    expect(sources[0].startsWith("data:image/svg+xml")).toBe(true);

    const svg = decodeURIComponent(sources[0].slice(sources[0].indexOf(",") + 1));
    const group = svg.match(Y_AXIS_GROUP);
    expect(group).not.toBeNull();
    const labels = [...(group?.[1] ?? "").matchAll(/<text [^>]*>(\d+)<\/text>/g)].map((m) => m[1]);
    expect(labels).toEqual(["5", "4", "3", "2", "1", "0"]);
  });
});
