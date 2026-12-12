/**
 * Discharge rate validation rules (EBATT-033).
 * 8 rules covering end voltage, discharge amps, duration, monotonicity along
 * BOTH the duration axis (DR-MON-001) and the end-voltage axis (DR-MON-002,
 * EBATT-444), battery reference lookups, and synthetic-series detection.
 */
import type {
  ValidationRule,
  ValidationIssue,
  ValidationContext,
} from "../types";
import { classifyDischargeSeries } from "../synthetic-discharge";
import type { DischargePoint } from "../synthetic-discharge";

// --- Chemistry-conditional end-of-discharge-voltage (EODV) ingest policy ---

/**
 * EBATT-408 — the documented "no per-cell lithium end voltage" sentinel.
 * scripts/import-batteries.ts maps the LiFePo4 datasheet to 0.0, and all 242
 * LiFePO4 rows in the production capture sit here.
 */
export const LITHIUM_EODV_SENTINEL = 0;

export type EodvPolicy =
  /** A real per-cell end voltage is meaningful; must fall in [min, max]. */
  | { kind: "per-cell"; min: number; max: number; nominalCellVoltage: number }
  /** No per-cell end voltage applies; only the documented sentinel is stored. */
  | { kind: "sentinel"; value: number; note: string };

/**
 * EBATT-408 — per-chemistry EODV ingest policy.
 *
 * The VALUES are the ruling recorded in docs/architecture-status/EBATT-408.md
 * §"Question 2". Change them only by amending that document. Chemistry keys are
 * the CATALOGUE vocabulary (src/lib/batteries/schemas.ts).
 *
 * Replaces the former END_VOLTAGE_RANGES map and DR-EVP-002's inline
 * nominalCellVoltage map. Those were authored independently and disagreed with
 * each other and with scripts/import-batteries.ts — the three-position conflict
 * SPEC §2.3 documents. One table is the point.
 */
export const EODV_POLICY: Record<string, EodvPolicy> = {
  VRLA: { kind: "per-cell", min: 1.60, max: 2.00, nominalCellVoltage: 2.0 },
  VLA: { kind: "per-cell", min: 1.60, max: 2.00, nominalCellVoltage: 2.0 },
  // ADR-019 ruling (a.2): floor widened 0.85 -> 0.80. EverExceed's NiCd operating
  // manual (Table 2) specifies a 2 C5 discharge cut-off of >= 0.8 V/cell, which the
  // former 0.85 bound would have wrongly rejected as an invalid datasheet value.
  //
  // ADR-019 addendum (a.4): CEILING widened 1.10 -> 1.15, by the same reasoning
  // that widened the floor. EverExceed's Pocket Plate EBL Range datasheet
  // publishes full discharge tables at a 1.14 V/cell final voltage - two of its
  // eight tables, ~1,450 current values - which the former 1.10 bound REJECTED
  // outright. The old ceiling was not measured against NiCd data: it comes from
  // EBATT-408's capture of a catalogue that held ZERO NiCd rows, so it was
  // derived from the absence of the very data it excluded. 1.15 leaves headroom
  // below the 1.2 V/cell nominal without admitting a non-discharge.
  NiCd: { kind: "per-cell", min: 0.80, max: 1.15, nominalCellVoltage: 1.2 },
  // Sprint 3 ruling, from Sprint 1's production capture: rows at 0 are exactly
  // and only LiFePO4 (n=242) and LiFePO4 rows sit exactly and only at 0. The
  // former { min: 2.40, max: 3.20 } range is wrong for this catalogue and is
  // reversed here.
  LiFePO4: {
    kind: "sentinel",
    value: LITHIUM_EODV_SENTINEL,
    note:
      "this catalogue records no per-cell lithium end voltage; " +
      "scripts/import-batteries.ts maps the LiFePo4 sheet to 0.0",
  },
};

/**
 * EBATT-408. Returns null when the (chemistry, EODV) pair is admissible,
 * otherwise the operator-facing rejection message.
 *
 * An UNKNOWN chemistry is admissible: this guard's job is to catch a wrong
 * value for a KNOWN chemistry, not to police the chemistry enum, which the
 * batteries.chemistry CHECK constraint already does. Erroring here would break
 * every ingest for a chemistry added later.
 */
export function checkEodvForChemistry(
  chemistry: string,
  endVoltageVpc: number,
): string | null {
  const policy = EODV_POLICY[chemistry];
  if (!policy) return null;

  if (policy.kind === "sentinel") {
    return endVoltageVpc === policy.value
      ? null
      : `End voltage ${endVoltageVpc}V/cell is not valid for ${chemistry}: ` +
          `no per-cell end voltage applies, so only the documented sentinel ` +
          `${policy.value} is accepted (EBATT-408, ${policy.note})`;
  }

  return endVoltageVpc >= policy.min && endVoltageVpc <= policy.max
    ? null
    : `End voltage ${endVoltageVpc}V/cell outside ${chemistry} range ` +
        `(${policy.min}-${policy.max}V/cell)`;
}

/** Maximum C-rate multiplier for discharge amps. */
const MAX_C_RATE_MULTIPLIER = 10;

/** Duration bounds (minutes). */
const MIN_DURATION_MINUTES = 1;
const MAX_DURATION_MINUTES = 480;

/** Helper: safely parse a numeric value. */
function toNum(v: unknown): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

// --- Rules ---

const DR_EVP_001: ValidationRule = {
  id: "DR-EVP-001",
  name: "End voltage within chemistry range",
  description:
    "End voltage per cell must be within chemistry-specific range",
  category: "discharge_rate",
  severity: "error",
  priority: 10,
  validate(data): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    for (let i = 0; i < data.length; i++) {
      const evpc = toNum(data[i].end_voltage_vpc);
      const chem = String(data[i].chemistry ?? "");

      if (evpc === undefined) continue;

      // EBATT-408 Sprint 5: the admissibility ruling lives in EODV_POLICY, not
      // inline here. A row with no chemistry yields "", EODV_POLICY[""] is
      // undefined, and checkEodvForChemistry returns null — so callers that
      // supply no chemistry are unaffected.
      const failure = checkEodvForChemistry(chem, evpc);
      if (failure) {
        const policy = EODV_POLICY[chem];
        issues.push({
          ruleId: "DR-EVP-001",
          severity: "error",
          category: "discharge_rate",
          field: "end_voltage_vpc",
          // import-engine.ts back-maps an enforcing issue to its model via
          // rows[issue.row - 1]. Do not change this.
          row: i + 1,
          message: failure,
          suggestedFix:
            policy?.kind === "sentinel"
              ? `Store ${policy.value} for ${chem} rows — this catalogue records no per-cell lithium end voltage`
              : `Verify end voltage. ${chem} batteries typically use ${policy?.kind === "per-cell" ? `${policy.min}-${policy.max}` : ""}V/cell end voltage`,
          value: evpc,
        });
      }
    }
    return issues;
  },
};

const DR_EVP_002: ValidationRule = {
  id: "DR-EVP-002",
  name: "End voltage below nominal",
  description: "End voltage must be less than nominal cell voltage",
  category: "discharge_rate",
  severity: "error",
  priority: 15,
  validate(data): ValidationIssue[] {
    const issues: ValidationIssue[] = [];

    for (let i = 0; i < data.length; i++) {
      const evpc = toNum(data[i].end_voltage_vpc);
      const chem = String(data[i].chemistry ?? "");

      // EBATT-408 Sprint 5: reads EODV_POLICY rather than a second,
      // independently-authored nominal-voltage map. A sentinel chemistry
      // records no per-cell end voltage, so "below nominal" is not a meaningful
      // comparison — DR-EVP-001 already owns the sentinel's admissibility, and
      // skipping here avoids two messages for one defect.
      const policy = EODV_POLICY[chem];
      if (evpc === undefined || !policy || policy.kind !== "per-cell") continue;

      if (evpc >= policy.nominalCellVoltage) {
        issues.push({
          ruleId: "DR-EVP-002",
          severity: "error",
          category: "discharge_rate",
          field: "end_voltage_vpc",
          row: i + 1,
          message: `End voltage ${evpc}V/cell >= nominal cell voltage ${policy.nominalCellVoltage}V for ${chem}. End voltage must be lower than nominal`,
          suggestedFix: `Use an end voltage below ${policy.nominalCellVoltage}V/cell for ${chem} batteries`,
          value: evpc,
        });
      }
    }
    return issues;
  },
};

const DR_AMP_001: ValidationRule = {
  id: "DR-AMP-001",
  name: "Discharge amps within C-rate bounds",
  description: "Discharge amps must not exceed 10x C-rate",
  category: "discharge_rate",
  severity: "warning",
  priority: 20,
  validate(data): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    for (let i = 0; i < data.length; i++) {
      const amps = toNum(data[i].amps);
      const capacity = toNum(data[i].nominal_capacity_ah);

      if (amps === undefined || capacity === undefined || capacity <= 0)
        continue;

      const maxAmps = capacity * MAX_C_RATE_MULTIPLIER;
      if (amps > maxAmps) {
        issues.push({
          ruleId: "DR-AMP-001",
          severity: "warning",
          category: "discharge_rate",
          field: "amps",
          row: i + 1,
          message: `Discharge ${amps}A exceeds ${MAX_C_RATE_MULTIPLIER}x C-rate (${maxAmps}A for ${capacity}Ah battery)`,
          suggestedFix: `Maximum typical discharge is ${MAX_C_RATE_MULTIPLIER}C = ${maxAmps}A. Verify amps value`,
          value: amps,
        });
      }
    }
    return issues;
  },
};

const DR_DUR_001: ValidationRule = {
  id: "DR-DUR-001",
  name: "Duration within standard range",
  description: `Duration must be between ${MIN_DURATION_MINUTES} and ${MAX_DURATION_MINUTES} minutes`,
  category: "discharge_rate",
  severity: "error",
  priority: 25,
  validate(data): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    for (let i = 0; i < data.length; i++) {
      const dur = toNum(data[i].duration_minutes);
      if (dur === undefined) continue;

      if (dur < MIN_DURATION_MINUTES || dur > MAX_DURATION_MINUTES) {
        issues.push({
          ruleId: "DR-DUR-001",
          severity: "error",
          category: "discharge_rate",
          field: "duration_minutes",
          row: i + 1,
          message: `Duration ${dur} minutes outside valid range (${MIN_DURATION_MINUTES}-${MAX_DURATION_MINUTES} minutes)`,
          suggestedFix: `Use a duration between ${MIN_DURATION_MINUTES} and ${MAX_DURATION_MINUTES} minutes`,
          value: dur,
        });
      }
    }
    return issues;
  },
};

const DR_MON_001: ValidationRule = {
  id: "DR-MON-001",
  name: "Discharge rate monotonicity",
  description:
    "For same battery + end_voltage, longer duration should yield lower amps",
  category: "discharge_rate",
  // EBATT-491: "error", not "warning". A series where a longer discharge yields
  // MORE current is corrupt, not marginal — the same reading DR-MON-002 already
  // carries (see its `severity` comment below). This keeps one meaning for
  // "error" across all eight rules in DISCHARGE_RULES, and it is required for
  // the id to have any effect in ENFORCING_DISCHARGE_RULE_IDS
  // (import-engine.ts:326 skips any issue that is not critical/error).
  severity: "error",
  priority: 30,
  validate(data): ValidationIssue[] {
    const issues: ValidationIssue[] = [];

    // Group by model_name + end_voltage_vpc
    const groups = new Map<
      string,
      Array<{ row: number; duration: number; amps: number }>
    >();

    for (let i = 0; i < data.length; i++) {
      const model = String(data[i].model_name ?? "");
      const evpc = toNum(data[i].end_voltage_vpc);
      const dur = toNum(data[i].duration_minutes);
      const amps = toNum(data[i].amps);

      if (!model || evpc === undefined || dur === undefined || amps === undefined)
        continue;

      const key = `${model}|${evpc}`;
      const group = groups.get(key) ?? [];
      group.push({ row: i + 1, duration: dur, amps });
      groups.set(key, group);
    }

    for (const [key, entries] of groups) {
      if (entries.length < 2) continue;

      // Sort by duration ascending
      const sorted = [...entries].sort((a, b) => a.duration - b.duration);

      for (let j = 1; j < sorted.length; j++) {
        if (sorted[j].amps >= sorted[j - 1].amps) {
          issues.push({
            ruleId: "DR-MON-001",
            // EBATT-491 — must match the rule object's severity above. The
            // PUSHED severity is what import-engine.ts:326 and engine.ts:186
            // read; raising one site without the other is an inconsistency no
            // test would catch.
            severity: "error",
            category: "discharge_rate",
            field: "amps",
            row: sorted[j].row,
            message: `Non-monotonic discharge: ${sorted[j].duration}min at ${sorted[j].amps}A >= ${sorted[j - 1].duration}min at ${sorted[j - 1].amps}A (${key.split("|")[0]}, ${key.split("|")[1]}V/cell). Longer durations should yield lower amps`,
            suggestedFix:
              "Verify discharge rate data. Longer discharge durations should produce lower amperage",
          });
        }
      }
    }
    return issues;
  },
};

/**
 * EBATT-444 — how many durations two end-voltage columns must share, and agree
 * on exactly, before they are called a duplicated column rather than coincident
 * rounding. Two columns that happen to coincide at one or two durations is
 * ordinary rounding; three or more identical points is a copy. The measured
 * OPzS defect shares 12 (docs/references/BATTERY-VOLTAGE-EVIDENCE-2026-08-25.md
 * §5), well clear of this boundary.
 */
const MIN_SHARED_DURATIONS_FOR_DUPLICATE = 3;

/** EBATT-444 — one discharge row that passed DR-MON-001's missing-field guard. */
interface CrossVoltageRow {
  row: number;
  evpc: number;
  duration: number;
  amps: number;
}

/** Rows keyed `${model}|${duration}` — the TRANSPOSE of DR-MON-001's key. */
type DurationGroups = Map<
  string,
  { model: string; duration: number; entries: CrossVoltageRow[] }
>;

/** Per model, per end voltage, that column's duration -> row map. */
type ModelColumns = Map<string, Map<number, Map<number, CrossVoltageRow>>>;

/** End voltages are a 2-decimal catalogue notation: 1.70, not 1.7. */
function formatVpc(evpc: number): string {
  return evpc.toFixed(2);
}

/**
 * EBATT-444 — group the guarded rows once, for both DR-MON-002 sub-checks.
 *
 * The missing-field guard is copied verbatim from DR-MON-001 (:286-287) so the
 * two rules cannot disagree about which rows are in scope (SPEC §4).
 */
function collectCrossVoltageRows(data: Record<string, unknown>[]): {
  byDuration: DurationGroups;
  byModel: ModelColumns;
} {
  const byDuration: DurationGroups = new Map();
  const byModel: ModelColumns = new Map();

  for (let i = 0; i < data.length; i++) {
    const model = String(data[i].model_name ?? "");
    const evpc = toNum(data[i].end_voltage_vpc);
    const dur = toNum(data[i].duration_minutes);
    const amps = toNum(data[i].amps);

    if (!model || evpc === undefined || dur === undefined || amps === undefined)
      continue;

    // row is i + 1, matching every other discharge rule: import-engine.ts
    // back-maps an enforcing issue to its model via rows[issue.row - 1].
    const entry: CrossVoltageRow = { row: i + 1, evpc, duration: dur, amps };

    const key = `${model}|${dur}`;
    const bucket = byDuration.get(key) ?? { model, duration: dur, entries: [] };
    bucket.entries.push(entry);
    byDuration.set(key, bucket);

    const columns = byModel.get(model) ?? new Map<number, Map<number, CrossVoltageRow>>();
    const column = columns.get(evpc) ?? new Map<number, CrossVoltageRow>();
    column.set(dur, entry);
    columns.set(evpc, column);
    byModel.set(model, columns);
  }

  return { byDuration, byModel };
}

/**
 * EBATT-444 sub-check A — at a fixed duration, amps must strictly RISE as the
 * end voltage falls. The symptom, with a row anchor per offending point.
 */
function checkCrossVoltageMonotonicity(
  byDuration: DurationGroups,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  for (const { model, duration, entries } of byDuration.values()) {
    if (entries.length < 2) continue;

    // Descending end voltage: each step down must buy more current.
    const sorted = [...entries].sort((a, b) => b.evpc - a.evpc);

    for (let j = 1; j < sorted.length; j++) {
      const lower = sorted[j];
      const higher = sorted[j - 1];

      // Equal end voltages are not a lower-vs-higher comparison at all. Without
      // this guard a catalogue that lists the same (model, duration, end
      // voltage) twice would be flagged purely on arbitrary sort order.
      if (lower.evpc === higher.evpc) continue;

      // Strict: equality is exactly what a duplicated column looks like.
      if (lower.amps <= higher.amps) {
        issues.push({
          ruleId: "DR-MON-002",
          severity: "error",
          category: "discharge_rate",
          field: "amps",
          row: lower.row,
          message: `Non-monotonic across end voltage: ${model} at ${duration}min yields ${lower.amps}A at ${formatVpc(lower.evpc)}V/cell but ${higher.amps}A at the higher ${formatVpc(higher.evpc)}V/cell. A lower end voltage must yield MORE amps`,
          suggestedFix:
            "Verify the end-voltage columns against the manufacturer datasheet. " +
            "A lower end voltage lets the battery discharge further, so it must " +
            "deliver more current at the same duration",
          value: lower.amps,
        });
      }
    }
  }
  return issues;
}

/**
 * EBATT-444 sub-check B — two end-voltage columns that agree exactly across
 * MIN_SHARED_DURATIONS_FOR_DUPLICATE or more shared durations are one column
 * copied. This names the FAULT; sub-check A only names its symptoms.
 */
function checkDuplicatedVoltageColumns(
  byModel: ModelColumns,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  for (const [model, columns] of byModel) {
    const voltages = [...columns.keys()].sort((a, b) => b - a);

    for (let a = 0; a < voltages.length; a++) {
      for (let b = a + 1; b < voltages.length; b++) {
        const higher = columns.get(voltages[a])!;
        const lower = columns.get(voltages[b])!;

        const shared = [...lower.keys()]
          .filter((d) => higher.has(d))
          .sort((x, y) => x - y);
        if (shared.length < MIN_SHARED_DURATIONS_FOR_DUPLICATE) continue;
        if (!shared.every((d) => lower.get(d)!.amps === higher.get(d)!.amps))
          continue;

        issues.push({
          ruleId: "DR-MON-002",
          severity: "error",
          category: "discharge_rate",
          field: "amps",
          // The lowest shared duration on the LOWER end-voltage column.
          // import-engine.ts fails closed on an enforcing issue whose row does
          // not resolve to a model, so a group-level issue carrying no row
          // would be a latent trap if this id is ever promoted to enforcing.
          row: lower.get(shared[0])!.row,
          message: `Duplicated end-voltage column: ${model}'s ${formatVpc(voltages[b])}V/cell series is identical to its ${formatVpc(voltages[a])}V/cell series at all ${shared.length} shared durations (${shared[0]}-${shared[shared.length - 1]}min). Two end voltages cannot produce the same discharge data`,
          suggestedFix:
            `Obtain the real ${formatVpc(voltages[b])}V/cell discharge table from the ` +
            "manufacturer. This column appears to have been copied from the " +
            `${formatVpc(voltages[a])}V/cell column`,
        });
      }
    }
  }
  return issues;
}

const DR_MON_002: ValidationRule = {
  id: "DR-MON-002",
  name: "Cross-end-voltage monotonicity",
  description:
    "For same battery + duration, a LOWER end_voltage must yield MORE amps",
  category: "discharge_rate",
  // ERROR, not warning: a lower end voltage yielding less current has no valid
  // reading. It is corrupt data, not marginal data (EBATT-444 SPEC §7).
  //
  // EBATT-491 — this used to read "unlike DR-MON-001's duration axis, where a
  // flat region can be legitimate rounding". DR-MON-001 is now "error" too, so
  // that is no longer a severity CONTRAST. The domain difference it recorded
  // still stands and now carries more weight, not less: on the duration axis a
  // flat region can be ordinary datasheet rounding, and DR-MON-001 tests with
  // `>=` (:309), so it treats that flat region as a violation — which, now that
  // the id is enforcing, rejects the model group. See the re-measurement caveats
  // on ENFORCING_DISCHARGE_RULE_IDS below.
  severity: "error",
  priority: 31, // immediately after DR-MON-001's 30
  validate(data): ValidationIssue[] {
    const { byDuration, byModel } = collectCrossVoltageRows(data);
    return [
      ...checkCrossVoltageMonotonicity(byDuration),
      ...checkDuplicatedVoltageColumns(byModel),
    ];
  },
};

/** One product's discharge row, as the curated Atlas path holds it. */
export interface SingleModelDischargeRate {
  end_voltage_vpc: number;
  duration_minutes: number;
  amps: number;
}

/**
 * EBATT-491 — both monotonicity rules over rows that all belong to ONE model.
 * Returns the operator-facing rejection message, or null when admissible.
 *
 * The curated Atlas path carries no `model_name` (every row in one PUT belongs
 * to the product in the URL), so the caller supplies one. It is interpolated
 * into the rule messages, which is why the real `model_number` is passed rather
 * than a placeholder.
 *
 * Calls the SAME rule bodies the CSV path runs — not a reimplementation. Both
 * rules are synchronous; the cast mirrors
 * src/__tests__/validation/discharge-cross-voltage.test.ts:19-22.
 */
export function checkSingleModelMonotonicity(
  modelName: string,
  rates: SingleModelDischargeRate[],
): string | null {
  const rows: Record<string, unknown>[] = rates.map((r) => ({
    model_name: modelName,
    end_voltage_vpc: r.end_voltage_vpc,
    duration_minutes: r.duration_minutes,
    amps: r.amps,
  }));

  const issues = [
    ...(DR_MON_001.validate(rows) as ValidationIssue[]),
    ...(DR_MON_002.validate(rows) as ValidationIssue[]),
  ];
  if (issues.length === 0) return null;

  // The literal rule id is contractual: the operator and the §8.A probe must
  // see the same id the CSV path reports for the same defect — the reasoning
  // curated-rate-guards.ts:54-55 already records for DR-SYN-001.
  return `${issues[0].ruleId}: ${issues[0].message}`;
}

const DR_REF_001: ValidationRule = {
  id: "DR-REF-001",
  name: "Battery reference exists",
  description: "Referenced battery model must exist in database",
  category: "discharge_rate",
  severity: "error",
  priority: 5,
  validate(
    data: Record<string, unknown>[],
    context?: ValidationContext,
  ): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    const existing = context?.existingModels;

    // Skip if no database context (standalone validation)
    if (!existing) return issues;

    const checked = new Set<string>();
    for (let i = 0; i < data.length; i++) {
      const model = String(data[i].model_name ?? "").trim();
      if (!model || checked.has(model)) continue;

      checked.add(model);
      if (!existing.has(model)) {
        issues.push({
          ruleId: "DR-REF-001",
          severity: "error",
          category: "discharge_rate",
          field: "model_name",
          row: i + 1,
          message: `Battery model '${model}' not found in database. Discharge rates must reference an existing battery`,
          suggestedFix:
            "Import the battery first, then import its discharge rates",
          value: model,
        });
      }
    }
    return issues;
  },
};

const DR_SYN_001: ValidationRule = {
  id: "DR-SYN-001",
  name: "Discharge series is measured, not C/t fill-in",
  description:
    "Delivered Ah must rise with duration; a constant value indicates " +
    "synthetic capacity/time fill-in rather than measured datasheet data",
  category: "discharge_rate",
  severity: "error", // a guard, not a report — see SPEC §2.7
  priority: 35,
  validate(data): ValidationIssue[] {
    const issues: ValidationIssue[] = [];

    // Group by model_name + end_voltage_vpc, exactly as DR-MON-001 does above.
    // Using only REQUIRED_DISCHARGE_HEADERS fields keeps this rule firing
    // without the chemistry wiring that Sprint 5 adds.
    const groups = new Map<string, Array<{ row: number } & DischargePoint>>();

    for (let i = 0; i < data.length; i++) {
      const model = String(data[i].model_name ?? "");
      const evpc = toNum(data[i].end_voltage_vpc);
      const durationMinutes = toNum(data[i].duration_minutes);
      const amps = toNum(data[i].amps);

      if (
        !model ||
        evpc === undefined ||
        durationMinutes === undefined ||
        amps === undefined
      )
        continue;

      const key = `${model}|${evpc}`;
      const group = groups.get(key) ?? [];
      group.push({ row: i + 1, durationMinutes, amps });
      groups.set(key, group);
    }

    for (const [key, entries] of groups) {
      const verdict = classifyDischargeSeries(entries);
      // Only "derived" is rejected. "unknown" passes deliberately: a two-point
      // upload is not evidence of fabrication, and rejecting it would block
      // legitimate partial datasheets. The safety bound sits in P15.
      if (verdict.provenance !== "derived") continue;

      issues.push({
        ruleId: "DR-SYN-001",
        severity: "error",
        category: "discharge_rate",
        field: "amps",
        // The group's first row — this is what lets the import-engine
        // enforcement step back-map the issue onto a model name.
        row: entries[0].row,
        message: `${key.split("|")[0]}: ${verdict.reason}`,
        suggestedFix:
          "Enter measured discharge rates from the manufacturer datasheet. " +
          "Rates computed as capacity / time carry no rate information and " +
          "would produce Kt = 1.0 at every duration (EBATT-408, #702).",
      });
    }
    return issues;
  },
};

/**
 * EBATT-408 §2.7 — the rules that BLOCK an insert, as opposed to reporting.
 *
 * Deliberately an allow-list, not "every error-severity rule". Sprint 1's
 * evidence (docs/architecture-status/EBATT-408-evidence.md, Q3) measures
 * rows_over_480 = 755/2813 and max_dur = 14400; 80 of the 88 catalogued models
 * (90.9%) carry at least one row beyond DR-DUR-001's 480-minute cap. Enforcing
 * DR-DUR-001 would therefore reject 91% of the live catalogue on re-import —
 * "changing which existing data validates", which SPEC §5 Sprint 4 explicitly
 * places out of scope for this spec. DR-REF-001 is likewise excluded: the
 * unknown-model case is already handled downstream in importDischargeRates with
 * a per-row message that existing tests assert on.
 *
 * Adding an id here is a data-policy decision, not a refactor.
 *
 * EBATT-491 — why the two DR-MON ids are safe to add where DR-DUR-001 is not.
 * The distinguishing fact is the size of the re-import cost, not the severity.
 * DR-DUR-001 would reject 80 of the 88 models carrying discharge rows (above);
 * the DR-MON-001 violation set recorded from the SAME 2026-08-20 capture
 * (scripts/audit/data/EBATT-408-raw-output.json) is two models — `9 OPzV 630`
 * and `MR2-50`, both on the duration axis. That figure is a snapshot of a
 * capture, NOT a present-tense count: SPEC §9.1 requires the operator to
 * re-derive it against live D1 before merge, because no live catalogue is
 * checked in. Do not restate the PRD's "2 of 92" — its denominator does not
 * match the capture (88 models carry rows, 95 total) and its date is stale.
 *
 * EBATT-491 reviewer — two limits on that two-model figure, for whoever runs
 * the §9.1 re-measurement. Neither is a reason not to promote; both change what
 * the re-measurement has to compute:
 *   - `scripts/audit/EBATT-408-discharge-integrity.sql` contains NO monotonicity
 *     query. Q5/Q5b compute delivered-Ah spread, which is the DR-SYN-001 signal;
 *     the per-(model, EODV) series they emit is the RAW INPUT from which a
 *     DR-MON violation set must be derived. Running the audit does not print
 *     this count.
 *   - The figure covers the DURATION axis only, and only strict violations. The
 *     capture predates DR-MON-002 (EBATT-444, deployed 2026-08-26), so the
 *     end-voltage axis is unmeasured; and DR-MON-001 fires on `>=` (:309), so an
 *     EQUAL adjacent-duration pair — ordinary datasheet rounding — is a
 *     violation too. The re-measurement must use the same `>=` predicate and
 *     must cover both axes, or it will answer the §9.1 gate with a number that
 *     is too small.
 */
export const ENFORCING_DISCHARGE_RULE_IDS: ReadonlySet<string> = new Set([
  "DR-SYN-001", // Sprint 4 — synthetic C/t fill-in (#702)
  // Sprint 5 — LIVE. Both read `chemistry`, which reaches them two ways:
  // importDischargeRates resolves it from the catalogue per distinct model
  // before validation runs, or a caller supplies it directly on its rows.
  "DR-EVP-001", // chemistry-conditional EODV admissibility (EODV_POLICY)
  "DR-EVP-002", // EODV below nominal cell voltage (per-cell chemistries only)
  // EBATT-491 — both monotonicity axes. DR-MON-001's severity rises to "error"
  // in the same sprint; listing it at "warning" would be a no-op, because
  // import-engine.ts:326 skips any issue that is not critical/error.
  "DR-MON-001", // duration axis: longer duration must yield lower amps
  "DR-MON-002", // end-voltage axis, incl. the duplicated-column sub-check
]);

/** All discharge rate validation rules. */
export const DISCHARGE_RULES: ValidationRule[] = [
  DR_EVP_001,
  DR_EVP_002,
  DR_AMP_001,
  DR_DUR_001,
  DR_MON_001,
  DR_MON_002,
  DR_REF_001,
  DR_SYN_001,
];
