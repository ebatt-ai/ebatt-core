import { describe, it, expect } from "vitest";

import type { VoltageWindowInputs } from "@/lib/calculations/shared/voltage-window";
import {
  checkLowerBound,
  checkUpperBound,
  checkVoltageInputsAdmissible,
  deriveCellCount,
  evaluateVoltageWindow,
} from "@/lib/calculations/shared/voltage-window";
import { isTypicalLeadAcidEodv } from "@/lib/calculations/shared/voltage-tables";

/** 48 V VRLA, 30 min, EODV 1.75 (ADR-019 (a) "standby DC"). ceil(48/2.0) = 24 cells. */
const BASE: VoltageWindowInputs = {
  batteryType: "vrla",
  systemVoltage: 48,
  totalDurationMinutes: 30,
  endOfDischargeVoltage: 1.75,
};
const inp = (o: Partial<VoltageWindowInputs> = {}): VoltageWindowInputs => ({ ...BASE, ...o });

/** ADR-017 (i.3)'s worked example: 24 cells, 1.75 V/cell, V_load_min 43.2. */
const WORKED = inp({ minOperatingVoltage: 43.2 });

describe("EBATT-441 voltage-window - IEEE 485 6.2.2 as pure functions", () => {
  // Case 1 + 2 - rule 1 FLOORS: 56/2.40 = 23.33 -> 23, because 24 x 2.40 = 57.6 > 56.
  it("derives the cell count by flooring maxChargeVoltage / equalizeVoltage", () => {
    const basis = deriveCellCount(inp({ maxChargeVoltage: 56, equalizeVoltage: 2.4 }));
    expect(basis).toMatchObject({ kind: "equalizing", cells: 23, maxChargeVoltage: 56, equalizeVoltage: 2.4 });
    expect(23 * 2.4).toBeLessThanOrEqual(56);
    expect(24 * 2.4).toBeGreaterThan(56);
  });

  // Cases 3 + 4 - the fallback fires when EITHER input is absent, in both directions, and
  // reproduces engine-ieee485.ts:412-413's ceil(systemVoltage / nominal) exactly.
  it.each([
    ["both omitted", {}],
    ["only maxChargeVoltage", { maxChargeVoltage: 56 }],
    ["only equalizeVoltage", { equalizeVoltage: 2.4 }],
  ])("falls back to the nominal division when %s, and says so", (_label, patch) => {
    const basis = deriveCellCount(inp(patch));
    expect(basis.kind).toBe("nominal");
    expect(basis.cells).toBe(24); // ceil(48 / 2.0)
    if (basis.kind !== "nominal") throw new Error("unreachable");
    expect(basis.reason.length).toBeGreaterThan(0);
  });

  // Cases 5 + 6 - rule 2, without and with the cable term (IEEE485-SOURCES.md:91-92).
  it("computes the minimum cell voltage from the minimum battery voltage", () => {
    expect(evaluateVoltageWindow(WORKED).minimumCellVoltage).toBe(1.8); // 43.2 / 24
    expect(evaluateVoltageWindow(inp({ minOperatingVoltage: 43.2, cableVoltageDrop: 1.2 })).minimumCellVoltage)
      .toBe(1.85); // (43.2 + 1.2) / 24
  });

  // Case 7 - ADR-019 (c)'s lower bound on ADR-017 (i.3)'s worked example.
  it("reports the lower-bound breach with a signed margin", () => {
    expect(evaluateVoltageWindow(WORKED).lowerBound).toMatchObject({
      satisfied: false,
      stringVoltage: 42, // 24 x 1.75
      limitVoltage: 43.2,
      marginVolts: -1.2, // raw IEEE-754 gives -1.2000000000000028
    });
  });

  // Case 8 - the upper bound, reached with an EXTERNAL cell count. evaluateVoltageWindow
  // cannot produce this state: 2.40 and 56 yield 23 cells, not 24.
  it("reports the upper-bound breach for an externally supplied cell count", () => {
    expect(checkUpperBound(24, 2.4, 56)).toMatchObject({ satisfied: false, stringVoltage: 57.6, limitVoltage: 56 });
  });

  // Case 9 - ADR-019:129-130: the bounds are mandatory, not alternatives. Exactly one fails.
  it("checks the two bounds independently", () => {
    expect(checkUpperBound(24, 2.4, 56).satisfied).toBe(false);
    expect(checkLowerBound(24, 1.85, 43.2).satisfied).toBe(true); // 44.4 >= 43.2
  });

  // The TAUTOLOGY PIN for case 8's routing. Under rule 1 the upper bound holds by
  // construction; this is what flooring buys. A later "fix" from floor to ceil breaks it.
  it("never breaches the upper bound on a count it derived itself", () => {
    for (const max of [48, 52, 56, 57.6, 60]) {
      expect(evaluateVoltageWindow(inp({ maxChargeVoltage: max, equalizeVoltage: 2.4 })).upperBound?.satisfied).toBe(true);
    }
  });

  // Case 10 - rule 3 REPORTS, never applies (SPEC 2.3). Direction corrected: a lower-bound
  // breach is fixed by MORE cells, ceil(43.2/1.75) = 25. Reducing to 23 gives 40.25 V, worse.
  it("suggests a cell count without moving the derived one", () => {
    const v = evaluateVoltageWindow(WORKED);
    expect(v.suggestedCellCount).toBe(25);
    expect(v.basis.cells).toBe(24);
    expect(v.notes.some((n) => n.includes("RISE"))).toBe(true);
  });

  // Case 11 - ADR-019 (a):46, the 1.67-at->=3h bar, enforced from the class row's own bound.
  it("rejects a short-discharge EODV at a long run-time and admits it at a short one", () => {
    expect(checkVoltageInputsAdmissible(inp({ endOfDischargeVoltage: 1.67, totalDurationMinutes: 480 }))).toHaveLength(1);
    expect(checkVoltageInputsAdmissible(inp({ endOfDischargeVoltage: 1.67, totalDurationMinutes: 30 }))).toEqual([]);
  });

  // Case 11b - THE BOUNDARY. ADR-019:46 reads "must not be offered for run-times >= 3 h", so
  // EXACTLY 180 min must REJECT. Case 11's 480 and 30 straddle the bound and pass under either
  // operator, which is how `>` survived Sprint 2; these two assertions do not.
  it("rejects the short-discharge EODV AT exactly its bound and admits it one minute below", () => {
    expect(checkVoltageInputsAdmissible(inp({ endOfDischargeVoltage: 1.67, totalDurationMinutes: 180 }))).toHaveLength(1);
    expect(checkVoltageInputsAdmissible(inp({ endOfDischargeVoltage: 1.67, totalDurationMinutes: 179 }))).toEqual([]);
  });

  // Case 12 - ADR-019 (d):145-147, the hard-reject tier. Each message states range and reason.
  it.each([
    ["an equalize voltage below float", { equalizeVoltage: 2.0 }],
    ["an EODV under the chemistry bound", { endOfDischargeVoltage: 1.5 }],
    ["an EODV over the chemistry bound", { endOfDischargeVoltage: 2.1 }],
    ["a max charge voltage below equalize", { maxChargeVoltage: 50, equalizeVoltage: 60 }],
    ["a non-positive duration", { totalDurationMinutes: 0 }],
  ])("hard-rejects %s", (_label, patch) => {
    const errors = checkVoltageInputsAdmissible(inp(patch));
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].length).toBeGreaterThan(40);
  });

  // Case 13 - never throws, never mutates, over every shape used above.
  it("never throws and never mutates its input", () => {
    const cases = [
      inp(),
      WORKED,
      inp({ maxChargeVoltage: 56, equalizeVoltage: 2.4, minOperatingVoltage: 43.2, cableVoltageDrop: 1.2 }),
      inp({ endOfDischargeVoltage: 1.6 }),
      inp({ batteryType: "nicad", endOfDischargeVoltage: 1.0, systemVoltage: 24 }),
    ];
    for (const c of cases) {
      const before = structuredClone(c);
      expect(() => evaluateVoltageWindow(c)).not.toThrow();
      expect(() => checkVoltageInputsAdmissible(c)).not.toThrow();
      expect(c).toEqual(before);
    }
  });

  // Cases 14 + 15 - ADR-019 (d)'s middle tier AND its falsifier in one table. 1.60 and 1.95
  // are inside EODV_INPUT_BOUNDS (so NOT hard rejects) but match no adjudicated duty class;
  // the four adjudicated classes must stay silent, or a check that warns on everything passes.
  it.each([
    [1.6, true],
    [1.95, true],
    [1.67, false],
    [1.75, false],
    // ADR-019 (a.5). Without this leg the fifth class ships untested: no other shipped test
    // asserts 1.80 is TYPICAL, so a revert of the class row would go unnoticed here.
    [1.8, false],
    [1.85, false],
    [1.9, false],
  ])("warns NOT FINAL for %s V/cell: %s", (vpc, warned) => {
    expect(checkVoltageInputsAdmissible(inp({ endOfDischargeVoltage: vpc }))).toEqual([]);
    const warnings = evaluateVoltageWindow(inp({ endOfDischargeVoltage: vpc })).warnings;
    const notFinal = warnings.filter((w) => w.includes("NOT FINAL"));
    expect(notFinal).toHaveLength(warned ? 1 : 0);
    if (warned) expect(notFinal[0]).toContain(vpc.toFixed(2));
  });

  // Case 16 - chemistries with no duty-class table are governed by the bounds alone.
  it.each([
    ["nicad", 1.0, 24],
    ["lithium", 2.8, 48],
  ] as const)("never warns on %s at %s V/cell", (batteryType, vpc, systemVoltage) => {
    expect(isTypicalLeadAcidEodv(batteryType, vpc)).toBe(true);
    expect(evaluateVoltageWindow(inp({ batteryType, endOfDischargeVoltage: vpc, systemVoltage })).warnings).toEqual([]);
  });

  // G1 - THE FLOAT-POINT GUARD. 65.8/2.35 === 27.999999999999996 in IEEE-754 (VR AGM at
  // ADR-019 (b)'s 2.35 V/cell equalize), so a bare Math.floor returns 27 where 28 is
  // correct - a silently wrong procurement number.
  it("floors 65.8 / 2.35 to 28 cells, not 27", () => {
    expect(Math.floor(65.8 / 2.35)).toBe(27); // the trap this guard exists for
    expect(deriveCellCount(inp({ maxChargeVoltage: 65.8, equalizeVoltage: 2.35 })).cells).toBe(28);
  });

  // G4 - THE SAME GUARD ON RULE 3's FLOOR, which drifted from rule 1's and was unguarded.
  // 105.6 / 1.60 === 65.99999999999999, so a bare Math.floor suggests 65 cells where 66 is
  // correct (105.6 / 66 === 1.6 exactly, i.e. 66 cells sit ON the floor, not under it).
  // G3's sweep cannot catch this: it is pinned to required 43.2, and 43.2 / 1.6 === 27 exactly.
  it("floors 105.6 / 1.60 to 66 cells, not 65, in the rule-3 FALL branch", () => {
    expect(Math.floor(105.6 / 1.6)).toBe(65); // the trap this guard exists for
    const v = evaluateVoltageWindow(inp({ systemVoltage: 134, minOperatingVoltage: 105.6 }));
    expect(v.basis.cells).toBe(67); // ceil(134 / 2.0)
    expect(v.minimumCellVoltage).toBe(1.576); // under vrla's 1.60 floor, so the count must FALL
    expect(v.suggestedCellCount).toBe(66);
    expect(v.notes.some((n) => n.includes("FALL"))).toBe(true);
  });

  // G2 - THE SIGN CONVENTION, which the SPEC does not state: marginVolts is signed headroom
  // and NEGATIVE ALWAYS MEANS BREACH, on BOTH bounds. Case 7 pins only the lower one.
  it("gives marginVolts a negative sign on a breach of either bound", () => {
    expect(checkUpperBound(24, 2.4, 56).marginVolts).toBe(-1.6); // 56 - 57.6
    expect(checkUpperBound(23, 2.4, 56).marginVolts).toBe(0.8); // 56 - 55.2, headroom
    expect(checkLowerBound(24, 1.75, 43.2).marginVolts).toBe(-1.2);
    expect(checkLowerBound(24, 1.85, 43.2).marginVolts).toBe(1.2); // 44.4 - 43.2, headroom
  });

  // G3 - DISJOINTNESS. The two rule-3 branches point in opposite directions, so both firing
  // would be incoherent. Both would need floorMin > EODV, which the reject tier forbids.
  // Swept via systemVoltage, since ceil(2n / 2.0) = n cells.
  it("never fires both rule-3 branches for one input", () => {
    for (let cells = 20; cells <= 30; cells++) {
      const v = evaluateVoltageWindow(inp({ systemVoltage: cells * 2, minOperatingVoltage: 43.2 }));
      expect(v.basis.cells).toBe(cells);
      expect(v.notes.filter((n) => n.startsWith("Suggested cell count"))).toHaveLength(v.suggestedCellCount ? 1 : 0);
      // cells x 1.75 < 43.2 below 25 cells; 43.2 / cells < 1.60 (vrla floor) above 27.
      if (cells <= 24) expect(v.suggestedCellCount).toBe(25);
      else if (cells <= 27) expect(v.suggestedCellCount).toBeNull();
      else expect(v.suggestedCellCount).toBe(27); // floor(43.2 / 1.60)
    }
  });

  // ── EBATT-441 Sprint 6: the VoltageWindowEcho ────────────────────────────────
  // The verdict must SAY what it was computed from. Two of the five echoed values
  // are otherwise UNRECOVERABLE from the verdict (E2, E3), which is the whole case
  // for the field: the paid PDF must print the operator's numbers, not a
  // roundV'd back-derivation of them.

  // E1 - the full echo, as an EXACT shape. Field-by-field would pass while a sixth
  // field silently appeared or a name drifted.
  it("E1 - echoes every supplied voltage verbatim", () => {
    const v = evaluateVoltageWindow(
      inp({ equalizeVoltage: 2.4, minOperatingVoltage: 43.2, maxChargeVoltage: 56 }),
    );
    expect(v.inputs).toEqual({
      endOfDischargeVoltage: 1.75,
      equalizeVoltage: 2.4,
      minOperatingVoltage: 43.2,
      maxChargeVoltage: 56,
      cableVoltageDrop: 0,
    });
  });

  // E2 - THE FALSIFIER FOR THE BACK-DERIVATION. equalizeVoltage survives on `basis`
  // ONLY under kind "equalizing", which needs BOTH equalize and max-charge. Supply
  // equalize alone and the basis is "nominal", carrying no equalize voltage at all -
  // so without the echo this value is gone. This test is why the field exists.
  it("E2 - keeps equalizeVoltage when the basis is nominal and cannot carry it", () => {
    const v = evaluateVoltageWindow(inp({ equalizeVoltage: 2.4 }));
    expect(v.basis.kind).toBe("nominal");
    expect(v.basis).not.toHaveProperty("equalizeVoltage");
    expect(v.inputs.equalizeVoltage).toBe(2.4);
  });

  // E3 - the chemistry default resolved UPSTREAM (voltage-window-inputs.ts:53) is
  // echoed as the number it is, not as undefined. vrla's ADR-019 (a) default is 1.85.
  it("E3 - echoes the resolved EODV, including a chemistry default", () => {
    const v = evaluateVoltageWindow(
      inp({ endOfDischargeVoltage: 1.85, minOperatingVoltage: 43.2 }),
    );
    expect(v.inputs.endOfDischargeVoltage).toBe(1.85);
  });

  // E4 - the APPLIED cable term, i.e. the same `drop` rule 2 used, not a second read
  // of the input. Both directions: 0 is the NOT-MODELLED default, not an absence.
  it("E4 - echoes the applied cable voltage drop in both directions", () => {
    expect(
      evaluateVoltageWindow(inp({ minOperatingVoltage: 43.2, cableVoltageDrop: 1.2 })).inputs
        .cableVoltageDrop,
    ).toBe(1.2);
    expect(evaluateVoltageWindow(WORKED).inputs.cableVoltageDrop).toBe(0);
  });

  // E5 - the echo must not ALIAS the caller's input. All five fields are primitives
  // so aliasing is impossible in practice; pinned anyway, because the cheapest way
  // for a later author to "simplify" this is `inputs: i`, which would.
  it("E5 - the echo is a copy, not a view onto the caller's input", () => {
    const input = inp({ equalizeVoltage: 2.4, minOperatingVoltage: 43.2, maxChargeVoltage: 56 });
    const v = evaluateVoltageWindow(input);
    expect(v.inputs).not.toBe(input);
    input.equalizeVoltage = 2.6;
    expect(v.inputs.equalizeVoltage).toBe(2.4);
  });
});
