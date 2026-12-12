'use client';

/**
 * AttributionPopover — dialog listing every CostAttribution with columns
 * Field / Source / Effective Date / Confidence. Click-outside closes.
 *
 * EBATT-227 Sprint 3 (FR-cost-8).
 */
import { useEffect, useRef } from 'react';
import type { CostAttribution } from '@/lib/hybrid-calculator/cost-model/cost-data-types';

interface AttributionPopoverProps {
  attributions: CostAttribution[];
  onClose: () => void;
}

const FIELD_LABELS: Record<string, string> = {
  pvCostPerKWp: 'PV $/kWp',
  battCostPerKWh: 'Battery $/kWh',
  genCostPerKW: 'Generator $/kW',
  bosMultiplier: 'BOS multiplier',
  discountRate: 'Discount rate',
  projectLifetimeYears: 'Project lifetime',
  batteryLifetimeYears: 'Battery lifetime',
  pvOMPercent: 'PV O&M %',
  battOMPercent: 'Battery O&M %',
  genOMPerHour: 'Gen O&M $/hr',
  genOMPercent: 'Gen O&M %',
};

function fieldLabel(field: string): string {
  return FIELD_LABELS[field] ?? field;
}

export function AttributionPopover({
  attributions,
  onClose,
}: AttributionPopoverProps): React.ReactElement {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function handleClick(event: MouseEvent): void {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        onClose();
      }
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [onClose]);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Cost source attribution"
      className="hybrid-attribution-popover absolute z-20 mt-1 w-[26rem] max-w-[90vw] rounded-lg border border-slate-700 bg-slate-900 p-3 shadow-lg"
    >
      <div className="hybrid-attribution-popover__header mb-2 flex items-center justify-between">
        <span className="hybrid-attribution-popover__heading text-xs font-semibold uppercase tracking-wide text-slate-400">
          Source attribution
        </span>
        <button
          type="button"
          onClick={onClose}
          className="hybrid-attribution-popover__close text-xs text-slate-400 hover:text-white"
          aria-label="Close attribution popover"
        >
          ✕
        </button>
      </div>
      <table className="hybrid-attribution-popover__table w-full text-left text-xs text-slate-300">
        <thead>
          <tr className="hybrid-attribution-popover__thead-row text-[10px] uppercase tracking-wide text-slate-500">
            <th className="py-1 pr-2">Field</th>
            <th className="py-1 pr-2">Source</th>
            <th className="py-1 pr-2">Effective</th>
            <th className="py-1">Confidence</th>
          </tr>
        </thead>
        <tbody>
          {attributions.map((a) => (
            <tr key={`${a.field}-${a.source}`} className="hybrid-attribution-popover__row border-t border-slate-800">
              <td className="py-1 pr-2 text-slate-200">{fieldLabel(String(a.field))}</td>
              <td className="py-1 pr-2">{a.source}</td>
              <td className="py-1 pr-2 font-mono">{a.effectiveDate}</td>
              <td className="hybrid-attribution-popover__confidence-cell py-1 capitalize" data-confidence={String(a.confidence)}>{a.confidence}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
