'use client';

import { useState, useMemo, useCallback } from 'react';
import type { ParetoSolution } from '@/lib/hybrid-calculator/optimizer/types';
import type { CostModelConfig } from '@/lib/hybrid-calculator/cost-model/types';
import type { ScenarioCardData } from './types';
import type { SensitivityAdjustments } from './sensitivity';
import { recalculateSensitivityLCOE } from './sensitivity';

interface SensitivityTabProps {
  paretoFront: ParetoSolution[];
  curatedScenarios: ParetoSolution[];
  costConfig: CostModelConfig;
  batteryUnitV: number;
  batteryUnitAh: number;
  baseFuelPrice: number;
  baseCards: ScenarioCardData[];
}

interface SliderConfig {
  key: keyof SensitivityAdjustments;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  /** Multiplier to convert display value to internal value (e.g. 100 → 0.01 for %) */
  toInternal?: number;
}

function buildSliders(costConfig: CostModelConfig, baseFuelPrice: number): SliderConfig[] {
  return [
    {
      key: 'fuelPrice',
      label: 'Fuel Price',
      unit: '$/L',
      min: 0.5,
      max: 3.0,
      step: 0.1,
      defaultValue: baseFuelPrice,
    },
    {
      key: 'pvCostPerKWp',
      label: 'PV Capex',
      unit: '$/kWp',
      min: 200,
      max: 2000,
      step: 50,
      defaultValue: costConfig.pvCostPerKWp,
    },
    {
      key: 'battCostPerKWh',
      label: 'Battery Capex',
      unit: '$/kWh',
      min: 50,
      max: 500,
      step: 10,
      defaultValue: costConfig.battCostPerKWh,
    },
    {
      key: 'discountRate',
      label: 'Discount Rate',
      unit: '%',
      min: 0,
      max: 20,
      step: 0.5,
      defaultValue: costConfig.discountRate * 100,
      toInternal: 0.01,
    },
  ];
}

export function SensitivityTab({
  paretoFront,
  curatedScenarios,
  costConfig,
  batteryUnitV,
  batteryUnitAh,
  baseFuelPrice,
  baseCards,
}: SensitivityTabProps): React.ReactElement {
  const sliders = useMemo(
    () => buildSliders(costConfig, baseFuelPrice),
    [costConfig, baseFuelPrice],
  );

  const [values, setValues] = useState<Record<string, number>>(() => {
    const initial: Record<string, number> = {};
    for (const s of sliders) {
      initial[s.key] = s.defaultValue;
    }
    return initial;
  });

  const handleSliderChange = useCallback((key: string, val: number): void => {
    setValues((prev) => ({ ...prev, [key]: val }));
  }, []);

  const handleReset = useCallback((): void => {
    const reset: Record<string, number> = {};
    for (const s of sliders) {
      reset[s.key] = s.defaultValue;
    }
    setValues(reset);
  }, [sliders]);

  const adjustments: SensitivityAdjustments = useMemo(() => ({
    fuelPrice: values['fuelPrice'] ?? baseFuelPrice,
    pvCostPerKWp: values['pvCostPerKWp'] ?? costConfig.pvCostPerKWp,
    battCostPerKWh: values['battCostPerKWh'] ?? costConfig.battCostPerKWh,
    discountRate: (values['discountRate'] ?? costConfig.discountRate * 100) * 0.01,
  }), [values, baseFuelPrice, costConfig]);

  const adjustedCards = useMemo(
    () => recalculateSensitivityLCOE(curatedScenarios, costConfig, adjustments, batteryUnitV, batteryUnitAh),
    [curatedScenarios, costConfig, adjustments, batteryUnitV, batteryUnitAh],
  );

  // Build lookup of base LCOE by label for comparison
  const baseLcoeByLabel = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of baseCards) {
      map.set(c.label, c.lcoe);
    }
    return map;
  }, [baseCards]);

  const hasChanges = sliders.some((s) => values[s.key] !== s.defaultValue);

  return (
    <div className="p-4 rounded-lg border border-slate-700 bg-slate-900/50 space-y-5">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-slate-300 uppercase tracking-wider">
          Sensitivity Analysis
        </h3>
        {hasChanges && (
          <button
            type="button"
            onClick={handleReset}
            className="px-3 py-1 text-xs rounded bg-slate-700 text-slate-300 hover:bg-slate-600 transition-colors"
          >
            Reset
          </button>
        )}
      </div>

      {/* Sliders */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {sliders.map((s) => {
          const val = values[s.key] ?? s.defaultValue;
          return (
            <div key={s.key} className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor={`sens-${s.key}`} className="text-slate-400">{s.label}</label>
                <span className="text-white font-medium tabular-nums">
                  {s.key === 'discountRate' ? val.toFixed(1) : val.toFixed(s.step < 1 ? 1 : 0)} {s.unit}
                </span>
              </div>
              <input
                id={`sens-${s.key}`}
                type="range"
                min={s.min}
                max={s.max}
                step={s.step}
                value={val}
                onChange={(e) => handleSliderChange(s.key, parseFloat(e.target.value))}
                className="w-full h-1.5 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-blue-500"
              />
              <div className="flex justify-between text-[10px] text-slate-600">
                <span>{s.min}{s.unit}</span>
                <span>{s.max}{s.unit}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Comparison table */}
      {adjustedCards.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-700 text-slate-400">
                <th className="text-left py-2 pr-3">Scenario</th>
                <th className="text-right py-2 px-2">Original LCOE</th>
                <th className="text-right py-2 px-2">Adjusted LCOE</th>
                <th className="text-right py-2 pl-2">Delta</th>
              </tr>
            </thead>
            <tbody>
              {adjustedCards.map((card) => {
                const baseLcoe = baseLcoeByLabel.get(card.label) ?? card.lcoe;
                const delta = card.lcoe - baseLcoe;
                const deltaColor = delta > 0.001
                  ? 'text-red-400'
                  : delta < -0.001
                    ? 'text-green-400'
                    : 'text-slate-500';
                return (
                  <tr key={card.label} className="border-b border-slate-800">
                    <td className="py-1.5 pr-3 text-slate-300">{card.label}</td>
                    <td className="py-1.5 px-2 text-right text-slate-400 tabular-nums">
                      ${baseLcoe.toFixed(3)}/kWh
                    </td>
                    <td className="py-1.5 px-2 text-right text-white font-medium tabular-nums">
                      ${card.lcoe.toFixed(3)}/kWh
                    </td>
                    <td className={`py-1.5 pl-2 text-right tabular-nums ${deltaColor}`}>
                      {delta >= 0 ? '+' : ''}{delta.toFixed(3)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {adjustedCards.length === 0 && (
        <p className="text-xs text-slate-500">No curated scenarios to analyze.</p>
      )}
    </div>
  );
}
