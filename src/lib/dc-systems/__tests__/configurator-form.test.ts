/**
 * EBATT-305 Sprint 1 — the six §5-Sprint-1 cases. Node env, pure module,
 * no mocks. Case 1 is the §8.A bridge (never cut, never weakened): it pins
 * the exact request bytes the Sprint 6 probe will POST.
 */
import { describe, expect, it } from "vitest";
import {
  buildCalculationInput,
  buildRecommendBody,
  defaultFormState,
  setContinuousRow,
  validateForm,
  type DcConfiguratorFormState,
} from "../configurator-form";

/** Golden-fixture-1 form state (108 V, −5 °C, DoD 75, 10/10/10, 5,000 W
 *  continuous 300 min + 8,000 W momentary 1 min, Sydney delivery). */
function goldenFormState(): DcConfiguratorFormState {
  return {
    loads: [
      { id: 1, isContinuous: true, powerWatts: 5000, durationMinutes: 300 },
      { id: 2, isContinuous: false, powerWatts: 8000, durationMinutes: 1 },
    ],
    nominalBatteryVoltage: 108,
    depthOfDischargePercent: 75,
    batteryTemperatureDegreesC: -5,
    futureGrowthContingencyPercent: 10,
    designMarginPercent: 10,
    rechargeRatePercent: 10,
    deliveryLocationId: "au-sydney",
  };
}

/** CALCULATION_BODY byte-verbatim from scripts/verify-dc-recommend-runtime.ts
 *  L38–49 — the probe convention forbids src/ imports, so the Sprint 6 probe
 *  duplicates this literal; this test keeps the UI side in sync (plan R2). */
const PROBE_CALCULATION_BODY = {
  nominalBatteryVoltage: 108,
  futureGrowthContingencyPercent: 10,
  designMarginPercent: 10,
  batteryTemperatureDegreesC: -5,
  depthOfDischargePercent: 75,
  rechargeRatePercent: 10,
  loads: [
    { isContinuous: true, powerWatts: 5000, durationMinutes: 300 },
    { isContinuous: false, powerWatts: 8000, durationMinutes: 1 },
  ],
};

describe("configurator-form (EBATT-305 Sprint 1)", () => {
  it("case 1: buildRecommendBody pins the exact §8.A probe body (the bridge)", () => {
    expect(buildRecommendBody(goldenFormState())).toStrictEqual({
      calculation: PROBE_CALCULATION_BODY,
      landedCostCurrency: "USD",
      delivery: { latitudeDeg: -33.8688, longitudeDeg: 151.2093 },
      deliveryCountry: "AU",
    });
  });

  it("case 1b: nz-auckland → deliveryCountry NZ (EBATT-678 §4.7)", () => {
    expect(
      buildRecommendBody({ ...goldenFormState(), deliveryLocationId: "nz-auckland" }),
    ).toStrictEqual({
      calculation: PROBE_CALCULATION_BODY,
      landedCostCurrency: "USD",
      delivery: { latitudeDeg: -36.8485, longitudeDeg: 174.7633 },
      deliveryCountry: "NZ",
    });
  });

  it("case 2: no delivery location → body has NO delivery key (absent, not undefined)", () => {
    const body = buildRecommendBody({ ...goldenFormState(), deliveryLocationId: "" });
    expect(body).not.toBeNull();
    expect("delivery" in (body as object)).toBe(false);
    expect(Object.keys(body as object).sort()).toEqual(["calculation", "landedCostCurrency"]);
  });

  it("case 3: an empty field → buildCalculationInput null; validateForm names it in the right bucket", () => {
    const state = goldenFormState();
    state.loads[1] = { ...state.loads[1], durationMinutes: "" };
    expect(buildCalculationInput(state)).toBeNull();
    const v = validateForm(state);
    expect(v.valid).toBe(false);
    expect(v.loadErrors[2]).toMatch(/duration/i);

    const envState = { ...goldenFormState(), designMarginPercent: "" as const };
    expect(buildCalculationInput(envState)).toBeNull();
    const ev = validateForm(envState);
    expect(ev.valid).toBe(false);
    expect(ev.envErrors.designMarginPercent).toBeTruthy();
  });

  it("case 4: two continuous rows → formError; setContinuousRow yields exactly one", () => {
    const state = goldenFormState();
    state.loads = state.loads.map((r) => ({ ...r, isContinuous: true }));
    const v = validateForm(state);
    expect(v.valid).toBe(false);
    expect(v.formError).toContain("one continuous");

    const rows = [
      { id: 1, isContinuous: true, powerWatts: 100, durationMinutes: 5 },
      { id: 2, isContinuous: false, powerWatts: 200, durationMinutes: 5 },
      { id: 3, isContinuous: false, powerWatts: 300, durationMinutes: 5 },
    ];
    const next = setContinuousRow(rows, 3);
    expect(next.filter((r) => r.isContinuous).map((r) => r.id)).toEqual([3]);
  });

  it("case 5: non-tabulated temperature 22 → envErrors.batteryTemperatureDegreesC", () => {
    const v = validateForm({ ...goldenFormState(), batteryTemperatureDegreesC: 22 });
    expect(v.valid).toBe(false);
    expect(v.envErrors.batteryTemperatureDegreesC).toBe(
      "Temperature must be one of the tabulated values",
    );
  });

  it("case 6: defaultFormState → valid:false with ONLY the empty-load-row structural errors", () => {
    const state = defaultFormState();
    expect(state).toMatchObject({
      nominalBatteryVoltage: 48,
      depthOfDischargePercent: 85,
      batteryTemperatureDegreesC: 25,
      deliveryLocationId: "",
      loads: [{ id: 1, isContinuous: true, powerWatts: "", durationMinutes: "" }],
    });
    const v = validateForm(state);
    expect(v.valid).toBe(false);
    expect(Object.keys(v.loadErrors)).toEqual(["1"]);
    expect(v.envErrors).toEqual({});
    expect(v.formError).toBeNull();
  });
});
