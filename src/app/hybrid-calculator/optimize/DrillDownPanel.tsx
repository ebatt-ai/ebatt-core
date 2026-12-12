'use client';

import { X } from 'lucide-react';
import type { ParetoSolution } from '@/lib/hybrid-calculator/optimizer/types';
import { SummaryCards } from '@/components/hybrid/SummaryCards';
import { EnergyBalanceChart } from '@/components/hybrid/EnergyBalanceChart';
import type { OptimizedDesign } from './types';

interface DrillDownPanelProps {
  solution: ParetoSolution;
  topologyId: number;
  hasBattery: boolean;
  batteryUnitV: number;
  batteryUnitAh: number;
  onClose: () => void;
  onApply: (design: OptimizedDesign) => void;
  onGetQuote: () => void;
}

const CONTROL_MODE_NAMES: Record<number, string> = {
  1: 'Load Following',
  2: 'Cycle Charging',
  3: 'Combined Dispatch',
  4: 'Peak Shaving',
};

function extractDesign(solution: ParetoSolution): OptimizedDesign {
  return {
    pvPeakKw: typeof solution.design['pvPeakKw'] === 'number' ? solution.design['pvPeakKw'] : undefined,
    nBatt: typeof solution.design['nBatt'] === 'number' ? solution.design['nBatt'] : undefined,
    pGen: typeof solution.design['pGen'] === 'number' ? solution.design['pGen'] : undefined,
    controlMode: typeof solution.design['controlMode'] === 'number' ? solution.design['controlMode'] : undefined,
  };
}

function DesignGrid({ solution, batteryUnitV, batteryUnitAh }: {
  solution: ParetoSolution;
  batteryUnitV: number;
  batteryUnitAh: number;
}): React.ReactElement {
  const d = extractDesign(solution);
  const battKwh = d.nBatt != null ? (d.nBatt * batteryUnitV * batteryUnitAh) / 1000 : null;

  const items: { label: string; value: string }[] = [];
  if (d.pvPeakKw != null) items.push({ label: 'PV Capacity', value: `${d.pvPeakKw.toFixed(1)} kWp` });
  if (d.nBatt != null) items.push({ label: 'Batteries', value: `${d.nBatt} units` });
  if (battKwh != null && battKwh > 0) items.push({ label: 'Battery Capacity', value: `${battKwh.toFixed(1)} kWh` });
  if (d.pGen != null) items.push({ label: 'Generator', value: `${d.pGen.toFixed(1)} kW` });
  if (d.controlMode != null) items.push({ label: 'Control Mode', value: CONTROL_MODE_NAMES[d.controlMode] ?? `Mode ${d.controlMode}` });

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
      {items.map((item) => (
        <div key={item.label} className="p-2 rounded bg-slate-800/50">
          <span className="text-xs text-slate-400 block">{item.label}</span>
          <span className="text-sm text-white font-medium">{item.value}</span>
        </div>
      ))}
    </div>
  );
}

function P95Table({ solution }: { solution: ParetoSolution }): React.ReactElement {
  const entries = Object.entries(solution.p95Objectives);
  if (entries.length === 0) return <></>;

  const LABELS: Record<string, string> = {
    lcoe: 'LCOE ($/kWh)',
    unsuppliedPercent: 'Unsupplied (%)',
    renewableFraction: 'Renewable Fraction',
    totalCapex: 'Total Capex ($)',
    annualFuel: 'Annual Fuel ($/yr)',
  };

  return (
    <div>
      <h4 className="text-xs font-medium text-slate-400 uppercase tracking-wider mb-2">
        P95 Worst-Case Values
      </h4>
      <div className="grid grid-cols-2 gap-2 text-xs">
        {entries.map(([key, value]) => (
          <div key={key} className="flex justify-between p-1.5 rounded bg-slate-800/30">
            <span className="text-slate-400">{LABELS[key] ?? key}</span>
            <span className="text-amber-300 font-medium">{typeof value === 'number' ? value.toFixed(3) : String(value)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DrillDownPanel({
  solution,
  topologyId,
  hasBattery,
  batteryUnitV,
  batteryUnitAh,
  onClose,
  onApply,
  onGetQuote,
}: DrillDownPanelProps): React.ReactElement {
  const design = extractDesign(solution);
  const label = solution.scenarioLabel ?? 'Selected Solution';

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-label="Solution drill-down">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/60"
        onClick={onClose}
        role="presentation"
      />

      {/* Panel */}
      <div className="relative w-full max-w-lg bg-slate-950 border-l border-slate-700 overflow-y-auto">
        <div className="p-6 space-y-6">
          {/* Header */}
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-semibold text-white">{label}</h3>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded hover:bg-slate-800 transition-colors"
              aria-label="Close panel"
            >
              <X className="w-5 h-5 text-slate-400" />
            </button>
          </div>

          {/* Design variables */}
          <div>
            <h4 className="text-xs font-medium text-slate-400 uppercase tracking-wider mb-2">
              Design Variables
            </h4>
            <DesignGrid solution={solution} batteryUnitV={batteryUnitV} batteryUnitAh={batteryUnitAh} />
          </div>

          {/* Summary cards */}
          <SummaryCards summary={solution.meanSummary} topologyId={topologyId} />

          {/* Energy balance chart */}
          <div className="rounded-lg border border-slate-700 bg-slate-900/50 p-4">
            <EnergyBalanceChart summary={solution.meanSummary} topologyId={topologyId} />
          </div>

          {/* P95 values */}
          <P95Table solution={solution} />

          {/* Actions */}
          <div className="flex gap-3 pt-2 border-t border-slate-700">
            <button
              type="button"
              onClick={() => onApply(design)}
              className="flex-1 px-4 py-2 rounded-lg bg-blue-600 text-white font-medium hover:bg-blue-500 transition-colors text-sm"
            >
              Apply to Inputs
            </button>
            {hasBattery && (design.nBatt ?? 0) > 0 && (
              <button
                type="button"
                onClick={onGetQuote}
                className="flex-1 px-4 py-2 rounded-lg bg-green-600 text-white font-medium hover:bg-green-500 transition-colors text-sm"
              >
                Get Battery Quote
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
