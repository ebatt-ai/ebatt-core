'use client';

import type { OptimizationResult } from '@/lib/hybrid-calculator/optimizer/types';
import type { CostModelConfig } from '@/lib/hybrid-calculator/cost-model/types';
import type { OptimizedDesign, ScenarioCardData } from './types';
import { ScenarioCardsRow } from './ScenarioCardsRow';
import { ParetoScatter } from './ParetoScatter';
import { SensitivityTab } from './SensitivityTab';

interface ResultsSectionProps {
  result: OptimizationResult;
  selectedSolutionIdx: number | null;
  costConfig: CostModelConfig;
  baseCards: ScenarioCardData[];
  batteryUnitV: number;
  batteryUnitAh: number;
  baseFuelPrice: number;
  hasBattery: boolean;
  onSelectCurated: (index: number) => void;
  onApply: (design: OptimizedDesign) => void;
  onGetQuoteFromCard: (card: ScenarioCardData) => void;
  onSelectSolution: (index: number) => void;
}

export function ResultsSection({
  result,
  selectedSolutionIdx,
  costConfig,
  baseCards,
  batteryUnitV,
  batteryUnitAh,
  baseFuelPrice,
  hasBattery,
  onSelectCurated,
  onApply,
  onGetQuoteFromCard,
  onSelectSolution,
}: ResultsSectionProps): React.ReactElement {
  return (
    <div className="space-y-6">
      {/* Summary stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
        <div className="p-3 rounded-lg bg-slate-900/50 border border-slate-700">
          <span className="text-slate-400 text-xs">Pareto Solutions</span>
          <div className="text-white font-medium">{result.paretoFront.length}</div>
        </div>
        <div className="p-3 rounded-lg bg-slate-900/50 border border-slate-700">
          <span className="text-slate-400 text-xs">Curated Scenarios</span>
          <div className="text-white font-medium">{result.curatedScenarios.length}</div>
        </div>
        <div className="p-3 rounded-lg bg-slate-900/50 border border-slate-700">
          <span className="text-slate-400 text-xs">Evaluations</span>
          <div className="text-white font-medium">{result.totalEvaluations.toLocaleString()}</div>
        </div>
        <div className="p-3 rounded-lg bg-slate-900/50 border border-slate-700">
          <span className="text-slate-400 text-xs">Runtime</span>
          <div className="text-white font-medium">{(result.runtimeMs / 1000).toFixed(1)}s</div>
        </div>
      </div>

      {/* Curated scenario cards */}
      <ScenarioCardsRow
        curatedScenarios={result.curatedScenarios}
        batteryUnitV={batteryUnitV}
        batteryUnitAh={batteryUnitAh}
        selectedIndex={selectedSolutionIdx}
        onSelect={onSelectCurated}
        onApply={onApply}
        onGetQuote={onGetQuoteFromCard}
        hasBattery={hasBattery}
      />

      {/* Pareto scatter chart */}
      <ParetoScatter
        paretoFront={result.paretoFront}
        curatedScenarios={result.curatedScenarios}
        selectedIndex={selectedSolutionIdx}
        onSelectSolution={onSelectSolution}
      />

      {/* Sensitivity analysis */}
      <SensitivityTab
        paretoFront={result.paretoFront}
        curatedScenarios={result.curatedScenarios}
        costConfig={costConfig}
        batteryUnitV={batteryUnitV}
        batteryUnitAh={batteryUnitAh}
        baseFuelPrice={baseFuelPrice}
        baseCards={baseCards}
      />
    </div>
  );
}
