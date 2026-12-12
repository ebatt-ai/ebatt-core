/**
 * EBATT-462 Sprint 1 (spec §4.6) — IEEE 485-2020 Table 1, DERIVED not transcribed.
 *
 * TEST-TREE ONLY. This module reads a tracked file with `node:fs` and MUST NEVER be
 * imported from `src/lib`: that code runs in the Cloudflare Worker, where `node:fs` is
 * unavailable and the bundle would break (spec §7 calls such an import a review-stopping
 * error). Precedent for reading a tracked file from a test: dc-system-golden.test.ts:18,85.
 *
 * It has no `.test.` suffix, so vitest's default include does not collect it as a suite
 * (vitest.config.ts sets no `include`); precedent: ieee485-section-walk-fixtures.ts. It
 * imports no server-only module, so an importing suite's `vi.mock("server-only")` hoist is
 * for that suite's own imports, not for this one.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { DC_TEMPERATURE_DEGREES_C } from "@/lib/calculations/shared/dc-system-schemas";

/**
 * The table is located by CONTENT, never by line number. IEEE485-SOURCES.md is edited by
 * sibling items, so pinning "lines 83-103" would make this module the very drift it exists
 * to prevent, and the shift would be silent.
 */
const TABLE1_HEADER = "| °C | °F | Factor | | °C | °F | Factor |";

/**
 * IEEE485-SOURCES.md:64-65 — "Interpolate between adjacent values, round to two decimals."
 * The rounding is scoped to INTERPOLATED values only. Printed rows pass through at printed
 * precision, which is why 20 °C yields 1.056 and not 1.06 (spec §5.0-E / D7(a)).
 */
function roundToTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Parses all 37 rows of Table 1 from docs/references/IEEE485-SOURCES.md. Each data line
 * carries up to TWO °C/°F/factor triples (left cells 1-3, right cells 5-7); the final row's
 * right triple is EMPTY and is skipped rather than parsed as NaN.
 *
 * The °C column is TRANSCRIBED, never derived from °F. IEEE485-SOURCES.md:113-127
 * (property 2) records three rows that do not round-trip from °F under any rounding rule,
 * so a computed column would key those rows differently from the standard.
 */
export function readTable1(): ReadonlyMap<number, number> {
  const sourcePath = join(process.cwd(), "docs", "references", "IEEE485-SOURCES.md");
  const lines = readFileSync(sourcePath, "utf-8").split("\n");
  const headerIndex = lines.findIndex((line) => line.trim() === TABLE1_HEADER);
  if (headerIndex === -1) {
    throw new Error(`IEEE 485 Table 1 header not found in ${sourcePath} (content anchor moved)`);
  }

  const table = new Map<number, number>();
  for (let i = headerIndex + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith("|")) break;
    if (/^[|\-:\s]+$/.test(line)) continue; // markdown alignment row
    const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
    const triples: readonly (readonly [string, string])[] = [
      [cells[0], cells[2]],
      [cells[4], cells[6]],
    ];
    for (const [degreesCell, factorCell] of triples) {
      if (!degreesCell || !factorCell) continue; // the empty right triple of the last row
      table.set(Number(degreesCell), Number(factorCell));
    }
  }
  return table;
}

/**
 * §6.3.2 semantics: a printed row passes through at printed precision; a temperature
 * between two rows interpolates linearly ON THE °C AXIS (the axis is stated because
 * property 2 requires it) and rounds to two decimals; below the 4.4 °C floor and above the
 * 48.9 °C ceiling the value is clamped to the nearest end row and reported as `clamped`,
 * because §6.3.2 licenses no extrapolation and defers outside the table to the
 * manufacturer (ADR-018 (k)). The above-ceiling branch is unreachable from any DCSC key
 * (the warmest is 35 °C) and exists for totality (plan P-D3).
 */
export function table1FactorAt(degreesC: number): { factor: number; clamped: boolean } {
  const rows = [...readTable1().entries()].sort((a, b) => a[0] - b[0]);
  const floor = rows[0];
  const ceiling = rows[rows.length - 1];
  if (degreesC <= floor[0]) return { factor: floor[1], clamped: degreesC < floor[0] };
  if (degreesC >= ceiling[0]) return { factor: ceiling[1], clamped: degreesC > ceiling[0] };

  const exact = rows.find(([rowDegreesC]) => rowDegreesC === degreesC);
  if (exact !== undefined) return { factor: exact[1], clamped: false };

  const upperIndex = rows.findIndex(([rowDegreesC]) => rowDegreesC > degreesC);
  const [lowerDegreesC, lowerFactor] = rows[upperIndex - 1];
  const [upperDegreesC, upperFactor] = rows[upperIndex];
  const interpolated =
    lowerFactor +
    ((degreesC - lowerDegreesC) / (upperDegreesC - lowerDegreesC)) * (upperFactor - lowerFactor);
  return { factor: roundToTwoDecimals(interpolated), clamped: false };
}

/**
 * The two DCSC keys this spec deliberately does NOT derive — and the exclusion must STAY.
 * Since the owner ruling of 2026-09-12 (EBATT-489) the DCSC HOLDS the temperature factor at
 * 1.0 at 30 and 35 °C, on IEEE 485-2020 §6.3.2 (docs/references/IEEE485-SOURCES.md:141-145).
 * That is a HOLD, NOT an alignment to Table 1: Table 1 gives 0.956 at 30 °C
 * (IEEE485-SOURCES.md:92) and 0.930 at 35 °C (:97) — a LARGER credit than the 0.97 / 0.95 the
 * hold replaced — so the warm side still diverges from Table 1, conservatively instead of
 * permissively. Hence the exclusion: admitting these two keys to the derived set would make
 * case 6's drift guard (dc-system-temperature-table.test.ts:117) demand Table 1's 0.956 /
 * 0.930 and ship the exact OPPOSITE of the ruling under a green suite. The question is RULED,
 * not reserved — moving either key needs a ruling that supersedes 2026-09-12.
 */
export const DCSC_EXCLUDED_KEYS_DEGREES_C = [30, 35] as const;

/**
 * The seven DCSC grid keys at or below 25 °C → the factor this spec ships, derived from the
 * tracked source this run rather than transcribed a third time. 30 and 35 °C are ABSENT,
 * not carried at their shipped values: a key populated from TEMPERATURE_CORRECTION_FACTORS
 * would make the drift guard compare the shipped map against itself (plan P-D1).
 */
export function derivedDcscFactors(): ReadonlyMap<number, number> {
  const excluded: readonly number[] = DCSC_EXCLUDED_KEYS_DEGREES_C;
  const derived = new Map<number, number>();
  for (const degreesC of DC_TEMPERATURE_DEGREES_C) {
    if (excluded.includes(degreesC)) continue;
    derived.set(degreesC, table1FactorAt(degreesC).factor);
  }
  return derived;
}

/**
 * First index where the map RISES as temperature rises, or null. Pure and exported so the
 * same function can be run against a deliberate counterexample — a guard never demonstrated
 * red is a guard nobody has tested (spec §5 Sprint 1, plan P-D2).
 */
export function firstMonotonicityViolation(
  entries: readonly (readonly [number, number])[],
): { colder: number; warmer: number; colderFactor: number; warmerFactor: number } | null {
  const sorted = [...entries].sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < sorted.length - 1; i++) {
    if (sorted[i + 1][1] > sorted[i][1]) {
      return {
        colder: sorted[i][0],
        warmer: sorted[i + 1][0],
        colderFactor: sorted[i][1],
        warmerFactor: sorted[i + 1][1],
      };
    }
  }
  return null;
}
