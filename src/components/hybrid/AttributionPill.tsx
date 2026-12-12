'use client';

/**
 * AttributionPill — small badge showing the source + confidence of a resolved
 * cost-model field. Click toggles the shared AttributionPopover in the parent.
 *
 * EBATT-227 Sprint 3 (FR-cost-8). Style mirrors EBATT-218's sealed-pill in
 * DocumentsCard.tsx (bg-blue-50 text-blue-700) at confidence='medium'; emerald
 * at 'high', amber at 'low'.
 */
import type { CostConfidence } from '@/lib/hybrid-calculator/cost-model/cost-data-types';

interface AttributionPillProps {
  confidence: CostConfidence;
  source: string;
  onClick?: () => void;
  ariaExpanded?: boolean;
  ariaLabel?: string;
}

const COLOURS: Record<CostConfidence, string> = {
  high: 'bg-emerald-50 text-emerald-700',
  medium: 'bg-blue-50 text-blue-700',
  low: 'bg-amber-50 text-amber-700',
};

export function AttributionPill({
  confidence,
  source,
  onClick,
  ariaExpanded,
  ariaLabel,
}: AttributionPillProps): React.ReactElement {
  return (
    <button
      type="button"
      role="button"
      aria-expanded={ariaExpanded ?? false}
      aria-label={ariaLabel ?? `Source: ${source} (${confidence} confidence)`}
      onClick={onClick}
      className={`hybrid-attribution-pill inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${COLOURS[confidence]}`}
      data-confidence={confidence}
    >
      <span className="hybrid-attribution-pill__source">{source}</span>
    </button>
  );
}
