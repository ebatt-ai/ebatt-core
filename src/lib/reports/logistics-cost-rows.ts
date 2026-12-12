/**
 * Landed-cost table rows for the design-package PDF (EBATT-814).
 * Client-safe: type-only imports, no runtime server module.
 */
import type { ReportTableRow } from './types';
import type { LandedCostBreakdown } from '@/lib/logistics/types';

export function formatLandedCostAmount(amount: number | null): string {
  return amount == null
    ? 'not estimated'
    : `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function buildLandedCostRows(lc: LandedCostBreakdown): ReportTableRow[] {
  return lc.lineItems.map((item) => ({
    component: item.component,
    amount: formatLandedCostAmount(item.amount),
    description: item.description,
  }));
}
