/**
 * EBATT-465 Sprint 2 (spec §4.3) — the enumerated, cited divergences between the 430-row
 * historical port (docs/dc-systems/golden_calculations.csv) and the engine after Sprint 3
 * re-specifies the capacity rating factor as the D12(a) curve.
 *
 * WHY A REGISTRY AND NOT A RE-PIN. The golden CSV is byte-immutable evidence of what was
 * ported from the ethos battery_calculator (spec §10); the divergences go here, in a file
 * that forces every one of them to name its authority. Mirrors the temperature-axis
 * registry (dc-system-golden-deviations.ts, EBATT-462 Sprint 2) in shape and discipline.
 *
 * No `.test.` suffix, so vitest's default include does not collect it (vitest.config.ts
 * sets no `include`). It imports nothing from src/lib, so it needs no
 * `vi.mock("server-only")`; `node:fs`/`node:path` follow dc-system-golden.test.ts:26-27.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** One deliberate divergence from the 430-row historical port, on the DURATION axis. */
export interface GoldenDurationDeviation {
  /** First continuous load's `duration_minutes` this row keys on (engine.ts:39). */
  readonly durationMinutes: number;
  /** The shipped step factor the CSV stores, NOMINALLY. DOCUMENTATION ONLY: the extract
   *  carries Django float noise (the 1.1 band stores 1.10000000000000009), so never
   *  compare it to a stored cell except through toPrecision(4), as case 10 does. */
  readonly storedFactor: number;
  /** What the engine returns after EBATT-465 under D12(a). Harvested from a real run of
   *  interpolatedFactorAt — NOT copied from spec §2.3's 6-dp table (plan D4). */
  readonly correctedFactor: number;
  /** The authority. Never a bare "fixed" — characterization.test.ts:9-12. */
  readonly ruling: string;
  /** Rows at this duration in the tracked CSV. Case 7 recounts it at run time. */
  readonly fixtureCount: number;
  /** Stored columns expected to move. All other columns must STILL match. */
  readonly deviatingColumns: readonly string[];
}

/** The factor, the capacity it multiplies (engine.ts:88-91) and the charger rating derived
 *  from that capacity (engine.ts:93-94). battery_aging_factor, total_load,
 *  design_energy_demand, continuous_load_current and battery_temperature_correction_factor
 *  carry NO duration-factor term and must still match on every row. */
export const DURATION_DEVIATING_COLUMNS = [
  "capacity_rating_factor",
  "optimum_battery_capacity",
  "optimum_charger_continuous_rating",
] as const;

/** Shared because all 14 rows move for exactly one reason; each row still carries it on
 *  its own `ruling` field, so no row is licensed without naming its authority. */
const DURATION_RULING =
  "ADR-017 (c.3) :432-440 (the shipped step lookup ruled a DEFECT: a duty 0.1 min longer " +
  "returns up to 8.28 % LESS capacity) + the owner's D12 reading (a) ruling of 2026-09-03 " +
  "(spec GA-8), which anchors the 1.1 knot at 480 min and holds it flat to the domain " +
  "ceiling. Interpolating to the 99,999 sentinel instead (reading (b)) would move 306 " +
  "fixtures rather than 62 and make the 1.1 band unreachable.";

/** Row factory injecting the shared ruling and column set, so each row is one line
 *  (plan D5, taken for the sprint's line bound). */
function durationDeviation(
  durationMinutes: number,
  storedFactor: number,
  correctedFactor: number,
  fixtureCount: number,
): GoldenDurationDeviation {
  const ruling = DURATION_RULING;
  const deviatingColumns = DURATION_DEVIATING_COLUMNS;
  return { durationMinutes, storedFactor, correctedFactor, ruling, fixtureCount, deviatingColumns };
}

/**
 * Fourteen durations, 62 of 430 fixtures (14.4 %). EVERY ONE MOVES UPWARD — more required
 * capacity, max +7.2727 % at 240 min. No desize anywhere on this axis, which is how it
 * differs from the temperature registry's -5 °C row.
 *
 * All 62 are listed, not the 57 the golden harness can resolve: the five 479-min fixtures
 * move 1.1 -> 1.1003333, which is "1.100" either way through sig4() (spec §2.3-F3). The
 * registry documents the change, not the subset the comparator happens to see.
 */
export const GOLDEN_DURATION_DEVIATIONS: readonly GoldenDurationDeviation[] = [
  durationDeviation(74, 1.25, 1.2883333333333333, 1),
  durationDeviation(85, 1.25, 1.2791666666666668, 1),
  durationDeviation(90, 1.25, 1.275, 1),
  durationDeviation(100, 1.25, 1.2666666666666666, 2),
  durationDeviation(110, 1.25, 1.2583333333333333, 2),
  durationDeviation(240, 1.1, 1.18, 8),
  durationDeviation(298, 1.1, 1.1606666666666667, 1),
  durationDeviation(300, 1.1, 1.16, 17),
  durationDeviation(360, 1.1, 1.1400000000000001, 20),
  durationDeviation(400, 1.1, 1.1266666666666667, 1),
  durationDeviation(420, 1.1, 1.12, 1),
  durationDeviation(466, 1.1, 1.1046666666666667, 1),
  durationDeviation(478, 1.1, 1.1006666666666667, 1),
  durationDeviation(479, 1.1, 1.1003333333333334, 5),
];

/**
 * EBATT-470 (spec §2.4). The argmax tie-break for the longest-of-ALL-loads counterfactual, as
 * a NAMED DECISION. Load-bearing, not style: `output_id` 208 (continuous 60 min vs
 * non-continuous 60 min) alone moves the different-load count 28 -> 29 under last-wins.
 * engine.ts:48 states 28, so first-wins is the rule that sentence is measured under, and it
 * is recorded here rather than left to a reader of the `>` in loadCorpusDurationRows.
 * The FACTOR count is tie-break invariant (21 either way) — 208's tied loads share a duration.
 */
export const COUNTERFACTUAL_TIE_BREAK = "first-wins" as const;

/** This registry's 62 rows unioned with GOLDEN_TEMPERATURE_DEVIATIONS' 167; 26 rows deviate
 *  on both axes. Case 9 COMPUTES the union rather than asserting it, so a bug collapsing it
 *  to one axis cannot pass silently.
 *
 *  EBATT-489 raised this from 168 to 203 and the overlap from 24 to 26: the temperature
 *  registry gained 30 °C and 35 °C (130 -> 167, +37 fixtures), of which 2 also sit on a
 *  duration key. The DURATION axis itself is untouched — still 62 rows. */
export const EXPECTED_DEVIATING_ROW_COUNT_WITH_DURATION = 203;

/** The corpus fields the two registries key on, plus the stored factor case 10 validates
 *  the first-continuous selection rule against, plus (EBATT-470) the counterfactual. */
export interface GoldenCorpusDurationRow {
  readonly outputId: number;
  readonly batteryTemperatureDegreesC: number;
  readonly firstContinuousDurationMinutes: number;
  readonly storedCapacityRatingFactor: number;
  /** EBATT-470: `duration_minutes` of the longest load of ANY kind, first-wins on ties. */
  readonly longestOfAllDurationMinutes: number;
  /** EBATT-470: whether that load IS the first continuous one. Separate from a duration
   *  comparison on purpose — two distinct loads can share a duration (`output_id` 208). */
  readonly longestOfAllIsFirstContinuous: boolean;
  /** EBATT-470: whether two or more loads share `longestOfAllDurationMinutes`, i.e. whether
   *  COUNTERFACTUAL_TIE_BREAK decided this row. The witness set for the tie-break decision
   *  (`output_id` 208 and 326) is not derivable from the four fields above — see case 13. */
  readonly tiedAtMaximumDuration: boolean;
}

/** The two counts `engine.ts:46-59` states, re-derived rather than asserted. */
export interface CounterfactualCounts {
  readonly totalRows: number;
  /** Rows where longest-of-all selects a different LOAD. Curve-independent. */
  readonly differentLoad: number;
  /** Rows where it yields a different FACTOR under `factorAt`. Curve-DEPENDENT. */
  readonly differentFactor: number;
}

/**
 * EBATT-470 (spec §4.1). Re-derives the two counts engine.ts:46-59 writes in prose.
 *
 * `factorAt` is a PARAMETER, never a module-scope import, for the case-11 reason (spec §2.6):
 * callers wanting the claim engine.ts actually makes must pass tables.ts's live
 * `capacityRatingFactorFor`. The test-side `interpolatedFactorAt` measures a COPY, so a knot
 * edit would move the shipped factor, move nothing here, and leave the comment stale under a
 * green suite — this item's own defect, one layer down.
 *
 * Cannot throw on the tracked corpus: every duration is in [1, 1440], inside the
 * (0, 99_999] domain all three factor functions accept.
 */
export function counterfactualCounts(
  rows: readonly GoldenCorpusDurationRow[],
  factorAt: (durationMinutes: number) => number,
): CounterfactualCounts {
  let differentLoad = 0;
  let differentFactor = 0;
  for (const r of rows) {
    if (!r.longestOfAllIsFirstContinuous) differentLoad += 1;
    if (factorAt(r.firstContinuousDurationMinutes) !== factorAt(r.longestOfAllDurationMinutes)) {
      differentFactor += 1;
    }
  }
  return { totalRows: rows.length, differentLoad, differentFactor };
}

/** RFC-4180-aware splitter. Duplicated from dc-system-golden.test.ts:69-88 rather than
 *  imported: that is a `.test.` module, and importing it re-registers its suites. */
function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes && ch === '"' && line[i + 1] === '"') {
      current += '"';
      i += 1;
    } else if (inQuotes && ch === '"') inQuotes = false;
    else if (inQuotes) current += ch;
    else if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      fields.push(current);
      current = "";
    } else current += ch;
  }
  fields.push(current);
  return fields;
}

/**
 * Duration-only reader over the tracked CSV (plan D3). A FUNCTION, never module-scope I/O:
 * Sprint 3 imports this registry into dc-system-golden.test.ts, and module-scope
 * readFileSync would make every importer pay a file read at import time.
 *
 * Header order per dc-system-golden.test.ts:90-96 — output_id(0), temperature(6),
 * loads_json(10), capacity_rating_factor(12). The one-continuous-load throw pins spec
 * §2.5-F2: with exactly one, "first" and "longest" are the same load by construction.
 */
export function loadCorpusDurationRows(): readonly GoldenCorpusDurationRow[] {
  const csvPath = join(process.cwd(), "docs", "dc-systems", "golden_calculations.csv");
  const lines = readFileSync(csvPath, "utf-8")
    .split("\n")
    .filter((line) => line.trim().length > 0);
  return lines.slice(1).map((line) => {
    const f = parseCsvLine(line);
    if (f.length !== 19) {
      throw new Error(`golden CSV row with ${f.length} fields (want 19): ${line.slice(0, 60)}`);
    }
    const loads = JSON.parse(f[10]) as { is_continuous: boolean; duration_minutes: number }[];
    const continuous = loads.filter((l) => l.is_continuous);
    if (continuous.length !== 1) {
      throw new Error(`golden CSV row ${f[0]} has ${continuous.length} continuous loads (want 1)`);
    }
    // EBATT-470. `>` not `>=`: FIRST-WINS, the documented tie-break
    // (COUNTERFACTUAL_TIE_BREAK). `output_id` 208 ties two loads at 60 min and is the whole
    // 28-vs-29 delta, so this operator is a decision, not a default.
    let longestIndex = 0;
    for (let i = 1; i < loads.length; i += 1) {
      if (loads[i].duration_minutes > loads[longestIndex].duration_minutes) longestIndex = i;
    }
    // Index identity, NOT a duration comparison: two distinct loads can share a duration,
    // so `longest === firstContinuous` on durations would silently implement a THIRD rule
    // and report 27 instead of the 28 engine.ts:48 states.
    const firstContinuousIndex = loads.findIndex((l) => l.is_continuous);
    const longestDuration = loads[longestIndex].duration_minutes;
    return {
      outputId: Number(f[0]),
      batteryTemperatureDegreesC: Number(f[6]),
      firstContinuousDurationMinutes: continuous[0].duration_minutes,
      storedCapacityRatingFactor: Number(f[12]),
      longestOfAllDurationMinutes: longestDuration,
      longestOfAllIsFirstContinuous: longestIndex === firstContinuousIndex,
      tiedAtMaximumDuration:
        loads.filter((l) => l.duration_minutes === longestDuration).length > 1,
    };
  });
}
