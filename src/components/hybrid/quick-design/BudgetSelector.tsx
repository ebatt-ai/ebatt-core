'use client';

import type { BudgetPreference } from '@/lib/hybrid-calculator/auto-sizer/types';

interface BudgetOption {
  value: BudgetPreference;
  label: string;
  description: string;
}

const BUDGET_OPTIONS: BudgetOption[] = [
  {
    value: 'economy',
    label: 'Economy',
    description: 'Minimise upfront cost. Larger generator, smaller battery and solar.',
  },
  {
    value: 'balanced',
    label: 'Balanced',
    description: 'Best overall value. Moderate solar, battery, and generator sizing.',
  },
  {
    value: 'premium',
    label: 'Premium',
    description: 'Maximise renewables. Larger solar and battery, smaller generator.',
  },
];

interface BudgetSelectorProps {
  selected: BudgetPreference;
  onComplete: (preference: BudgetPreference) => void;
  onBack: () => void;
}

export function BudgetSelector({ selected, onComplete, onBack }: BudgetSelectorProps): React.ReactElement {
  return (
    <div>
      <h2 className="text-xl font-semibold text-slate-200 mb-2">Budget preference?</h2>
      <p className="text-slate-400 mb-6 text-sm">
        Choose the trade-off between upfront cost and renewable energy fraction.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {BUDGET_OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => onComplete(option.value)}
            className={`flex flex-col items-start p-5 rounded-xl border transition-all min-h-[88px] ${
              selected === option.value
                ? 'border-blue-500 bg-blue-500/10 ring-1 ring-blue-500'
                : 'border-slate-700 bg-slate-800/50 hover:border-slate-600 hover:bg-slate-800'
            }`}
          >
            <span className="text-base font-medium text-slate-200">{option.label}</span>
            <span className="text-sm text-slate-400 mt-1">{option.description}</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={onBack}
        className="mt-6 px-4 py-2 text-sm text-slate-400 hover:text-slate-200 transition-colors"
      >
        &larr; Back
      </button>
    </div>
  );
}
