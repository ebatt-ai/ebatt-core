/**
 * Deterministic CSV load-list → ParseLoadResult bridge (EBATT-264, Sprint 1).
 *
 * Composes two existing zero-dependency, Workers-safe modules:
 *   parseCsv (lowercases + trims headers) → a loadSummary grammar string
 *   ("name, type, rating, [duration]" entries joined with "; ") → parseLoadSchedule.
 *
 * No AI/OCR call, no new dependency, no Node builtins — passes guard:worker.
 * The returned ParseLoadResult.steps are ParsedLoadStep and carry an in-memory
 * `source: 'extracted'` field; any consumer building a PATCH must map fields
 * EXPLICITLY ({ durationMinutes, loadKw, label }) and NEVER spread the step —
 * spreading leaks `source` and breaches the strict patchContext boundary
 * (mirror src/lib/ai/tools/design-tools.ts:288-294).
 */
import { parseCsv, type CsvParseResult } from '@/lib/import-export/csv-parser';
import { parseLoadSchedule, type ParseLoadResult } from '@/lib/project-documents/load-bridge';

/**
 * Column synonyms accepted in a load-list CSV header (already normalized to
 * lower-case + trimmed by parseCsv). The bare `load` synonym appears under both
 * `name` and `rating`: this is resolved deterministically by claiming columns
 * in order (name → type → rating → duration) and never reusing a header an
 * earlier column already claimed, so a column literally named `load` becomes
 * the name and the rating column falls through to a power/current synonym.
 */
const COLS = {
  name: ['name', 'load', 'description', 'label'],
  type: ['type', 'category', 'duty'],
  rating: ['rating', 'load', 'power', 'kw', 'watts', 'amps', 'current'],
  duration: ['duration', 'minutes', 'mins', 'time'],
} as const;

/** First present synonym not already claimed by an earlier column, else null. */
function pickColumn(
  headers: string[],
  synonyms: readonly string[],
  used: Set<string>,
): string | null {
  for (const syn of synonyms) {
    if (headers.includes(syn) && !used.has(syn)) return syn;
  }
  return null;
}

/**
 * Map parsed CSV rows to the EBATT-249 loadSummary grammar string.
 *
 * Each row is emitted as a 4-segment "name, type, rating, duration" entry
 * (an empty type segment when the type column is absent — a 4-part shape keeps
 * the rating/duration positions stable and parseSummaryEntry reads parts[1] as
 * the load kind only when it names one). Entries are joined with "; ". Rows
 * missing name or rating are emitted as-is, NOT pre-filtered, so
 * parseLoadSchedule does the skip-and-count — this never throws and never
 * silently drops a row.
 */
export function csvRowsToLoadSummary(parsed: CsvParseResult): string {
  const used = new Set<string>();
  const resolve = (synonyms: readonly string[]): string | null => {
    const col = pickColumn(parsed.headers, synonyms, used);
    if (col) used.add(col);
    return col;
  };

  // Order matters: name claims `load` before rating can, resolving the collision.
  const nameCol = resolve(COLS.name);
  const typeCol = resolve(COLS.type);
  const ratingCol = resolve(COLS.rating);
  const durationCol = resolve(COLS.duration);

  const cell = (row: Record<string, string>, col: string | null): string =>
    col ? (row[col] ?? '') : '';

  return parsed.rows
    .map((row) => {
      const name = cell(row, nameCol);
      const type = cell(row, typeCol);
      const rating = cell(row, ratingCol);
      const duration = cell(row, durationCol);
      return `${name}, ${type}, ${rating}, ${duration}`;
    })
    .join('; ');
}

/**
 * Deterministic CSV text → ParseLoadResult. Reuses parseCsv + parseLoadSchedule.
 * `systemVoltageV` is supplied by the caller; amp-denominated ratings with a
 * null voltage surface as `status: 'needsVoltage'` (never silently dropped).
 */
export function parseCsvLoadList(
  csvText: string,
  systemVoltageV: number | null,
): ParseLoadResult {
  return parseLoadSchedule(csvRowsToLoadSummary(parseCsv(csvText)), systemVoltageV);
}
