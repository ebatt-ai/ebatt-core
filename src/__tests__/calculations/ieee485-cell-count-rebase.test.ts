/**
 * EBATT-441 Sprint 4 — the engine acts on the ADR-019 voltage window.
 *
 * Sprints 1–3 built the tables, the verdict function and the Zod boundary; the
 * four voltages were validated and then DROPPED. This suite pins the sprint that
 * makes them act, and its central claim is a NEGATIVE one:
 *
 *   RE-BASING `cellsInSeries` MUST NOT MOVE `requiredCellCapacity`.
 *
 * IEEE 485 §6.2.2 rule 1 answers "how many cells in series", which is a
 * PROCUREMENT number. §6.4.2's duty-cycle method answers "how many amp-hours per
 * cell", which is the SIZING number. The engine computes `requiredCellCapacity`
 * three lines above the block under test precisely so the re-base cannot reach
 * it. Case 3 is the assertion that keeps it that way: if `requiredCellCapacity`
 * ever moves for a voltage-window input, the block was placed too high and the
 * spec's central safety property is broken.
 *
 * The second claim is the gate. `hasAnyVoltageWindowInput` — not `!= null` on the
 * options object — is what keeps every pre-EBATT-441 request on the old path. The
 * route ALWAYS forwards an options object (with four `undefined`s and
 * `cableVoltageDrop: 0` for a legacy body), so an object-existence gate would put
 * the entire installed base on the new path and break the exact `warnings` /
 * `complianceNotes` pins in `ieee485-characterization.test.ts`. Case 2 sends
 * exactly what the route sends for a legacy body and demands byte-equality.
 *
 * Expected values are hand-derived from the shipped tables, never read back from
 * the engine (the unfalsifiable-fixture defect, EBATT-405).
 */
import { describe, it, expect, vi } from "vitest";

// The engine carries `import 'server-only'`, which throws outside a
// react-server condition. MUST precede the engine import.
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import type { IEEE485Result, LoadStep } from "@/lib/calculations/shared/types";
import type { RawVoltageWindowFields } from "@/lib/calculations/shared/voltage-window-inputs";

const SYSTEM_VOLTAGE = 48;
const BATTERY_TYPE = "vrla";
const TEMPERATURE_C = 25;
const DESIGN_MARGIN = 1.15;

/** The pinned production case: 500 W continuous over 8 h on a 48 V VRLA bank.
 *  `power` is KILOWATTS — a 500 W load is `0.5`. Writing `power: 500` asks for
 *  500 kW and sizes the bank 1000×. */
const PRODUCTION_LOAD: LoadStep = {
  id: 1,
  type: "dc",
  power: 0.5,
  current: 10.416667,
  startTime: 0,
  endTime: 480,
  duration: 480,
  powerFactor: 1,
  inverterEfficiency: 1,
  description: "Continuous load (full autonomy)",
};

/** `ieee485-characterization.test.ts` owns these two numbers. They are repeated
 *  here as the values this sprint must NOT move, not re-derived. */
const PINNED_CAPACITY_AH = 120;
const PINNED_CELLS_NOMINAL = 24; // ceil(48 / CELL_VOLTAGES.vrla 2.0)

/** The arity-3 array the no-inputs case emits at 25 °C. Pinned verbatim by
 *  `ieee485-characterization.test.ts`; repeated so an APPEND here is visible as
 *  a prefix match rather than as a length change. */
const BASE_COMPLIANCE_NOTES = [
  "Method: IEEE Std 485-2020 §6 duty-cycle method.",
  "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3; values from the generic per-chemistry table, whose source is not recorded (VRLA).",
  "Design margin of 15% applied per §6.3.3.",
];

function size(
  voltageInputs?: RawVoltageWindowFields,
  temperature: number = TEMPERATURE_C,
  loads: LoadStep[] = [PRODUCTION_LOAD],
): IEEE485Result {
  const r = calculateIEEE485BatterySize(
    loads,
    BATTERY_TYPE,
    temperature,
    DESIGN_MARGIN,
    SYSTEM_VOLTAGE,
    undefined, // agingFactorOverride — #638, not this sprint's parameter
    voltageInputs,
  );
  expect(r, "engine returned null for a valid duty cycle").not.toBeNull();
  return r!;
}

/** A decreasing profile, ADR-015 row D1: 4.8 kW/1 min → 2.4 kW/479 min. */
function step(id: number, powerKw: number, startTime: number, endTime: number): LoadStep {
  return {
    id,
    type: "dc",
    power: powerKw,
    current: (powerKw * 1000) / SYSTEM_VOLTAGE, // display-only; engine recomputes
    startTime,
    endTime,
    duration: endTime - startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `${powerKw} kW [${startTime},${endTime}]`,
  };
}

describe("EBATT-441 — the voltage window does not move the sized capacity", () => {
  // ------------------------------------------------------------------ 1 ---
  it("1 — with no voltage inputs, every pinned number is exactly what it was before EBATT-441", () => {
    const r = size();

    expect(r.requiredCellCapacity).toBe(PINNED_CAPACITY_AH);
    expect(r.cellsInSeries).toBe(PINNED_CELLS_NOMINAL);
    // The key is EMITTED (`Object.keys` sees it — that is what
    // `ieee485-characterization.test.ts`'s 24-key pin asserts) and its value is
    // `null`. The declaration being optional does not make the key absent.
    expect(r.voltageWindow).toBeNull();
    expect(r).toHaveProperty("voltageWindow");
    expect(r.warnings).toEqual([]);
    expect(r.complianceNotes).toEqual(BASE_COMPLIANCE_NOTES);
  });

  // ------------------------------------------------------------------ 2 ---
  describe("2 — the gate is 'some voltage is set', not 'the options object exists'", () => {
    const legacy = size();

    /**
     * EXACTLY what `route.ts` forwards for a request body carrying none of the
     * five fields: four `undefined`s, and `cableVoltageDrop: 0` because its Zod
     * field carries `.default(0)` and is therefore ALWAYS present after parsing.
     * If `hasAnyVoltageWindowInput` ever tested `cableVoltageDrop`, or if the
     * engine gated on `voltageInputs != null`, this case moves — and with it the
     * whole installed base.
     */
    const ROUTE_SHAPED_LEGACY: RawVoltageWindowFields = {
      endOfDischargeVoltage: undefined,
      equalizeVoltage: undefined,
      minOperatingVoltage: undefined,
      maxChargeVoltage: undefined,
      cableVoltageDrop: 0,
    };

    it.each([
      ["the route's legacy shape (four undefineds + cableVoltageDrop 0)", ROUTE_SHAPED_LEGACY],
      ["cableVoltageDrop alone", { cableVoltageDrop: 0 } as RawVoltageWindowFields],
      ["an empty object", {} as RawVoltageWindowFields],
    ])("%s produces a result deep-equal to the no-inputs run", (_label, inputs) => {
      expect(size(inputs)).toEqual(legacy);
    });
  });

  // ------------------------------------------------------------------ 3 ---
  it("3 — §6.2.2 rule 1 re-bases the cell count 24 → 23 and leaves the capacity at 120 Ah", () => {
    // floor(56 V / 2.40 V per cell) = 23. FLOOR, not ceil: a 24th cell would sit
    // at 57.6 V under equalize, above the operator's 56 V maximum.
    const r = size({ equalizeVoltage: 2.4, maxChargeVoltage: 56 });

    expect(r.cellsInSeries).toBe(23);
    expect(r.voltageWindow?.basis.kind).toBe("equalizing");
    expect(r.voltageWindow?.basis.cells).toBe(23);

    // THE SAFETY PROPERTY. A failure here means the re-base block was placed
    // ABOVE the `requiredCellCapacity` arithmetic rather than below it.
    expect(r.requiredCellCapacity).toBe(PINNED_CAPACITY_AH);
    expect(r.stringCapacity).toBe(PINNED_CAPACITY_AH);

    // Rule 1's own upper bound: 23 × 2.40 = 55.2 V ≤ 56 V.
    expect(r.voltageWindow?.upperBound?.satisfied).toBe(true);
    expect(r.voltageWindow?.upperBound?.stringVoltage).toBe(55.2);
    expect(r.voltageWindow?.upperBound?.limitVoltage).toBe(56);
  });

  // ------------------------------------------------------------------ 4 ---
  it("4 — nothing but cellsInSeries, voltageWindow and complianceNotes differs between cases 1 and 3", () => {
    const base = size();
    const rebased = size({ equalizeVoltage: 2.4, maxChargeVoltage: 56 });

    expect(rebased.uncorrectedCellSize).toBe(base.uncorrectedCellSize);
    expect(rebased.temperatureFactor).toBe(base.temperatureFactor);
    expect(rebased.agingFactor).toBe(base.agingFactor);
    expect(rebased.designMargin).toBe(base.designMargin);
    expect(rebased.worstCasePeriod).toBe(base.worstCasePeriod);
    expect(rebased.worstCaseKt).toBe(base.worstCaseKt);
    expect(rebased.worstCaseKtPeriod).toBe(base.worstCaseKtPeriod);
    expect(rebased.stringCapacity).toBe(base.stringCapacity);
    expect(rebased.maxCumulativeCellSize).toBe(base.maxCumulativeCellSize);
    expect(rebased.periods).toEqual(base.periods);
    expect(rebased.warnings).toEqual(base.warnings);

    // ASSERTED EXPLICITLY because it is the one field that LOOKS cell-count
    // derived and is not: `energyCapacity = (ceil(requiredCellCapacity) ×
    // systemVoltage) / 1000` (#709), which reads the system voltage, never
    // `cellsInSeries`. A future refactor that "helpfully" recomputes it from
    // cells × cell voltage would
    // silently drop it 1/24 on this case, and only this line would notice.
    expect(rebased.energyCapacity).toBe(base.energyCapacity);
    expect(rebased.energyCapacity).toBe(5.8); // #709: from the ceiled 120 Ah
  });

  // ------------------------------------------------------------------ 5 ---
  it("5 — a lower-bound breach is REPORTED in full and moves no number (journey B)", () => {
    // 24 nominal cells (no equalize/maxCharge supplied, so rule 1 cannot apply)
    // at 1.75 V/cell bottom out at 42.0 V, 1.2 V under the 43.2 V minimum.
    const r = size({ endOfDischargeVoltage: 1.75, minOperatingVoltage: 43.2 });

    expect(r.voltageWindow?.lowerBound?.satisfied).toBe(false);
    expect(r.voltageWindow?.lowerBound?.stringVoltage).toBe(42.0);
    expect(r.voltageWindow?.lowerBound?.limitVoltage).toBe(43.2);
    expect(r.voltageWindow?.lowerBound?.marginVolts).toBe(-1.2);

    // Nothing is clamped and nothing is corrected.
    expect(r.cellsInSeries).toBe(PINNED_CELLS_NOMINAL);
    expect(r.requiredCellCapacity).toBe(PINNED_CAPACITY_AH);

    // WHERE THE BREACH SURFACES, exactly. The Sprint 4 plan's case 5 predicted a
    // top-level WARNING; the shipped `evaluateVoltageWindow` (Sprint 2) does not
    // emit one for a bound breach — its `warnings` array carries ONLY the ADR-019
    // (d) middle-tier atypical-EODV flag, and 1.75 V/cell IS one of the four
    // adjudicated duty classes. The breach reaches the caller through
    // `voltageWindow.lowerBound` (asserted above) and through the rule-3 note
    // appended to `complianceNotes` (asserted below). Recorded here so the
    // divergence from the plan is a documented reading of the shipped code, not
    // an unnoticed gap. Sprint 5's UI is what renders it to the engineer.
    expect(r.warnings).toEqual([]);
    expect(r.complianceNotes.slice(0, 3)).toEqual(BASE_COMPLIANCE_NOTES);
    expect(r.complianceNotes.length).toBeGreaterThan(3);
    const appended = r.complianceNotes.slice(3).join(" | ");
    expect(appended).toContain("NOT IEEE 485 6.2.2 rule 1"); // nominal-fallback disclosure
    expect(appended).toContain("Cable voltage drop is 0 V"); // NOT MODELLED, not measured
    expect(appended).toContain("42 V, under the 43.2 V minimum battery voltage");
  });

  // ------------------------------------------------------------------ 6 ---
  it("6 — rule 3 REPORTS a corrected cell count and the engine never applies it (ADR-019 (d))", () => {
    const r = size({ endOfDischargeVoltage: 1.75, minOperatingVoltage: 43.2 });

    // ceil(43.2 / 1.75) = 25. The count must RISE to clear the lower bound —
    // reducing it to 23 gives 40.25 V, further below the limit.
    expect(r.voltageWindow?.suggestedCellCount).toBe(25);
    // And the shipped result still says 24. Silent correction is forbidden.
    expect(r.cellsInSeries).toBe(PINNED_CELLS_NOMINAL);
    expect(r.cellsInSeries).not.toBe(r.voltageWindow?.suggestedCellCount);
  });

  // ------------------------------------------------------------------ 7 ---
  it("7 — the verdict APPENDS to warnings and complianceNotes; the engine's own entries keep their leading positions", () => {
    // −10 °C makes the engine emit warnings of its own (sub-zero derating, and
    // — EBATT-461 Sprint 3 — the below-4.4 °C disclosure). 1.95 V/cell is inside
    // vrla's 1.60–2.00 admissible range but matches none of the five ADR-019 (a)
    // + (a.5) duty classes, so the verdict emits a middle-tier warning. Both sides
    // are therefore non-empty, which is the only configuration in which "append"
    // and "replace" are distinguishable.
    //
    // This probe was 1.80 until ADR-019 addendum (a.5) made 1.80 a duty class, at
    // which point the warning vanished and this test failed. 1.95 restores the
    // property the test needs; 24 x 1.95 = 46.8 >= 43.2 keeps the lower bound
    // satisfied, so no rule-3 suggestion note is added either.
    const without = size(undefined, -10);
    const with_ = size({ endOfDischargeVoltage: 1.95, minOperatingVoltage: 43.2 }, -10);

    expect(without.warnings.length).toBeGreaterThan(0);
    expect(with_.warnings.length).toBeGreaterThan(without.warnings.length);
    // PREFIX equality, in order — not `arrayContaining`, which would pass on a
    // reordering. Ordering is load-bearing (SPEC §7.4).
    expect(with_.warnings.slice(0, without.warnings.length)).toEqual(without.warnings);
    expect(with_.warnings.slice(without.warnings.length).join(" | ")).toContain(
      "not one of the five IEEE 485 duty classes",
    );

    // EBATT-461 Sprint 3 / ADR-018 (k): was 4 (3 base + the §6.3.2 temperature
    // note). −10 °C is BELOW the coldest IEEE 485-2020 Table 1 row (4.4 °C), so
    // the factor is a clamp rather than a value from the standard and the
    // "applied per §6.3.2" note is deliberately suppressed — attributing the
    // clamped 1.300 to that clause would be a claim the standard does not make.
    // The disclosure moved to the warnings channel, asserted above. The
    // APPEND-not-replace property this test exists for is unchanged; only the
    // arity moved. Expires with EBATT-461 / ADR-017 (h.1).
    expect(without.complianceNotes).toHaveLength(3); // 3 base, temperature note suppressed below 4.4 °C
    expect(with_.complianceNotes.length).toBeGreaterThan(without.complianceNotes.length);
    expect(with_.complianceNotes.slice(0, without.complianceNotes.length)).toEqual(
      without.complianceNotes,
    );
  });

  // ------------------------------------------------------------------ 8 ---
  it("8 — the voltage window does not disturb ADR-015's section walk on a decreasing duty cycle (D1)", () => {
    const D1 = [step(1, 4.8, 0, 1), step(2, 2.4, 1, 480)];
    const without = size(undefined, TEMPERATURE_C, D1);
    const with_ = size({ equalizeVoltage: 2.4, maxChargeVoltage: 56 }, TEMPERATURE_C, D1);

    // 576 Ah is ADR-015's D1 row (EBATT-448: 577 -> 576), pinned by
    // ieee485-duty-cycle-shapes.test.ts.
    expect(without.requiredCellCapacity).toBe(576);
    expect(with_.requiredCellCapacity).toBe(576);
    expect(with_.worstCasePeriod).toBe(without.worstCasePeriod);
    expect(with_.periods).toEqual(without.periods);
    // …and the cell count still re-bases, so this case is not vacuous.
    expect(with_.cellsInSeries).toBe(23);
    expect(without.cellsInSeries).toBe(PINNED_CELLS_NOMINAL);
  });

  // ------------------------------------------------------------------ 9 ---
  it("9 — the omitted EODV resolves through the SHARED default, not an engine-local one", () => {
    // No `endOfDischargeVoltage` supplied. `buildVoltageWindowInputs` resolves it
    // via `resolveEndOfDischargeVoltage` → `DEFAULT_EODV_VPC.vrla` = 1.85, the
    // same table the Zod boundary validates against. 24 × 1.85 = 44.4 V.
    //
    // THE NUMBER IS THE ASSERTION, not the call. If the engine ever re-derived
    // its own default — 1.75, say — this reads 42.0 and fails, which is the
    // schema/engine drift Sprint 3 named as its blocking risk R3: the boundary
    // would admit one voltage while the engine reported on another.
    const r = size({ minOperatingVoltage: 43.2 });

    expect(r.voltageWindow?.lowerBound?.stringVoltage).toBe(44.4);
    expect(r.voltageWindow?.lowerBound?.limitVoltage).toBe(43.2);
    expect(r.voltageWindow?.lowerBound?.satisfied).toBe(true);
    expect(r.voltageWindow?.lowerBound?.marginVolts).toBe(1.2);
  });
});
