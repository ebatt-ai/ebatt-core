// @vitest-environment jsdom
/**
 * EBATT-335 Sprint 1 — IEEE 485 → DCSC prefill mapping tests (spec §5 cases 1–6).
 *
 * Deterministic, no real time / no random. Cases 1–5 cover the pure functions;
 * case 6 mounts useDcConfiguratorState with the prefill override via renderHook
 * to prove the §4.1 backward-compatible argument seeds the form (fetch is
 * stubbed only so useAuthCheck's mount effect makes no real network call).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";

import type { LoadStep, IEEE485Result } from "@ebatt/types";
import { useDcConfiguratorState } from "@/hooks/useDcConfiguratorState";
import { defaultFormState } from "@/lib/dc-systems/configurator-form";
import {
  extractStandingLoadWatts,
  snapCatalogVoltage,
  buildChargerPrefillFromIEEE485,
  prefillToFormState,
  type DcChargerPrefill,
} from "@/lib/dc-systems/ieee485-charger-prefill";

// ----- Fixtures -------------------------------------------------------------

/** Full LoadStep with only the read fields (id/power/startTime/endTime) varied. */
function loadStep(over: Partial<LoadStep>): LoadStep {
  return {
    id: 1,
    type: "dc",
    power: 0, // kW
    current: 0,
    startTime: 0,
    endTime: 0,
    duration: 0,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: "",
    ...over,
  };
}

/** Minimal IEEE485Result exposing the one field the mapping reads. */
function ieee485Result(requiredCellCapacity: number): IEEE485Result {
  return { requiredCellCapacity } as IEEE485Result;
}

// ----- Case 1: standing-load extraction (full-span only, kW→W) --------------

describe("extractStandingLoadWatts — case 1", () => {
  it("sums only full-span steps and converts kW→W; a partial-window step is excluded", () => {
    const loads = [
      // full span: startTime <= 0 and endTime >= endMax (300)
      loadStep({ id: 1, power: 5, startTime: 0, endTime: 300 }),
      loadStep({ id: 2, power: 2, startTime: 0, endTime: 300 }),
      // partial window: ends before endMax → excluded
      loadStep({ id: 3, power: 10, startTime: 0, endTime: 60 }),
      // starts after 0 → excluded even though it reaches endMax
      loadStep({ id: 4, power: 4, startTime: 60, endTime: 300 }),
    ];
    // (5 + 2) kW * 1000 = 7000 W
    expect(extractStandingLoadWatts(loads)).toBe(7000);
  });
});

// ----- Case 2: empty + all-partial → 0 --------------------------------------

describe("extractStandingLoadWatts — case 2", () => {
  it("returns 0 for an empty profile", () => {
    expect(extractStandingLoadWatts([])).toBe(0);
  });

  it("returns 0 when no step spans the full window (all partial)", () => {
    const loads = [
      loadStep({ id: 1, power: 5, startTime: 0, endTime: 60 }),
      loadStep({ id: 2, power: 3, startTime: 120, endTime: 300 }),
    ];
    // endMax = 300; step 1 ends at 60 (< 300), step 2 starts at 120 (> 0) → none qualify
    expect(extractStandingLoadWatts(loads)).toBe(0);
  });
});

// ----- Case 3: voltage snap (nearest, tie → lower) --------------------------

describe("snapCatalogVoltage — case 3", () => {
  it("returns the exact voltage when it is a catalog value", () => {
    expect(snapCatalogVoltage(48)).toBe(48);
    expect(snapCatalogVoltage(24)).toBe(24);
    expect(snapCatalogVoltage(108)).toBe(108);
  });

  it("snaps a non-catalog voltage to the nearest, resolving equidistant ties to the lower", () => {
    expect(snapCatalogVoltage(125)).toBe(108); // nearest 108 (17) vs 48 (77)
    expect(snapCatalogVoltage(36)).toBe(24); // equidistant 24/48 (12 each) → lower 24
  });
});

// ----- Case 4: buildChargerPrefillFromIEEE485 -------------------------------

describe("buildChargerPrefillFromIEEE485 — case 4", () => {
  const loads = [loadStep({ id: 1, power: 5, startTime: 0, endTime: 300 })];

  it("maps C/10 → 10 and C/5 → 20", () => {
    expect(
      buildChargerPrefillFromIEEE485({
        loads,
        systemVoltage: "48",
        result: ieee485Result(701.4),
        recharge: "C/10",
      }).rechargeRatePercent,
    ).toBe(10);
    expect(
      buildChargerPrefillFromIEEE485({
        loads,
        systemVoltage: "48",
        result: ieee485Result(701.4),
        recharge: "C/5",
      }).rechargeRatePercent,
    ).toBe(20);
  });

  it("flags voltageSnapped true off-catalog / false on-catalog and carries requiredCellCapacity", () => {
    const off = buildChargerPrefillFromIEEE485({
      loads,
      systemVoltage: "125",
      result: ieee485Result(701.4),
      recharge: "C/10",
    });
    expect(off.voltageSnapped).toBe(true);
    expect(off.rawSystemVoltage).toBe(125);
    expect(off.nominalBatteryVoltage).toBe(108);
    expect(off.requiredCapacityAh).toBe(701.4);
    expect(off.standingLoadWatts).toBe(5000);
    expect(off.backupMinutes).toBe(300);

    const on = buildChargerPrefillFromIEEE485({
      loads,
      systemVoltage: "48",
      result: ieee485Result(500),
      recharge: "C/10",
    });
    expect(on.voltageSnapped).toBe(false);
    expect(on.nominalBatteryVoltage).toBe(48);
  });
});

// ----- Case 5: prefillToFormState (one continuous row) ----------------------

describe("prefillToFormState — case 5", () => {
  it("emits exactly one continuous row (id 1) at the standing-load watts + backup minutes", () => {
    const p: DcChargerPrefill = {
      standingLoadWatts: 7000,
      backupMinutes: 240,
      nominalBatteryVoltage: 48,
      rawSystemVoltage: 48,
      voltageSnapped: false,
      requiredCapacityAh: 500,
      rechargeRatePercent: 20,
    };
    const partial = prefillToFormState(p);
    expect(partial.loads).toEqual([
      { id: 1, isContinuous: true, powerWatts: 7000, durationMinutes: 240 },
    ]);
    expect(partial.nominalBatteryVoltage).toBe(48);
    expect(partial.rechargeRatePercent).toBe(20);
    // margins / DoD / temperature omitted so they keep defaults
    expect(partial.depthOfDischargePercent).toBeUndefined();
    expect(partial.batteryTemperatureDegreesC).toBeUndefined();
    expect(partial.designMarginPercent).toBeUndefined();
  });
});

// ----- Case 6: hook consumes the prefill override ---------------------------

describe("useDcConfiguratorState prefill — case 6", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("seeds form from the override while unspecified fields keep defaultFormState values", () => {
    // Stub fetch only so useAuthCheck's mount effect makes no real network call.
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(new Response(JSON.stringify({ authenticated: false }), { status: 401 })),
      ),
    );

    const p: DcChargerPrefill = {
      standingLoadWatts: 6000,
      backupMinutes: 180,
      nominalBatteryVoltage: 108,
      rawSystemVoltage: 125,
      voltageSnapped: true,
      requiredCapacityAh: 650,
      rechargeRatePercent: 20,
    };
    const { result } = renderHook(() =>
      useDcConfiguratorState(prefillToFormState(p)),
    );
    const form = result.current.form;
    const defaults = defaultFormState();

    // Overridden fields reflect the prefill.
    expect(form.loads).toEqual([
      { id: 1, isContinuous: true, powerWatts: 6000, durationMinutes: 180 },
    ]);
    expect(form.nominalBatteryVoltage).toBe(108);
    expect(form.rechargeRatePercent).toBe(20);

    // Unspecified fields keep defaults (DoD 85, temp 25, margin 10).
    expect(form.depthOfDischargePercent).toBe(defaults.depthOfDischargePercent);
    expect(form.batteryTemperatureDegreesC).toBe(defaults.batteryTemperatureDegreesC);
    expect(form.designMarginPercent).toBe(defaults.designMarginPercent);
    expect(form.futureGrowthContingencyPercent).toBe(defaults.futureGrowthContingencyPercent);
    expect(form.deliveryLocationId).toBe(defaults.deliveryLocationId);
  });

  it("remains backward-compatible: a zero-arg call yields defaultFormState", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(new Response(JSON.stringify({ authenticated: false }), { status: 401 })),
      ),
    );
    const { result } = renderHook(() => useDcConfiguratorState());
    expect(result.current.form).toEqual(defaultFormState());
  });
});
