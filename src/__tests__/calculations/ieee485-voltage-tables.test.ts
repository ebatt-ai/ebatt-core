import { describe, it, expect, vi } from "vitest";

// `server/tables/battery-specs.ts` carries `import "server-only"`, which throws
// outside a react-server condition. MUST precede the import below.
// Precedent: src/__tests__/reports/ieee485-maxdod-convention.test.ts:24-27.
vi.mock("server-only", () => ({}));

import { CELL_VOLTAGES } from "@/lib/calculations/server/tables/battery-specs";
import type { IEEE485BatteryType } from "@/lib/calculations/shared/types";
import { CONSTRUCTION_VOLTAGES, DEFAULT_EODV_VPC, EODV_INPUT_BOUNDS, FLOAT_TEMPCO_V_PER_CELL_PER_C, LEAD_ACID_EODV_CLASSES, NOMINAL_CELL_VOLTAGE } from "@/lib/calculations/shared/voltage-tables";
import { EODV_POLICY, checkEodvForChemistry } from "@/lib/validation/rules/discharge-rules";

const BATTERY_TYPES: IEEE485BatteryType[] = ["vrla", "vla", "nicad", "lithium"];

describe("EBATT-441 voltage-tables — ADR-019's numbers as data", () => {
  // Case 1.
  it.each(BATTERY_TYPES)("%s: the default EODV lies inside its own input bounds", (t) => {
    const bounds = EODV_INPUT_BOUNDS[t];
    expect(DEFAULT_EODV_VPC[t]).toBeGreaterThanOrEqual(bounds.min);
    expect(DEFAULT_EODV_VPC[t]).toBeLessThanOrEqual(bounds.max);
  });

  // Case 2 — ADR-019 (a):51 "Default: 1.85 V/cell", the default this spec turns on.
  it("pins the lead-acid default at 1.85 V/cell", () => {
    expect(DEFAULT_EODV_VPC.vrla).toBe(1.85);
    expect(DEFAULT_EODV_VPC.vla).toBe(1.85);
  });

  // Case 2b - ADR-019 (a.5). The class SET is pinned, not just its members: a bare
  // "contains 1.80" would still pass if a later edit dropped 1.67 or 1.90.
  it("carries exactly the five adjudicated lead-acid duty classes, in ascending order", () => {
    const vpc = LEAD_ACID_EODV_CLASSES.map((c) => c.voltsPerCell);
    expect(vpc).toEqual([1.67, 1.75, 1.8, 1.85, 1.9]);
    // Only 1.67 is duration-bounded (ADR-019 (a): ">= 3 h"); (a.5) adds no constraint.
    expect(LEAD_ACID_EODV_CLASSES.filter((c) => c.maxDurationMinutes !== null).map((c) => c.voltsPerCell)).toEqual([1.67]);
    // The default must be a member of its own class set.
    expect(vpc).toContain(DEFAULT_EODV_VPC.vrla);
  });

  // Case 2c - ADR-019 (b.3). NiCd float is rate-keyed; no single point value is THE float.
  it("keys the NiCd float voltage to charge rate, both rows naming their class", () => {
    const nicad = CONSTRUCTION_VOLTAGES.filter((r) => r.appliesTo.includes("nicad"));
    expect(nicad).toHaveLength(2);
    expect(nicad.every((r) => /low rate|medium rate/.test(r.construction))).toBe(true);
    expect(new Set(nicad.map((r) => r.floatVpc))).toEqual(new Set([1.49, 1.43]));
  });

  // Case 9 — THE ANTI-DRIFT PIN vs the shipped EBATT-408 EODV_POLICY (discharge-rules.ts:42-47).
  // EBATT-408 exists BECAUSE three end-voltage tables were authored independently and disagreed;
  // this table is a fourth copy of those numbers, so the mirror is pinned rather than asserted in
  // a comment. Subsumes case 3's nicad.min pin. lithium is EXCLUDED and must be — EODV_POLICY
  // .LiFePO4 is a sentinel with no range, and case 4 asserts that divergence is deliberate.
  it.each([["vrla", "VRLA"], ["vla", "VLA"], ["nicad", "NiCd"]] as const)("%s mirrors EODV_POLICY.%s exactly", (t, cat) => {
    const policy = EODV_POLICY[cat];
    if (policy.kind !== "per-cell") throw new Error(`${cat} policy must stay per-cell`);
    expect(EODV_INPUT_BOUNDS[t]).toEqual({ min: policy.min, max: policy.max });
  });

  // Case 4 — THE DELIBERATE-DIVERGENCE GUARD. Do NOT "fix" this divergence.
  // ADR-019 (a.2):77-79 makes 2.80 V/cell the recommended LiFePO4 EODV, so the
  // CALCULATOR-INPUT table admits it. The CATALOGUE-INGEST policy still rejects
  // it, because this catalogue records no per-cell lithium end voltage at all
  // (sentinel 0 — discharge-rules.ts:52-58). The two answer different
  // questions, so they are allowed to disagree, and this test says so.
  it("admits LiFePO4 2.80 V/cell as a calculator input while ingest still rejects it", () => {
    expect(2.8).toBeGreaterThanOrEqual(EODV_INPUT_BOUNDS.lithium.min);
    expect(2.8).toBeLessThanOrEqual(EODV_INPUT_BOUNDS.lithium.max);
    expect(checkEodvForChemistry("LiFePO4", 2.8)).not.toBeNull();
  });

  // Case 5.
  it("applies every construction row to a real IEEE485BatteryType", () => {
    for (const row of CONSTRUCTION_VOLTAGES) {
      for (const t of row.appliesTo) expect(BATTERY_TYPES).toContain(t);
    }
  });

  // Case 6 — vrla has three constructions carrying three DISTINCT equalize
  // values (2.40, 2.35, none required). This is the machine-checked reason a
  // later sprint may not auto-select a construction for the operator.
  it("leaves the vrla equalize voltage genuinely ambiguous", () => {
    const vrla = CONSTRUCTION_VOLTAGES.filter((r) => r.appliesTo.includes("vrla"));
    expect(vrla).toHaveLength(3);
    expect(new Set(vrla.map((r) => r.equalizeVpc))).toEqual(new Set([2.4, 2.35, null]));
  });

  // Case 7 — ADR-019 (b.2):104-112, which states explicitly that implementers
  // should NOT correct this coefficient from the vendor table.
  it("pins the float temperature coefficient at -3 mV/cell/degC", () => {
    expect(FLOAT_TEMPCO_V_PER_CELL_PER_C).toBe(-0.003);
  });

  // Case 8 — THE ANTI-DRIFT GUARD. NOMINAL_CELL_VOLTAGE is a deliberate mirror
  // of the server table (shared/ may not import server/), so this proves the
  // mirror cannot drift silently.
  it("mirrors the server CELL_VOLTAGES table exactly", () => {
    expect(NOMINAL_CELL_VOLTAGE).toEqual(CELL_VOLTAGES);
  });
});
