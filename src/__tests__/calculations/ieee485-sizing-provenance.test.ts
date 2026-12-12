/**
 * EBATT-456 (P24) Sprint 1 — unit suite for the inert sizing-provenance
 * label module. Nothing imports `sizing-provenance.ts` yet (Sprint 1 is
 * INERT by design), so this suite is the only consumer.
 *
 * Case 7 builds its needles by string concatenation so this test file
 * does not itself become a hit for either static inertness guard's
 * whole-file `.includes()` census — the escaping rule at
 * `ieee485-datasheet-inertness-guard.test.ts:24-33`.
 */
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ktBasisRowValue,
  resolveSizingProvenance,
  SIZING_PROVENANCE_COPY,
  type KtBasisProvenance,
  type SizingProvenance,
} from "../../lib/calculations/shared/sizing-provenance";
import type { IEEE485BatteryType, LoadStep } from "../../lib/calculations/shared/types";

// The engine carries `import "server-only"` (engine-ieee485.ts:13), which throws
// outside a react-server condition. MUST precede the engine import.
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "../../lib/calculations/server/engine-ieee485";
import type { EnvelopeClass } from "../../lib/calculations/server/tables/kt-class-envelope-resolve";
import type { ClassResolutionBasis } from "../../lib/calculations/shared/class-resolution";

const ALL_ARMS: SizingProvenance[] = [
  "datasheet-measured",
  "envelope-estimate",
  "catalogue-table",
  "out-of-scope-chemistry",
];
const TIERS = ["datasheet", "envelope", "table"] as const;

describe("EBATT-456 (P24) Sprint 1 — resolveSizingProvenance", () => {
  it("case 1 — vrla resolves each tier to its in-scope arm", () => {
    expect(resolveSizingProvenance("vrla", "datasheet")).toBe("datasheet-measured");
    expect(resolveSizingProvenance("vrla", "envelope")).toBe("envelope-estimate");
    expect(resolveSizingProvenance("vrla", "table")).toBe("catalogue-table");
  });

  it("case 2 — vla resolves each tier to the same three arms (ADR-016 (j.ii): vla is in scope)", () => {
    expect(resolveSizingProvenance("vla", "datasheet")).toBe("datasheet-measured");
    expect(resolveSizingProvenance("vla", "envelope")).toBe("envelope-estimate");
    expect(resolveSizingProvenance("vla", "table")).toBe("catalogue-table");
  });

  it("case 3 — nicad and lithium resolve out-of-scope-chemistry for all three tiers (chemistry tested first)", () => {
    const outOfScope: IEEE485BatteryType[] = ["nicad", "lithium"];
    for (const chemistry of outOfScope) {
      for (const tier of TIERS) {
        expect(resolveSizingProvenance(chemistry, tier)).toBe("out-of-scope-chemistry");
      }
    }
  });
});

describe("EBATT-456 (P24) Sprint 1 — SIZING_PROVENANCE_COPY", () => {
  it("case 4 — exactly one non-empty entry per arm", () => {
    expect(Object.keys(SIZING_PROVENANCE_COPY).sort()).toEqual([...ALL_ARMS].sort());
    for (const arm of ALL_ARMS) {
      expect(SIZING_PROVENANCE_COPY[arm].length).toBeGreaterThan(0);
    }
  });

  it("case 5 — only datasheet-measured's copy claims IEEE 485 sizing (ADR-016 (g.3))", () => {
    const needle = "IEEE 485" + " sizing";
    for (const arm of ALL_ARMS) {
      expect(SIZING_PROVENANCE_COPY[arm].includes(needle)).toBe(
        arm === "datasheet-measured",
      );
    }
  });

  it("case 6 — no copy string asserts the number is wrong (a coverage/method limit is not a calculation error)", () => {
    for (const arm of ALL_ARMS) {
      const copy = SIZING_PROVENANCE_COPY[arm].toLowerCase();
      expect(copy).not.toContain("incorrect");
      expect(copy).not.toContain("error in");
      expect(copy).not.toContain("wrong");
    }
  });
});

describe("EBATT-790 — ktBasisRowValue", () => {
  it("states each in-scope tier's exact short form", () => {
    expect(ktBasisRowValue("catalogue-table")).toBe(
      "Generic per-chemistry table (source not recorded)",
    );
    expect(ktBasisRowValue("envelope-estimate")).toBe(
      "Conservative class envelope over the catalogue's measured series",
    );
    expect(ktBasisRowValue("datasheet-measured")).toBe(
      "This product's own measured datasheet curve",
    );
  });

  it("prints Not recorded for an absent provenance, never a guessed source", () => {
    expect(ktBasisRowValue(undefined)).toBe("Not recorded");
  });

  it("returns four non-empty, pairwise distinct row values", () => {
    const tiers: KtBasisProvenance[] = [
      "catalogue-table",
      "envelope-estimate",
      "datasheet-measured",
    ];
    const values = [...tiers.map((tier) => ktBasisRowValue(tier)), ktBasisRowValue(undefined)];
    for (const value of values) expect(value.length).toBeGreaterThan(0);
    expect(new Set(values).size).toBe(4);
  });
});

describe("EBATT-456 (P24) Sprint 1 — census safety", () => {
  it("case 7 — the module's own source names neither rating-factor table module", () => {
    const src = readFileSync(
      join(process.cwd(), "src/lib/calculations/shared/sizing-provenance.ts"),
      "utf8",
    );
    expect(src.includes("kt-class" + "-envelope")).toBe(false);
    expect(src.includes("kt-" + "datasheet")).toBe(false);
  });
});

/**
 * EBATT-456 (P24) Sprint 2 — the engine derives `sizingProvenance` through
 * `sourceAt` (engine-ieee485.ts:689-691). Fixtures declared LOCALLY (plan §3.4).
 */
describe("EBATT-456 (P24) Sprint 2 — the engine emits sizingProvenance", () => {
  /** Single continuous load, mirroring `ieee485-characterization`'s production fixture. */
  function continuousLoad(durationMinutes: number): LoadStep {
    return {
      id: 1,
      type: "dc",
      power: 0.5,
      current: 10.416667,
      startTime: 0,
      endTime: durationMinutes,
      duration: durationMinutes,
      powerFactor: 1,
      inverterEfficiency: 1,
      description: `Continuous ${durationMinutes} min load`,
    };
  }

  function sizeContinuous(
    durationMinutes: number,
    batteryType: IEEE485BatteryType,
    cls?: EnvelopeClass,
    basis?: ClassResolutionBasis,
  ) {
    const r = calculateIEEE485BatterySize(
      [continuousLoad(durationMinutes)],
      batteryType,
      25,
      1.15,
      48,
      undefined,
      undefined,
      cls,
      basis,
    );
    expect(r, `engine returned null at ${durationMinutes} min`).not.toBeNull();
    return r!;
  }

  it("E1 — 480-min VRLA, no model/class/curve: catalogue-table, 120 Ah unchanged", () => {
    const r = sizeContinuous(480, "vrla");
    expect(r.sizingProvenance).toBe("catalogue-table");
    expect(r.requiredCellCapacity).toBe(120);
  });

  it("E2 — 30-min VRLA, no curve: envelope-estimate, sub-hour floor applied", () => {
    const r = sizeContinuous(30, "vrla");
    expect(r.sizingProvenance).toBe("envelope-estimate");
    expect(r.subHourFloorApplied).toBe(true);
  });

  it("E3 — 30-min VRLA with an explicit class ('ST', basis 'inferred'): still envelope-estimate", () => {
    const r = sizeContinuous(30, "vrla", "ST", "inferred");
    expect(r.sizingProvenance).toBe("envelope-estimate");
  });

  it("E4 — 480-min lithium and nicad: out-of-scope-chemistry", () => {
    for (const chemistry of ["lithium", "nicad"] as const) {
      const r = sizeContinuous(480, chemistry);
      expect(r.sizingProvenance).toBe("out-of-scope-chemistry");
    }
  });

  it("E5 — 480-min VRLA calling with only the 5 required args: sizingProvenance is present", () => {
    const r = calculateIEEE485BatterySize(
      [continuousLoad(480)],
      "vrla",
      25,
      1.15,
      48,
    );
    expect(r, "engine returned null").not.toBeNull();
    expect("sizingProvenance" in r!).toBe(true);
  });

  it("E6a — D1 [step(1,4.8,0,1), step(2,2.4,1,480)] VRLA: catalogue-table (count-vs-ordinal discriminator)", () => {
    // Pinned by `ieee485-duty-cycle-shapes.test.ts:144,149`: worstCasePeriod
    // (S*, the count) is 2 but worstCaseKtPeriod (the ordinal) is 1 — they DIFFER.
    const D1_LOADS: LoadStep[] = [
      {
        id: 1, type: "dc", power: 4.8, current: 100, startTime: 0, endTime: 1,
        duration: 1, powerFactor: 1, inverterEfficiency: 1,
        description: "4.8 kW [0,1]",
      },
      {
        id: 2, type: "dc", power: 2.4, current: 50, startTime: 1, endTime: 480,
        duration: 479, powerFactor: 1, inverterEfficiency: 1,
        description: "2.4 kW [1,480]",
      },
    ];
    const r = calculateIEEE485BatterySize(D1_LOADS, "vrla", 25, 1.15, 48);
    expect(r, "engine returned null").not.toBeNull();
    const result = r!;
    expect(result.worstCasePeriod).toBe(2);
    expect(result.worstCaseKtPeriod).toBe(1);
    expect(result.periods[0].ktFloorApplied).toBe(false);
    expect(result.periods[1].ktFloorApplied).toBe(true);
    expect(result.sizingProvenance).toBe("catalogue-table");
  });

  it("E6b — INCREASING [0.48 kW 0-30, 9.6 kW 30-480] VRLA: envelope-estimate (periods[0] discriminator)", () => {
    // Pinned by `ieee485-floor-notice-surface-guard.test.ts:494,498-499`:
    // governing period 2 floors (tier envelope) — a `periods[0]` shortcut fails.
    const INCREASING_LOADS: LoadStep[] = [
      {
        id: 1, type: "dc", power: 0.48, current: 10, startTime: 0, endTime: 30,
        duration: 30, powerFactor: 1, inverterEfficiency: 1,
        description: "0.48 kW [0,30]",
      },
      {
        id: 2, type: "dc", power: 9.6, current: 200, startTime: 30, endTime: 480,
        duration: 450, powerFactor: 1, inverterEfficiency: 1,
        description: "9.6 kW [30,480]",
      },
    ];
    const r = calculateIEEE485BatterySize(INCREASING_LOADS, "vrla", 25, 1.15, 48);
    expect(r, "engine returned null").not.toBeNull();
    const result = r!;
    expect(result.worstCasePeriod).toBe(2);
    expect(result.periods[0].ktFloorApplied).toBe(false);
    expect(result.periods[1].ktFloorApplied).toBe(true);
    expect(result.sizingProvenance).toBe("envelope-estimate");
  });
});
