'use client';

import type { CostModelConfig } from '@/lib/hybrid-calculator/cost-model/types';
import type { OptimizationPreset, ConstraintInputs } from './types';

interface CostConstraintPanelProps {
  costConfig: CostModelConfig;
  constraints: ConstraintInputs;
  preset: OptimizationPreset;
  disabled: boolean;
  onCostChange: (field: keyof CostModelConfig, value: number) => void;
  onConstraintChange: (field: keyof ConstraintInputs, value: number | null) => void;
  onPresetChange: (preset: OptimizationPreset) => void;
}

interface NumberFieldProps {
  label: string;
  value: number;
  unit: string;
  step?: number;
  min?: number;
  disabled: boolean;
  onChange: (v: number) => void;
}

function NumberField({ label, value, unit, step = 1, min = 0, disabled, onChange }: NumberFieldProps): React.ReactElement {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-slate-400">{label}</span>
      <div className="flex items-center gap-1">
        <input
          type="number"
          value={value}
          step={step}
          min={min}
          disabled={disabled}
          onChange={(e) => onChange(parseFloat(e.target.value) || 0)}
          className="w-full px-2 py-1.5 rounded bg-slate-800 border border-slate-600 text-sm text-white disabled:opacity-50"
        />
        <span className="text-xs text-slate-500 whitespace-nowrap">{unit}</span>
      </div>
    </label>
  );
}

const PRESET_OPTIONS: { value: OptimizationPreset; label: string; description: string }[] = [
  { value: 'economy', label: 'Economy', description: 'Minimize cost, acceptable reliability' },
  { value: 'reliability', label: 'Reliability', description: 'Maximize reliability, then cost' },
  { value: 'balanced', label: 'Balanced', description: 'Cost + reliability + renewables' },
];

export function CostConstraintPanel({
  costConfig,
  constraints,
  preset,
  disabled,
  onCostChange,
  onConstraintChange,
  onPresetChange,
}: CostConstraintPanelProps): React.ReactElement {
  return (
    <div className="space-y-4">
      {/* Preset selector */}
      <div>
        <span className="text-xs font-medium text-slate-300 uppercase tracking-wider">Optimization Preset</span>
        <div className="mt-2 grid grid-cols-3 gap-2">
          {PRESET_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              disabled={disabled}
              onClick={() => onPresetChange(opt.value)}
              className={`p-2 rounded-lg border text-left transition-colors ${
                preset === opt.value
                  ? 'border-blue-500 bg-blue-950/50 text-blue-300'
                  : 'border-slate-700 bg-slate-900 text-slate-400 hover:border-slate-500'
              } disabled:opacity-50 disabled:cursor-not-allowed`}
            >
              <div className="text-sm font-medium">{opt.label}</div>
              <div className="text-xs mt-0.5 opacity-70">{opt.description}</div>
            </button>
          ))}
        </div>
      </div>

      {/* Cost assumptions */}
      <div>
        <span className="text-xs font-medium text-slate-300 uppercase tracking-wider">Cost Assumptions</span>
        <div className="mt-2 grid grid-cols-2 gap-3">
          <NumberField
            label="PV Cost"
            value={costConfig.pvCostPerKWp}
            unit="$/kWp"
            step={50}
            disabled={disabled}
            onChange={(v) => onCostChange('pvCostPerKWp', v)}
          />
          <NumberField
            label="Battery Cost"
            value={costConfig.battCostPerKWh}
            unit="$/kWh"
            step={25}
            disabled={disabled}
            onChange={(v) => onCostChange('battCostPerKWh', v)}
          />
          <NumberField
            label="Generator Cost"
            value={costConfig.genCostPerKW}
            unit="$/kW"
            step={50}
            disabled={disabled}
            onChange={(v) => onCostChange('genCostPerKW', v)}
          />
          <NumberField
            label="Discount Rate"
            value={costConfig.discountRate * 100}
            unit="%"
            step={0.5}
            disabled={disabled}
            onChange={(v) => onCostChange('discountRate', v / 100)}
          />
          <NumberField
            label="BOS Multiplier"
            value={costConfig.bosMultiplier * 100}
            unit="%"
            step={1}
            disabled={disabled}
            onChange={(v) => onCostChange('bosMultiplier', v / 100)}
          />
          <NumberField
            label="Project Lifetime"
            value={costConfig.projectLifetimeYears}
            unit="years"
            step={1}
            disabled={disabled}
            onChange={(v) => onCostChange('projectLifetimeYears', v)}
          />
        </div>
      </div>

      {/* Constraints */}
      <div>
        <span className="text-xs font-medium text-slate-300 uppercase tracking-wider">Constraints</span>
        <div className="mt-2 grid grid-cols-2 gap-3">
          <NumberField
            label="Max Unsupplied"
            value={constraints.maxUnsuppliedPercent}
            unit="%"
            step={0.5}
            disabled={disabled}
            onChange={(v) => onConstraintChange('maxUnsuppliedPercent', v)}
          />
          <NumberField
            label="Min Renewable"
            value={constraints.minRenewableFraction * 100}
            unit="%"
            step={5}
            disabled={disabled}
            onChange={(v) => onConstraintChange('minRenewableFraction', v / 100)}
          />
          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-400">Max Capex Budget</span>
            <div className="flex items-center gap-1">
              <input
                type="number"
                value={constraints.maxCapexBudget ?? ''}
                placeholder="No limit"
                step={1000}
                min={0}
                disabled={disabled}
                onChange={(e) => {
                  const val = e.target.value;
                  onConstraintChange('maxCapexBudget', val ? parseFloat(val) : null);
                }}
                className="w-full px-2 py-1.5 rounded bg-slate-800 border border-slate-600 text-sm text-white disabled:opacity-50 placeholder:text-slate-600"
              />
              <span className="text-xs text-slate-500">$</span>
            </div>
          </label>
        </div>
      </div>
    </div>
  );
}
