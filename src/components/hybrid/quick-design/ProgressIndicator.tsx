'use client';

import type { QuickDesignStep } from './types';

const STEP_LABELS = ['Application', 'Size', 'Location', 'Autonomy', 'Budget'];

interface ProgressIndicatorProps {
  currentStep: QuickDesignStep;
}

export function ProgressIndicator({ currentStep }: ProgressIndicatorProps): React.ReactElement {
  return (
    <div className="flex items-center justify-center gap-1 sm:gap-2 mb-8">
      {STEP_LABELS.map((label, i) => {
        const stepNum = (i + 1) as QuickDesignStep;
        const isActive = stepNum === currentStep;
        const isComplete = stepNum < currentStep;

        return (
          <div key={label} className="flex items-center">
            {i > 0 && (
              <div
                className={`w-4 sm:w-8 h-0.5 mx-0.5 sm:mx-1 ${
                  isComplete ? 'bg-blue-500' : 'bg-slate-700'
                }`}
              />
            )}
            <div className="flex flex-col items-center">
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-blue-600 text-white'
                    : isComplete
                      ? 'bg-blue-500 text-white'
                      : 'bg-slate-800 text-slate-500'
                }`}
              >
                {isComplete ? '\u2713' : stepNum}
              </div>
              <span
                className={`text-xs mt-1 hidden sm:block ${
                  isActive ? 'text-blue-400' : isComplete ? 'text-slate-400' : 'text-slate-600'
                }`}
              >
                {label}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
