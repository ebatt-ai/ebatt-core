'use client';

import { AUTONOMY_OPTIONS } from '@/lib/hybrid-calculator/auto-sizer/types';
import type { AutonomyHours } from '@/lib/hybrid-calculator/auto-sizer/types';
import { AUTONOMY_OPTIONS_DISPLAY } from './types';

interface AutonomySelectorProps {
  selected: AutonomyHours | null;
  onSelect: (hours: AutonomyHours) => void;
  onBack: () => void;
}

export function AutonomySelector({ selected, onSelect, onBack }: AutonomySelectorProps): React.ReactElement {
  return (
    <div>
      <h2 className="text-xl font-semibold text-slate-200 mb-2">How much battery autonomy?</h2>
      <p className="text-slate-400 mb-6 text-sm">
        How long should the battery last without solar or generator support?
      </p>
      <div className="flex flex-wrap gap-3">
        {AUTONOMY_OPTIONS.map((hours) => (
          <button
            key={hours}
            type="button"
            onClick={() => onSelect(hours)}
            className={`px-6 py-3 rounded-full text-sm font-medium transition-all min-h-[44px] ${
              selected === hours
                ? 'bg-blue-600 text-white ring-1 ring-blue-500'
                : 'bg-slate-800 text-slate-300 border border-slate-700 hover:border-slate-600 hover:bg-slate-700'
            }`}
          >
            {AUTONOMY_OPTIONS_DISPLAY[hours]}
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
