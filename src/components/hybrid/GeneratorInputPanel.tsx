'use client';

import type { GeneratorFormState } from '@/lib/hybrid-calculator/form-types';

const INPUT_CLASS =
  'w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-white ' +
  'focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none ' +
  '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none';

interface GeneratorInputPanelProps {
  generator: GeneratorFormState;
  onUpdate: (field: keyof GeneratorFormState, value: string) => void;
}

function FieldRow({ id, label, unit, children }: {
  id: string;
  label: string;
  unit?: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-slate-300 mb-1">
        {label}{unit && <span className="text-slate-500 ml-1">({unit})</span>}
      </label>
      {children}
    </div>
  );
}

export function GeneratorInputPanel({ generator, onUpdate }: GeneratorInputPanelProps): React.ReactElement {
  return (
    <div className="space-y-4 hybrid-generator-input-panel">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <FieldRow id="genNumGenerators" label="Number of Generators">
          <input id="genNumGenerators" type="number" min="1" step="1" value={generator.numGenerators}
            onChange={(e) => onUpdate('numGenerators', e.target.value)} className={INPUT_CLASS} />
        </FieldRow>
        <FieldRow id="genNominalCapacity" label="Nominal Capacity" unit="kW">
          <input id="genNominalCapacity" type="number" min="0" value={generator.nominalCapacity}
            onChange={(e) => onUpdate('nominalCapacity', e.target.value)} className={INPUT_CLASS} />
        </FieldRow>
        <FieldRow id="genMinLoading" label="Minimum Loading" unit="%">
          <input id="genMinLoading" type="number" min="0" max="100" value={generator.minLoading}
            onChange={(e) => onUpdate('minLoading', e.target.value)} className={INPUT_CLASS} />
        </FieldRow>
        <FieldRow id="genFuelEfficiency" label="Specific Fuel Consumption" unit="L/kWh">
          <input id="genFuelEfficiency" type="number" step="0.01" min="0" value={generator.fuelEfficiency}
            onChange={(e) => onUpdate('fuelEfficiency', e.target.value)} className={INPUT_CLASS} />
        </FieldRow>
        <FieldRow id="genChargerEfficiency" label="AC/DC Charger Efficiency" unit="%">
          <input id="genChargerEfficiency" type="number" min="0" max="100" value={generator.chargerEfficiency}
            onChange={(e) => onUpdate('chargerEfficiency', e.target.value)} className={INPUT_CLASS} />
        </FieldRow>
      </div>
    </div>
  );
}
