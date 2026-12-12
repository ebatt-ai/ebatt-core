// @vitest-environment jsdom
/**
 * EBATT-652 (#1656, D2 + amendment A3): the Studio design-life warning hook.
 *
 * Cases T15–T19 and T22 (spec §5; A3 adds T22). The injected `fetchImpl` is created once per test,
 * never inside the render callback, so the effect's dependency list is stable.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useDesignLifeWarning } from "../use-design-life-warning";
import type { ProjectContext } from "@/lib/project-context/types";

const SIZING = {
  agingFactor: null,
  endOfDischargeVpc: null,
  designMarginFactor: null,
  designLifeYears: 20,
  sizingTemperatureC: null,
};

const PROJECT = {
  id: "p1",
  name: "Alpha",
  sizingInputs: SIZING,
  requirementsProvenance: {
    designLifeYears: { source: "spec:x", at: "2026-11-07T00:00:00Z", value: 20 },
  },
} as unknown as ProjectContext;

const NO_REQUIREMENT = { id: "p1", name: "Alpha" } as unknown as ProjectContext;

/** A by-id response for one catalogue battery. */
function batteryResponse(designLifeYears: number | null, model = "ST-12100"): Response {
  return new Response(JSON.stringify({
    success: true,
    result: { battery: { manufacturer: "EverExceed", model_name: model, design_life_years: designLifeYears } },
  }), { status: 200 });
}

/** An in-test deferred so T19 can resolve a stale fetch after the key changed. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useDesignLifeWarning", () => {
  it("T15: warns after a landed save when the battery is below the stored design life", async () => {
    const fetchImpl = vi.fn(async () => batteryResponse(10));

    const { result } = renderHook(() =>
      useDesignLifeWarning(true, PROJECT, "7", fetchImpl));

    await waitFor(() => expect(result.current).not.toBeNull());
    expect(result.current).toContain("10 years");
    expect(result.current).toContain("20-year");
    expect(fetchImpl).toHaveBeenCalledWith("/api/v1/batteries/7", expect.anything());
  });

  it("T16: does nothing while no save has landed", () => {
    const fetchImpl = vi.fn(async () => batteryResponse(10));

    const { result } = renderHook(() =>
      useDesignLifeWarning(false, PROJECT, "7", fetchImpl));

    expect(result.current).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("T17: does nothing without a stored design life, or without a catalogue battery id", () => {
    const fetchImpl = vi.fn(async () => batteryResponse(10));

    const noRequirement = renderHook(() =>
      useDesignLifeWarning(true, NO_REQUIREMENT, "7", fetchImpl));
    const noBattery = renderHook(() =>
      useDesignLifeWarning(true, PROJECT, undefined, fetchImpl));

    expect(noRequirement.result.current).toBeNull();
    expect(noBattery.result.current).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("T18: a battery that meets the requirement gives no warning (and the fetch did run)", async () => {
    const fetchImpl = vi.fn(async () => batteryResponse(25));

    const { result } = renderHook(() =>
      useDesignLifeWarning(true, PROJECT, "7", fetchImpl));

    await waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));
    // Let the resolved promise's setState land before asserting the null.
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toBeNull();
  });

  it("T19: a stale fetch for the previous battery is never returned for the new key", async () => {
    const seven = deferred<Response>();
    const eight = deferred<Response>();
    const fetchImpl = vi.fn((url: string) =>
      url.endsWith("/7") ? seven.promise : eight.promise);

    const { result, rerender } = renderHook(
      ({ saved, batteryId }: { saved: boolean; batteryId: string | undefined }) =>
        useDesignLifeWarning(saved, PROJECT, batteryId, fetchImpl as unknown as typeof fetch),
      { initialProps: { saved: true, batteryId: "7" } },
    );
    await waitFor(() => expect(fetchImpl).toHaveBeenCalledWith("/api/v1/batteries/7", expect.anything()));

    // A new save starts (false), then lands on the new battery (true).
    rerender({ saved: false, batteryId: "8" });
    rerender({ saved: true, batteryId: "8" });
    await waitFor(() => expect(fetchImpl).toHaveBeenCalledWith("/api/v1/batteries/8", expect.anything()));

    // The superseded "7" response (life 10, which WOULD warn) arrives late.
    await act(async () => { seven.resolve(batteryResponse(10)); await seven.promise; });
    expect(result.current).toBeNull();

    // The current battery meets the requirement: still no warning.
    await act(async () => { eight.resolve(batteryResponse(25)); await eight.promise; });
    expect(result.current).toBeNull();
  });

  it("T22 (A3): a battery picked after the save landed is never warned about until a new save", async () => {
    const fetchImpl = vi.fn((url: string) =>
      Promise.resolve(url.endsWith("/7") ? batteryResponse(10) : batteryResponse(25)));

    const { result, rerender } = renderHook(
      ({ saved, batteryId }: { saved: boolean; batteryId: string | undefined }) =>
        useDesignLifeWarning(saved, PROJECT, batteryId, fetchImpl as unknown as typeof fetch),
      { initialProps: { saved: true, batteryId: "8" } },
    );
    await waitFor(() => expect(fetchImpl).toHaveBeenCalledWith("/api/v1/batteries/8", expect.anything()));
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toBeNull();

    // The user picks the short-life battery while `saved` is still true: no warning, no fetch.
    rerender({ saved: true, batteryId: "7" });
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalledWith("/api/v1/batteries/7", expect.anything());

    // The next save lands with "7" on the form: now it warns, which proves the capture (not a dead hook).
    rerender({ saved: false, batteryId: "7" });
    rerender({ saved: true, batteryId: "7" });
    await waitFor(() => expect(result.current).not.toBeNull());
    expect(result.current).toContain("10 years");
    expect(result.current).toContain("20-year");
  });
});
