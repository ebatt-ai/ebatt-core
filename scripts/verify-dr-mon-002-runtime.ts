/**
 * EBATT-444 §8.A runtime acceptance (Sprint 1) — DR-MON-002 on the real defect.
 *
 * This spec touches NO route, NO Worker surface and NO rendering path: it adds
 * a pure validation rule consumed by an admin-side importer. The honest runtime
 * gate is therefore the rule set itself, executed outside vitest's mocks, not
 * an HTTP probe against a route this spec never created. SPEC §8.A says so
 * explicitly — do NOT "upgrade" this to `npm run preview`, whose ~850 s
 * opennextjs-cloudflare build exceeds the dispatch window and has caused §8.A
 * to be skipped twice on this programme (#333).
 *
 * Runs the FULL DISCHARGE_RULES set (not DR-MON-002 in isolation) so a
 * regression in which the rule fails to reach the registered set is caught,
 * and asserts:
 *   (a) DR-MON-002 fires on the measured 12TS01050 defect,
 *   (b) it does so at severity "error",
 *   (c) the well-formed fixture yields ZERO issues from the whole set.
 *
 * Every figure is transcribed from
 * `docs/references/BATTERY-VOLTAGE-EVIDENCE-2026-08-25.md` §5. The doc
 * publishes a full 12-point series for 1.75 and 1.67 VPC but only the 5-minute
 * figure for 1.70 and 1.65; this fixture invents nothing beyond that.
 *
 * Pure in-process: no D1, no network, no build. Exits 1 on any failure.
 *
 * Run: npx tsx scripts/verify-dr-mon-002-runtime.ts
 */
import { DISCHARGE_RULES } from "../src/lib/validation/rules/discharge-rules";
import type { ValidationIssue } from "../src/lib/validation/types";

const OPZS_DURATIONS = [5, 10, 15, 30, 60, 120, 180, 240, 300, 360, 480, 600];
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

/** The measured defect: the 1.67 VPC column is a copy of the 1.75 VPC column. */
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

/** Amps rise strictly as end voltage falls; all three columns distinct. */
function wellFormedRows(): Record<string, unknown>[] {
  const byVoltage: Array<[number, number[]]> = [
    [1.75, [60.0, 50.0, 25.0]],
    [1.7, [64.0, 53.0, 26.5]],
    [1.65, [68.0, 56.0, 28.0]],
  ];
  const durations = [5, 10, 30];
  const rows: Record<string, unknown>[] = [];
  for (const [evpc, amps] of byVoltage) {
    durations.forEach((duration, i) => {
      rows.push(row("WELLFORMED-100", evpc, duration, amps[i]));
    });
  }
  return rows;
}

/** Every discharge rule is synchronous — cast, as validation-rules.test.ts does. */
function runAllRules(rows: Record<string, unknown>[]): ValidationIssue[] {
  return DISCHARGE_RULES.flatMap(
    (rule) => rule.validate(rows) as ValidationIssue[],
  );
}

const failures: string[] = [];

function check(label: string, condition: boolean, detail: string): void {
  if (condition) {
    console.log(`  PASS  RA-${label}`);
  } else {
    console.log(`  FAIL  RA-${label} — ${detail}`);
    failures.push(label);
  }
}

console.log("EBATT-444 §8.A — DR-MON-002 runtime acceptance\n");

const registered = DISCHARGE_RULES.some((r) => r.id === "DR-MON-002");
check(
  "DR-MON-002 is registered in DISCHARGE_RULES",
  registered,
  `DISCHARGE_RULES holds [${DISCHARGE_RULES.map((r) => r.id).join(", ")}]`,
);

const defectIssues = runAllRules(defectiveOpzsRows());
const monIssues = defectIssues.filter((i) => i.ruleId === "DR-MON-002");

check(
  "(a) DR-MON-002 fires on the measured 12TS01050 defect",
  monIssues.length > 0,
  `0 DR-MON-002 issues from ${defectIssues.length} total`,
);

check(
  "(b) every DR-MON-002 issue is severity 'error'",
  monIssues.length > 0 && monIssues.every((i) => i.severity === "error"),
  `severities seen: ${[...new Set(monIssues.map((i) => i.severity))].join(", ") || "none"}`,
);

check(
  "     the duplicate sub-check names the fault",
  monIssues.some((i) => i.message.includes("Duplicated end-voltage column")),
  "no duplicated-column issue was raised",
);

const wellFormedIssues = runAllRules(wellFormedRows());
check(
  "(c) the well-formed fixture yields zero issues from the whole rule set",
  wellFormedIssues.length === 0,
  `${wellFormedIssues.length} issue(s): ${wellFormedIssues.map((i) => `${i.ruleId}: ${i.message}`).join(" | ")}`,
);

console.log(
  `\nDefective fixture: ${monIssues.length} DR-MON-002 issue(s) of ${defectIssues.length} total.`,
);
console.log(`Well-formed fixture: ${wellFormedIssues.length} issue(s).`);

if (failures.length > 0) {
  console.error(`\nFAILED (${failures.length}): ${failures.join("; ")}`);
  process.exit(1);
}
console.log("\nAll runtime acceptance checks passed.");
