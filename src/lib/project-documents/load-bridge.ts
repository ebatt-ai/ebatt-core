/**
 * Load-list → ProjectContext LoadStep bridge (EBATT-249, Sprint 1).
 *
 * Pure parser for the two flattened extraction load-string formats
 * (extraction-schemas.ts:20-21, 61-62):
 *   - loadSummary:         "name, type, rating, [duration[, startMinute]]"  (rating in A, W or kW)
 *   - loadScheduleSummary: "start-endmin: loadA"             (period gives duration and start)
 *
 * Amps→kW requires the DC system voltage (kW = A × V / 1000); when an
 * amp-denominated load is present and the voltage is unknown the parser never
 * guesses — it returns a typed `needsVoltage` result. Entries that cannot
 * become a schema-valid step (no duration, end <= start, zero rating, unknown
 * unit, empty name, garbage) are skipped and counted, never defaulted:
 * loadStepSchema (schemas.ts:41-45) is strict with positive
 * durationMinutes/loadKw and a non-empty label.
 */
import type { LoadStep as PcLoadStep } from '@/lib/project-context/types';

/** A parsed PC-shaped step plus provenance (in-memory only — never persisted). */
export interface ParsedLoadStep extends PcLoadStep {
  source: 'extracted';
  /** Absolute start minute when the document states it; never persisted. */
  startMinute?: number;
  /** The summary entry's stated type; absent for period entries. */
  kind?: 'continuous' | 'non_continuous' | 'momentary';
}

/** Discriminated result so callers can branch on the voltage gap explicitly. */
export type ParseLoadResult =
  | { status: 'ok'; steps: ParsedLoadStep[]; skippedCount: number }
  | { status: 'needsVoltage'; steps: ParsedLoadStep[]; ampsOnlyCount: number; skippedCount: number }
  | { status: 'empty' };

// loadScheduleSummary period entry, e.g. "0-1min: 350A". Anchored and more
// specific than the summary grammar, so it is tried first.
const PERIOD_ENTRY = /^\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*min\s*:\s*(\d+(?:\.\d+)?)\s*a\s*$/i;

// Rating with unit. kW is matched before W (suffix overlap), then A.
const RATING = /^(\d+(?:\.\d+)?)\s*(kW|W|A)$/i;

// Duration part: a number with an optional minutes/hours/seconds suffix. A
// bare number stays minutes; anything else is left for the caller to skip.
const DURATION = /^(\d+(?:\.\d+)?)\s*(minutes|minute|mins|min|m|hours|hour|hrs|hr|h|seconds|second|secs|sec|s)?$/i;

type SummaryParse =
  | { kind: 'ok'; step: ParsedLoadStep }
  | { kind: 'needsVoltage' }
  | { kind: 'skipped' };

/** Parse one loadSummary entry: "name, type, rating, [duration[, startMinute]]". */
function parseSummaryEntry(entry: string, systemVoltageV: number | null): SummaryParse {
  const parts = entry.split(',').map((p) => p.trim());
  // Documented grammar is 3 to 5 comma-separated parts (the 5th the start minute).
  if (parts.length < 3 || parts.length > 5) return { kind: 'skipped' };

  const [name, rawKind, ratingRaw, durationRaw, startRaw] = parts;
  if (name.length === 0) return { kind: 'skipped' };
  const rating = RATING.exec(ratingRaw);
  if (!rating) return { kind: 'skipped' };

  // Duration-less entry → skip-and-count; nothing to default from.
  const duration = durationRaw === undefined ? null : DURATION.exec(durationRaw);
  if (!duration) return { kind: 'skipped' };
  const amount = Number(duration[1]);
  const durationUnit = (duration[2] ?? 'min').toLowerCase();
  const durationMinutes = durationUnit.startsWith('h') ? amount * 60 : durationUnit.startsWith('s') ? amount / 60 : amount;
  if (durationMinutes <= 0) return { kind: 'skipped' };

  // A stated start minute must be a plain non-negative number; a malformed token
  // skips the entry rather than inventing one.
  let startMinute: number | undefined;
  if (startRaw !== undefined) {
    if (!/^\d+(?:\.\d+)?$/.test(startRaw)) return { kind: 'skipped' };
    startMinute = Number(startRaw);
  }
  const kind = (['continuous', 'non_continuous', 'momentary'] as const)
    .find((k) => k === rawKind.toLowerCase());

  const value = Number(rating[1]);
  const unit = rating[2].toLowerCase();
  let loadKw: number;
  if (unit === 'kw') loadKw = value;
  else if (unit === 'w') loadKw = value / 1000;
  else if (systemVoltageV == null) return { kind: 'needsVoltage' }; // amps, no voltage
  else loadKw = (value * systemVoltageV) / 1000;
  if (loadKw <= 0) return { kind: 'skipped' };

  return {
    kind: 'ok',
    step: {
      durationMinutes,
      loadKw,
      label: name,
      source: 'extracted',
      ...(startMinute !== undefined ? { startMinute } : {}),
      ...(kind ? { kind } : {}),
    },
  };
}

/**
 * Parse a flattened extraction load string into PC load steps.
 *
 * Result precedence: any unconvertible amp-denominated entry → `needsVoltage`
 * (carrying the watt-derived steps it could resolve plus both counts); no
 * steps AND no skips → `empty`; otherwise `ok` (so all-garbage input yields
 * `ok` with empty steps and a non-zero skippedCount — callers surface it).
 */
export function parseLoadSchedule(
  input: string,
  systemVoltageV: number | null,
): ParseLoadResult {
  const entries = input.split(';').map((e) => e.trim()).filter(Boolean);
  if (entries.length === 0) return { status: 'empty' };

  const steps: ParsedLoadStep[] = [];
  let ampsOnly = 0;
  let skipped = 0;

  for (const entry of entries) {
    const period = PERIOD_ENTRY.exec(entry);
    if (period) {
      const [start, end, amps] = [Number(period[1]), Number(period[2]), Number(period[3])];
      // Structural defects skip regardless of voltage: a 0-duration or 0-kW
      // step would violate the strict loadStepSchema downstream.
      if (end <= start || amps <= 0) skipped++;
      else if (systemVoltageV == null) ampsOnly++;
      else {
        steps.push({
          durationMinutes: end - start,
          loadKw: (amps * systemVoltageV) / 1000,
          label: `${start}-${end}min`,
          source: 'extracted',
          startMinute: start,
        });
      }
      continue;
    }

    const parsed = parseSummaryEntry(entry, systemVoltageV);
    if (parsed.kind === 'ok') steps.push(parsed.step);
    else if (parsed.kind === 'needsVoltage') ampsOnly++;
    else skipped++;
  }

  if (ampsOnly > 0) {
    return { status: 'needsVoltage', steps, ampsOnlyCount: ampsOnly, skippedCount: skipped };
  }
  if (steps.length === 0 && skipped === 0) return { status: 'empty' };
  return { status: 'ok', steps, skippedCount: skipped };
}
