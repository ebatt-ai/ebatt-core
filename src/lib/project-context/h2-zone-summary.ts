/**
 * EBATT-245 (Design Studio P02): H2 zone result summary.
 *
 * The full H2VisualizationResult carries a ConcentrationGrid of up to 2,500
 * cells (~200 KB worst-case). Persisting it blows the D1 JSON discipline; the
 * grid recomputes client-side from the pure zone calculator. Only this <2 KB
 * summary is ever written to project_contexts.h2_zone_result_json.
 */
import type { H2VisualizationResult, ZoneSummary } from '../h2-visualization/types';

/** Persisted form of an H2 zone result — summary only, never the cell grid. */
export interface H2ZoneSummary {
  zoneSummary: ZoneSummary[];
  isCompliant: boolean;
  maxConcentration: number;
  inputsHash: string;
}

/**
 * Deterministic, Workers-safe string hash (cyrb53). No Node builtins, no async.
 * Assumes a stable-key-order input object (this module always passes one).
 */
export function stableHash(value: unknown): string {
  const str = JSON.stringify(value) ?? '';
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

/**
 * Reduce a full H2VisualizationResult to its persisted summary.
 *
 * When the caller does not yet hold the raw H2VisualizationInput (P02-era),
 * inputsHash defaults to a hash of the summary core — a change-detection
 * token, not a raw-input hash; P04 passes a true input hash once it owns the
 * input object.
 */
export function summariseH2ZoneResult(
  result: H2VisualizationResult,
  inputsHash?: string,
): H2ZoneSummary {
  const core = {
    zoneSummary: result.zoneSummary,
    isCompliant: result.isCompliant,
    maxConcentration: result.grid.maxConcentration,
  };
  return { ...core, inputsHash: inputsHash ?? stableHash(core) };
}
