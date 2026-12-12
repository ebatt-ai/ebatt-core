/**
 * Shared chemistry normalization helpers for deliverable content modules.
 * Extracted to avoid duplication across installation-content, hazmat-content, shipping-content.
 */

import { toCalculatorType } from '@/lib/batteries/chemistry-map';

export const DEFAULT_BATTERY_TYPE = 'vrla';

/** Normalize chemistry string to calculator type (vrla | vla | lithium | nicad). */
export function mapChemistry(chemistry: string | null | undefined): string {
  if (!chemistry) return DEFAULT_BATTERY_TYPE;
  const mapped = toCalculatorType(chemistry);
  if (mapped) return mapped;

  const lower = chemistry.toLowerCase();
  if (lower.includes('vrla') || lower.includes('agm') || lower.includes('gel')) return 'vrla';
  if (lower.includes('vla') || lower.includes('flooded') || lower.includes('wet')) return 'vla';
  if (lower.includes('lifepo4') || lower.includes('lithium') || lower.includes('lfp')) return 'lithium';
  if (lower.includes('nicd') || lower.includes('nicad') || lower.includes('nickel')) return 'nicad';
  return DEFAULT_BATTERY_TYPE;
}
