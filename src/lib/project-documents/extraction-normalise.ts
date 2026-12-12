/**
 * Deterministic post-extraction normalisation (EBATT-BUGFIX-3272).
 * Pure: no I/O, no clock, no environment; returns a new object and never mutates its input.
 */

import type { ProjectType } from './types';

const AMP_DECIMALS = 100;
const TRIPPING_MAX_LENGTH = 150;

function isPositiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/** A loadSummary entry whose first token says "trip" and whose second token is "momentary". */
function isTripEntry(entry: string): boolean {
  const tokens = entry.split(',').map((token) => token.trim());
  return /\btrip/i.test(tokens[0] ?? '') && (tokens[1] ?? '').toLowerCase() === 'momentary';
}

/**
 * Rebuild the breaker trip-coil sentence from loadSummary's momentary trip entries.
 * Returns undefined when loadSummary is not a string or states no such entry.
 */
function deriveCircuitBreakerTripping(loadSummary: unknown): string | undefined {
  if (typeof loadSummary !== 'string') return undefined;
  const entries = loadSummary
    .split(';')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '' && isTripEntry(entry));
  if (entries.length === 0) return undefined;
  const joined = entries.join('; ');
  if (joined.length <= TRIPPING_MAX_LENGTH) return joined;
  const kept: string[] = [];
  for (const entry of entries) {
    const candidate = [...kept, entry].join('; ');
    if (candidate.length > TRIPPING_MAX_LENGTH) break;
    kept.push(entry);
  }
  return kept.length > 0 ? kept.join('; ') : entries[0].slice(0, TRIPPING_MAX_LENGTH);
}

/**
 * Apply the deterministic fixes the extraction model must not make itself:
 * - a watt-stated continuous load becomes amps at the stated voltage
 *   (Math.round((W / V) * 100) / 100, so 2500 W at 108 V → 23.15);
 * - a single-item acceptableChemistries is deleted (the prompt only sets it
 *   when more than one chemistry is permitted);
 * - a substation circuitBreakerTripping is filled from loadSummary's momentary
 *   "… trip …" entries when the model left the field missing, non-string or blank,
 *   so field presence does not depend on sampling (#3317); a non-empty model value
 *   is never rewritten.
 *
 * @param params - Extracted parameters from either extraction path
 * @param projectType - Classified project type; the trip-coil rule runs only for 'substation'
 * @returns A new object; `params` is unchanged
 */
export function normaliseExtractedParams(
  params: Record<string, unknown>,
  projectType?: ProjectType,
): Record<string, unknown> {
  const normalised: Record<string, unknown> = { ...params };

  const watts = normalised.totalContinuousLoadWatts;
  const volts = normalised.systemVoltage;
  if (isPositiveFinite(watts) && isPositiveFinite(volts)) {
    normalised.totalContinuousLoad = Math.round((watts / volts) * AMP_DECIMALS) / AMP_DECIMALS;
  }

  if (Array.isArray(normalised.acceptableChemistries) && normalised.acceptableChemistries.length <= 1) {
    delete normalised.acceptableChemistries;
  }

  if (projectType === 'substation') {
    const current = normalised.circuitBreakerTripping;
    const hasModelValue = typeof current === 'string' && current.trim() !== '';
    if (!hasModelValue) {
      const derived = deriveCircuitBreakerTripping(normalised.loadSummary);
      if (derived !== undefined) {
        normalised.circuitBreakerTripping = derived;
      } else {
        delete normalised.circuitBreakerTripping;
      }
    }
  }

  return normalised;
}
