// @vitest-environment jsdom
/**
 * EBATT-454 Sprint 1 — the transport contract, client → server.
 *
 * Sprint 1 carries an optional catalogue `batteryId` from the calculator hook,
 * through the API client, into the zod input schema. The server continues to
 * IGNORE it (route.ts destructures fields by name and never reads batteryId) —
 * no number moves, no engine parameter is supplied. This file pins the
 * transport contract only; it is not a calculation-correctness test.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, cleanup, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import { ieee485InputSchema } from "@/lib/calculations/shared/schemas";
import type { IEEE485CalculateParams } from "@/lib/api/calculate-client";
import type { PickerBattery, DischargeRateMap } from "@/lib/batteries/schemas";

// ---- Module mocks (mirrors useIEEE485CalculatorState.test.tsx) -------------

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
    error: "mock — not testing calculateCapacity results here",
  })),
}));

vi.mock("@/lib/calc-gate", () => ({
  shouldGateCalculation: vi.fn(() => false),
}));

import { useIEEE485CalculatorState } from "@/hooks/useIEEE485CalculatorState";
import { calculateIEEE485 } from "@/lib/api/calculate-client";
import { shouldGateCalculation } from "@/lib/calc-gate";

const CATALOG_BATTERY: PickerBattery = {
  id: 42,
  model_name: "TestBat",
  product_range: null,
  chemistry: "VRLA",
  nominal_voltage: 12,
  cell_count: 6,
  nominal_capacity_ah: 100,
  manufacturer: "TestMfr",
  weight_kg: 30,
  design_life_years: 10,
  dimensions: { length_mm: 300, width_mm: 200, height_mm: 200 },
  source: "catalog",
};

const USER_BATTERY: PickerBattery = {
  ...CATALOG_BATTERY,
  id: "user-row-7",
  source: "user",
};

const DISCHARGE_RATES: DischargeRateMap = { "1h": { "100": 100 }, "8h": { "100": 80 } };

// ---- Cases 1-3: ieee485InputSchema -----------------------------------------

describe("ieee485InputSchema — batteryId (EBATT-454 Sprint 1)", () => {
  const baseInput = {
    loads: [
      {
        id: 1,
        type: "dc" as const,
        power: 100,
        current: (100 * 1000) / 48,
        startTime: 0,
        endTime: 60,
        duration: 60,
      },
    ],
    batteryType: "vrla" as const,
  };

  it("1. accepts batteryId: 42", () => {
    const parsed = ieee485InputSchema.parse({ ...baseInput, batteryId: 42 });
    expect(parsed.batteryId).toBe(42);
  });

  it("2. accepts batteryId omitted, and every existing default is unchanged", () => {
    const parsed = ieee485InputSchema.parse(baseInput);
    expect(parsed.batteryId).toBeUndefined();
    // EBATT-912 Sprint 4: designMargin lost its Zod default; the route resolves
    // it per chemistry (`resolveDesignMargin`).
    expect(parsed.designMargin).toBeUndefined();
    expect(parsed).toEqual({
      loads: [
        {
          id: 1,
          type: "dc",
          power: 100,
          current: (100 * 1000) / 48,
          startTime: 0,
          endTime: 60,
          duration: 60,
          powerFactor: 1,
          inverterEfficiency: 0.92,
          description: "",
        },
      ],
      batteryType: "vrla",
      temperature: 25,
      systemVoltage: 48,
      cableVoltageDrop: 0,
    });
  });

  it("3a. rejects batteryId: 0 (not positive)", () => {
    expect(() => ieee485InputSchema.parse({ ...baseInput, batteryId: 0 })).toThrow();
  });

  it("3b. rejects batteryId: -1 (not positive)", () => {
    expect(() => ieee485InputSchema.parse({ ...baseInput, batteryId: -1 })).toThrow();
  });

  it("3c. rejects batteryId: 1.5 (not an integer)", () => {
    expect(() => ieee485InputSchema.parse({ ...baseInput, batteryId: 1.5 })).toThrow();
  });

  it('3d. rejects batteryId: "42" (wrong type)', () => {
    expect(() =>
      ieee485InputSchema.parse({ ...baseInput, batteryId: "42" }),
    ).toThrow();
  });
});

// ---- Cases 4-6: hook -> calculate-client wire body -------------------------

describe("useIEEE485CalculatorState — batteryId on the wire (EBATT-454 Sprint 1)", () => {
  const INITIAL_HREF = "http://localhost/";
  const originalLocation = window.location;

  beforeEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, href: INITIAL_HREF },
    });
    vi.mocked(shouldGateCalculation).mockReturnValue(false);
    vi.mocked(calculateIEEE485).mockResolvedValue({
      result: null,
      error: "mock — not testing calculateCapacity results here",
      status: 200,
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
    cleanup();
    vi.clearAllMocks();
  });

  /** The body as it goes over the wire — after fetchApi's JSON.stringify. */
  function wireBody(): Record<string, unknown> {
    const raw = vi.mocked(calculateIEEE485).mock.calls[0][0];
    return JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
  }

  it("4. forwards batteryId when a catalogue battery is selected", async () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.handleBatterySelected(CATALOG_BATTERY, DISCHARGE_RATES);
    });

    await act(async () => {
      await result.current.calculateCapacity();
    });

    expect(calculateIEEE485).toHaveBeenCalledTimes(1);
    const wire = wireBody();
    expect(wire.batteryId).toBe(42);
  });

  it("5. forwards undefined (key absent from the wire) when a user-created battery is selected", async () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    act(() => {
      result.current.handleBatterySelected(USER_BATTERY, DISCHARGE_RATES);
    });

    await act(async () => {
      await result.current.calculateCapacity();
    });

    expect(calculateIEEE485).toHaveBeenCalledTimes(1);
    const wire = wireBody();
    expect("batteryId" in wire).toBe(false);

    const raw = vi.mocked(calculateIEEE485).mock.calls[0][0];
    expect(raw.batteryId).toBeUndefined();
  });

  it("6. forwards undefined (key absent from the wire) when no battery is selected", async () => {
    const { result } = renderHook(() => useIEEE485CalculatorState());

    await act(async () => {
      await result.current.calculateCapacity();
    });

    expect(calculateIEEE485).toHaveBeenCalledTimes(1);
    const wire = wireBody();
    expect("batteryId" in wire).toBe(false);
  });
});

// ---- Case 7: type-level pin -------------------------------------------------

describe("IEEE485CalculateParams — batteryId (EBATT-454 Sprint 1)", () => {
  it("7. structurally accepts batteryId as an optional number", () => {
    const p: IEEE485CalculateParams = {
      loads: [],
      batteryType: "vrla",
      temperature: 25,
      designMargin: 1.15,
      systemVoltage: 48,
      batteryId: 42,
    };
    expect(p.batteryId).toBe(42);
  });
});
