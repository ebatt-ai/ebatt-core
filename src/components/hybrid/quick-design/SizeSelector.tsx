'use client';

import { getSizeConfig } from '@/lib/hybrid-calculator/auto-sizer/size-configs';
import type { QuickDesignSize } from '@/lib/hybrid-calculator/auto-sizer/types';

const SIZES: QuickDesignSize[] = ['small', 'medium', 'large'];

interface SizeSelectorProps {
  applicationId: string;
  selected: QuickDesignSize | null;
  onSelect: (size: QuickDesignSize) => void;
  onBack: () => void;
}

export function SizeSelector({ applicationId, selected, onSelect, onBack }: SizeSelectorProps): React.ReactElement {
  return (
    <div>
      <h2 className="text-xl font-semibold text-slate-200 mb-2">What size?</h2>
      <p className="text-slate-400 mb-6 text-sm">Choose the scale of your installation.</p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {SIZES.map((size) => {
          const config = getSizeConfig(applicationId, size);
          return (
            <button
              key={size}
              type="button"
              onClick={() => onSelect(size)}
              className={`flex flex-col items-start p-5 rounded-xl border transition-all min-h-[88px] ${
                selected === size
                  ? 'border-blue-500 bg-blue-500/10 ring-1 ring-blue-500'
                  : 'border-slate-700 bg-slate-800/50 hover:border-slate-600 hover:bg-slate-800'
              }`}
            >
              <span className="text-base font-medium text-slate-200">{config.label}</span>
              <span className="text-sm text-slate-400 mt-1">{config.description}</span>
            </button>
          );
        })}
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
