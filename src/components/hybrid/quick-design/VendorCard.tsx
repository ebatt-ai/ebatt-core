'use client';

import type { ManufacturerMatch } from '@ebatt/types';

interface VendorCardProps {
  vendor: ManufacturerMatch;
  onRequestQuote: (manufacturerId: number) => void;
}

export function VendorCard({ vendor, onRequestQuote }: VendorCardProps): React.ReactElement {
  // EBATT-773: a null score means nothing ranked this vendor; print no percentage.
  const scorePercent =
    vendor.relevanceScore === null ? null : Math.round(vendor.relevanceScore * 100);

  return (
    <div className="rounded-lg border border-slate-700 bg-slate-800/40 p-3 space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-white">{vendor.manufacturerName}</span>
        {scorePercent !== null && (
          <span className="text-xs text-slate-400">{scorePercent}% match</span>
        )}
      </div>

      {/* Score bar */}
      {scorePercent !== null && (
        <div className="h-1.5 rounded-full bg-slate-700 overflow-hidden">
          <div
            className="h-full rounded-full bg-blue-500 transition-all"
            style={{ width: `${scorePercent}%` }}
          />
        </div>
      )}

      {/* Match reasons */}
      <div className="flex flex-wrap gap-1">
        {vendor.matchReasons.map((reason: string) => (
          <span key={reason} className="text-xs px-1.5 py-0.5 rounded bg-slate-700 text-slate-300">
            {reason}
          </span>
        ))}
      </div>

      <button
        type="button"
        onClick={() => onRequestQuote(vendor.manufacturerId)}
        className="w-full mt-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-500 transition-colors"
      >
        Request Quote
      </button>
    </div>
  );
}
