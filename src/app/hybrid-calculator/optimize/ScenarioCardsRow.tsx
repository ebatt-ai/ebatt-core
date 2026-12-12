'use client';

import { useMemo } from 'react';
import {
  DollarSign,
  Fuel,
  Shield,
  BarChart3,
  Leaf,
  Wallet,
  Zap,
} from 'lucide-react';
import type { ParetoSolution } from '@/lib/hybrid-calculator/optimizer/types';
import type { ScenarioCardData, OptimizedDesign } from './types';
import { toScenarioCard } from './types';

interface ScenarioCardsRowProps {
  curatedScenarios: ParetoSolution[];
  batteryUnitV: number;
  batteryUnitAh: number;
  selectedIndex: number | null;
  onSelect: (index: number) => void;
  onApply: (design: OptimizedDesign) => void;
  onGetQuote: (card: ScenarioCardData) => void;
  hasBattery: boolean;
}

const SCENARIO_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  'Lowest Cost': DollarSign,
  'Lowest Fuel': Fuel,
  'Highest Reliability': Shield,
  'Balanced': BarChart3,
  'Maximum Renewable': Leaf,
  'Budget Constrained': Wallet,
};

function formatCurrency(value: number): string {
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(0)}k`;
  return `$${value.toFixed(0)}`;
}

function ScenarioCard({
  card,
  isSelected,
  hasBattery,
  onSelect,
  onApply,
  onGetQuote,
}: {
  card: ScenarioCardData;
  isSelected: boolean;
  hasBattery: boolean;
  onSelect: () => void;
  onApply: () => void;
  onGetQuote: () => void;
}): React.ReactElement {
  const Icon = SCENARIO_ICONS[card.label] ?? Zap;

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onSelect(); }}
      className={`flex-shrink-0 w-64 p-4 rounded-lg border cursor-pointer transition-all ${
        isSelected
          ? 'border-blue-500 bg-blue-950/40 ring-1 ring-blue-500'
          : 'border-slate-700 bg-slate-900/50 hover:border-slate-500'
      }`}
    >
      {/* Header */}
      <div className="flex items-center gap-2 mb-3">
        <Icon className="w-4 h-4 text-blue-400" />
        <span className="text-sm font-semibold text-white truncate">{card.label}</span>
      </div>

      {/* Metrics */}
      <div className="space-y-1.5 text-xs">
        <div className="flex justify-between">
          <span className="text-slate-400">LCOE</span>
          <span className="text-white font-medium">${card.lcoe.toFixed(3)}/kWh</span>
        </div>
        <div className="flex justify-between">
          <span className="text-slate-400">Unsupplied</span>
          <span className="text-white font-medium">{card.unsuppliedPercent.toFixed(1)}%</span>
        </div>
        <div className="flex justify-between">
          <span className="text-slate-400">Renewable</span>
          <span className="text-white font-medium">{card.renewableFraction.toFixed(0)}%</span>
        </div>
        <div className="flex justify-between">
          <span className="text-slate-400">Capex</span>
          <span className="text-white font-medium">{formatCurrency(card.totalCapex)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-slate-400">Fuel Cost</span>
          <span className="text-white font-medium">{formatCurrency(card.annualFuelCost)}/yr</span>
        </div>
        {card.batteryCapacityKwh > 0 && (
          <div className="flex justify-between">
            <span className="text-slate-400">Battery</span>
            <span className="text-white font-medium">{card.batteryCapacityKwh.toFixed(1)} kWh</span>
          </div>
        )}
      </div>

      {/* Actions */}
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onApply(); }}
          className="flex-1 px-2 py-1.5 rounded text-xs bg-blue-600 text-white hover:bg-blue-500 transition-colors"
        >
          Apply
        </button>
        {hasBattery && card.batteryCapacityKwh > 0 && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onGetQuote(); }}
            className="flex-1 px-2 py-1.5 rounded text-xs bg-green-600 text-white hover:bg-green-500 transition-colors"
          >
            Get Quote
          </button>
        )}
      </div>
    </div>
  );
}

export function ScenarioCardsRow({
  curatedScenarios,
  batteryUnitV,
  batteryUnitAh,
  selectedIndex,
  onSelect,
  onApply,
  onGetQuote,
  hasBattery,
}: ScenarioCardsRowProps): React.ReactElement {
  const cards = useMemo(
    () => curatedScenarios.map((s, i) => toScenarioCard(s, i, batteryUnitV, batteryUnitAh)),
    [curatedScenarios, batteryUnitV, batteryUnitAh],
  );

  if (cards.length === 0) {
    return (
      <div className="p-4 rounded-lg border border-slate-700 bg-slate-900/50 text-sm text-slate-400">
        No curated scenarios found. Try adjusting constraints or changing the preset.
      </div>
    );
  }

  return (
    <div>
      <h3 className="text-sm font-medium text-slate-300 uppercase tracking-wider mb-3">
        Curated Scenarios
      </h3>
      <div className="flex gap-3 overflow-x-auto pb-2 -mx-1 px-1">
        {cards.map((card) => (
          <ScenarioCard
            key={card.index}
            card={card}
            isSelected={selectedIndex === card.index}
            hasBattery={hasBattery}
            onSelect={() => onSelect(card.index)}
            onApply={() => onApply(card.design)}
            onGetQuote={() => onGetQuote(card)}
          />
        ))}
      </div>
    </div>
  );
}
