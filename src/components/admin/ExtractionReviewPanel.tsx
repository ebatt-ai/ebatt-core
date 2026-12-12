"use client";

import type {
  ExtractedBatteryInput,
  ExtractedDischargeRateInput,
} from "@/lib/import-export/extraction-schemas";

interface ExtractionSummary {
  extractionId: number;
  manufacturer: { name: string; country?: string };
  confidence: number;
  warnings: string[];
}

interface ExtractionReviewPanelProps {
  extraction: ExtractionSummary;
  batteries: ExtractedBatteryInput[];
  dischargeRates: ExtractedDischargeRateInput[];
  onRemoveBattery: (index: number) => void;
  onRemoveDischargeRate: (index: number) => void;
  onApprove: () => void;
  onBack: () => void;
  approveDisabled: boolean;
}

function confidenceBadge(confidence: number): string {
  if (confidence >= 0.8) return "bg-green-900/40 border-green-600/40 text-green-200";
  if (confidence >= 0.5) return "bg-amber-900/40 border-amber-600/40 text-amber-200";
  return "bg-red-900/40 border-red-600/40 text-red-200";
}

export default function ExtractionReviewPanel({
  extraction, batteries, dischargeRates,
  onRemoveBattery, onRemoveDischargeRate, onApprove, onBack, approveDisabled,
}: ExtractionReviewPanelProps): React.ReactElement {
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-lg font-semibold">Review Extracted Data</h2>
        <span className={`text-xs px-2 py-0.5 rounded border ${confidenceBadge(extraction.confidence)}`}>
          Confidence: {(extraction.confidence * 100).toFixed(0)}%
        </span>
      </div>
      <p className="text-sm text-slate-400 mb-3">Manufacturer: {extraction.manufacturer.name}</p>
      {extraction.warnings.length > 0 && (
        <details className="mb-4">
          <summary className="text-sm text-amber-300 cursor-pointer">
            {extraction.warnings.length} warning{extraction.warnings.length !== 1 ? "s" : ""}
          </summary>
          <ul className="mt-1 text-xs text-amber-200 list-disc pl-4">
            {extraction.warnings.map((w, i) => <li key={i}>{w}</li>)}
          </ul>
        </details>
      )}
      <h3 className="text-sm font-medium text-slate-300 mb-2">Batteries ({batteries.length})</h3>
      {batteries.length === 0 ? (
        <p className="text-sm text-slate-400 mb-4">No batteries extracted. Cannot approve.</p>
      ) : (
        <div className="overflow-x-auto mb-4">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-700 text-left text-slate-400">
                <th className="px-2 py-1">Model</th><th className="px-2 py-1">Chemistry</th>
                <th className="px-2 py-1">V</th><th className="px-2 py-1">Ah</th>
                <th className="px-2 py-1">Dims (mm)</th><th className="px-2 py-1"></th>
              </tr>
            </thead>
            <tbody>
              {batteries.map((b, i) => (
                <tr key={i} className="border-b border-slate-800">
                  <td className="px-2 py-1 text-slate-100">{b.model_name}</td>
                  <td className="px-2 py-1 text-slate-300">{b.chemistry}</td>
                  <td className="px-2 py-1 text-slate-300">{b.nominal_voltage}</td>
                  <td className="px-2 py-1 text-slate-300">{b.nominal_capacity_ah}</td>
                  <td className="px-2 py-1 text-slate-400">{b.length_mm}x{b.width_mm}x{b.height_mm}</td>
                  <td className="px-2 py-1">
                    <button onClick={() => onRemoveBattery(i)}
                      className="text-red-400 hover:text-red-300 min-h-[44px]" title="Remove">x</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h3 className="text-sm font-medium text-slate-300 mb-2">Discharge Rates ({dischargeRates.length})</h3>
      {dischargeRates.length > 0 && (
        <div className="overflow-x-auto mb-4">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-700 text-left text-slate-400">
                <th className="px-2 py-1">Model</th><th className="px-2 py-1">End V/cell</th>
                <th className="px-2 py-1">Duration (min)</th><th className="px-2 py-1">Amps</th>
                <th className="px-2 py-1"></th>
              </tr>
            </thead>
            <tbody>
              {dischargeRates.map((dr, i) => (
                <tr key={i} className="border-b border-slate-800">
                  <td className="px-2 py-1 text-slate-100">{dr.model_name}</td>
                  <td className="px-2 py-1 text-slate-300">{dr.end_voltage_vpc}</td>
                  <td className="px-2 py-1 text-slate-300">{dr.duration_minutes}</td>
                  <td className="px-2 py-1 text-slate-300">{dr.amps}</td>
                  <td className="px-2 py-1">
                    <button onClick={() => onRemoveDischargeRate(i)}
                      className="text-red-400 hover:text-red-300 min-h-[44px]" title="Remove">x</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex gap-3 mt-4">
        <button onClick={onApprove} disabled={approveDisabled}
          className="px-4 py-2 bg-green-700 hover:bg-green-600 text-white rounded disabled:opacity-50 min-h-[44px]">
          Approve & Import
        </button>
        <button onClick={onBack}
          className="px-4 py-2 bg-slate-700 hover:bg-slate-600 text-slate-200 rounded min-h-[44px]">
          Back to Upload
        </button>
      </div>
    </div>
  );
}
