/**
 * EBATT-444 Sprint 1 — DR-MON-002, monotonicity on the END-VOLTAGE axis.
 *
 * Every figure in the defective fixture is transcribed from
 * `docs/references/BATTERY-VOLTAGE-EVIDENCE-2026-08-25.md` §5, not invented.
 * The doc publishes a full 12-point series for 1.75 and 1.67 VPC but ONLY the
 * 5-minute figure for 1.70 and 1.65, and this fixture reflects exactly that.
 */
import { describe, it, expect } from "vitest";
import { DISCHARGE_RULES } from "@/lib/validation/rules/discharge-rules";
import type { ValidationIssue, ValidationRule } from "@/lib/validation/types";

function ruleById(id: string): ValidationRule {
  const rule = DISCHARGE_RULES.find((r) => r.id === id);
  if (!rule) throw new Error(`${id} is not registered in DISCHARGE_RULES`);
  return rule;
}

/** Both rules under test are synchronous — cast, as validation-rules.test.ts does. */
function run(rule: ValidationRule, data: Record<string, unknown>[]): ValidationIssue[] {
  return rule.validate(data) as ValidationIssue[];
}

const DR_MON_002 = ruleById("DR-MON-002");
const DR_MON_001 = ruleById("DR-MON-001");

/** Evidence doc §5: durations 5/10/15/30 min then 1,2,3,4,5,6,8,10 h. */
const OPZS_DURATIONS = [5, 10, 15, 30, 60, 120, 180, 240, 300, 360, 480, 600];

/** Evidence doc §5: the 1.75 VPC series — and, byte-for-byte, the 1.67 one. */
const OPZS_175_AMPS = [
  65.0, 56.0, 48.0, 36.0, 26.5, 18.4, 14.0, 11.6, 9.8, 8.6, 7.2, 6.2,
];

function row(
  modelName: string,
  endVoltageVpc: number,
  durationMinutes: number,
  amps: number,
): Record<string, unknown> {
  return {
    model_name: modelName,
    chemistry: "VLA",
    end_voltage_vpc: endVoltageVpc,
    duration_minutes: durationMinutes,
    amps,
  };
}

/**
 * The measured defect. The 1.67 column is a copy of the 1.75 column, so at
 * 5 min the series reads 1.75 -> 65.0, 1.70 -> 80.0, 1.67 -> 65.0, 1.65 -> 83.0.
 */
function defectiveOpzsRows(): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  for (const evpc of [1.75, 1.67]) {
    OPZS_DURATIONS.forEach((duration, i) => {
      rows.push(row("12TS01050", evpc, duration, OPZS_175_AMPS[i]));
    });
  }
  rows.push(row("12TS01050", 1.7, 5, 80.0));
  rows.push(row("12TS01050", 1.65, 5, 83.0));
  return rows;
}

/**
 * THE FALSIFIER's fixture. Amps rise strictly as end voltage falls and fall
 * strictly as duration rises, and all three columns are distinct, so neither
 * sub-check may fire. Deliberately clean against every other discharge rule too
 * (durations inside DR-DUR-001's 1-480, end voltages inside VLA's 1.60-2.00,
 * delivered Ah rising so DR-SYN-001 reads it as measured).
 */
function wellFormedRows(): Record<string, unknown>[] {
  const byVoltage: Record<number, number[]> = {
    1.75: [60.0, 50.0, 25.0],
    1.7: [64.0, 53.0, 26.5],
    1.65: [68.0, 56.0, 28.0],
  };
  const durations = [5, 10, 30];
  const rows: Record<string, unknown>[] = [];
  for (const [evpc, amps] of Object.entries(byVoltage)) {
    durations.forEach((duration, i) => {
      rows.push(row("WELLFORMED-100", Number(evpc), duration, amps[i]));
    });
  }
  return rows;
}

describe("DR-MON-002 — cross-end-voltage monotonicity (EBATT-444)", () => {
  it("is registered with severity error", () => {
    expect(DR_MON_002.severity).toBe("error");
    expect(DR_MON_002.category).toBe("discharge_rate");
  });

  // Case 1 — the reproduction.
  it("raises an error naming the model, the duration and both end voltages", () => {
    const issues = run(DR_MON_002, defectiveOpzsRows());
    const atFiveMinutes = issues.filter((i) =>
      i.message.includes("at 5min"),
    );

    expect(atFiveMinutes.length).toBeGreaterThanOrEqual(1);
    const message = atFiveMinutes[0].message;
    expect(message).toContain("12TS01050");
    expect(message).toContain("5min");
    expect(message).toContain("1.67V/cell");
    expect(message).toContain("1.70V/cell");
    expect(atFiveMinutes[0].severity).toBe("error");
    expect(atFiveMinutes[0].row).toBeGreaterThan(0);
  });

  // Case 2 — the duplicate sub-check names the fault, not just a symptom.
  it("separately reports that the 1.67 and 1.75 series are identical", () => {
    const issues = run(DR_MON_002, defectiveOpzsRows());
    const duplicate = issues.filter((i) =>
      i.message.includes("Duplicated end-voltage column"),
    );

    expect(duplicate).toHaveLength(1);
    expect(duplicate[0].message).toContain("12TS01050");
    expect(duplicate[0].message).toContain("1.67V/cell");
    expect(duplicate[0].message).toContain("1.75V/cell");
    expect(duplicate[0].message).toContain(
      `all ${OPZS_DURATIONS.length} shared durations`,
    );
  });

  // Case 3 — THE FALSIFIER. Without this a rule that flagged everything would
  // pass cases 1 and 2. Do not weaken it.
  it("produces zero issues on a well-formed fixture", () => {
    expect(run(DR_MON_002, wellFormedRows())).toEqual([]);
  });

  // Case 4 — nothing to compare against.
  it("produces zero issues when only one end voltage is present", () => {
    const rows = OPZS_DURATIONS.map((duration, i) =>
      row("12TS01050", 1.75, duration, OPZS_175_AMPS[i]),
    );
    expect(run(DR_MON_002, rows)).toEqual([]);
  });

  // Case 5 — the missing-field guard, copied verbatim from DR-MON-001.
  it("skips rows with a missing field rather than throwing", () => {
    const rows: Record<string, unknown>[] = [
      { model_name: "12TS01050", end_voltage_vpc: 1.75, duration_minutes: 5 },
      { model_name: "12TS01050", end_voltage_vpc: 1.67, amps: 65.0 },
      { model_name: "", end_voltage_vpc: 1.65, duration_minutes: 5, amps: 83.0 },
      { end_voltage_vpc: 1.7, duration_minutes: 5, amps: 80.0 },
      row("12TS01050", 1.65, 5, 83.0),
    ];
    expect(() => run(DR_MON_002, rows)).not.toThrow();
    expect(run(DR_MON_002, rows)).toEqual([]);
  });

  // Case 6 — pins the spec's central finding: the duration-axis rule is blind
  // to this defect, so case 1 cannot start passing for the wrong reason.
  it("DR-MON-001 still passes the same defective fixture", () => {
    expect(run(DR_MON_001, defectiveOpzsRows())).toEqual([]);
  });
});
