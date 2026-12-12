'use client';

interface StepWizardProps {
  steps: string[];
  currentStep: number;
  onStepClick: (step: number) => void;
  isStepValid: (step: number) => boolean;
}

export function StepWizard({
  steps,
  currentStep,
  onStepClick,
  isStepValid,
}: StepWizardProps): React.ReactElement {
  return (
    <nav aria-label="Form steps" className="hybrid-step-wizard">
      {/* Desktop horizontal */}
      <ol className="hidden sm:flex items-center gap-2">
        {steps.map((label, i) => {
          const isCurrent = i === currentStep;
          const isCompleted = i < currentStep && isStepValid(i);
          const isClickable = i <= currentStep || (i === currentStep + 1 && isStepValid(currentStep));
          const stepState = isCurrent ? 'current' : isCompleted ? 'completed' : 'pending';

          return (
            <li key={label} className="flex items-center flex-1">
              <button
                type="button"
                onClick={() => isClickable && onStepClick(i)}
                disabled={!isClickable}
                data-state={stepState}
                className={`hybrid-step-wizard__step flex items-center gap-2 w-full px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                  isCurrent
                    ? 'bg-blue-900/50 text-blue-300 border border-blue-500/50'
                    : isCompleted
                      ? 'bg-slate-800 text-green-400 hover:bg-slate-700'
                      : 'bg-slate-900 text-slate-500 disabled:cursor-not-allowed'
                }`}
              >
                <span
                  data-state={stepState}
                  className={`hybrid-step-wizard__badge flex items-center justify-center w-6 h-6 rounded-full text-xs font-bold shrink-0 ${
                    isCurrent
                      ? 'bg-blue-500 text-white'
                      : isCompleted
                        ? 'bg-green-600 text-white'
                        : 'bg-slate-700 text-slate-400'
                  }`}
                >
                  {isCompleted ? '✓' : i + 1}
                </span>
                <span className="truncate">{label}</span>
              </button>
              {i < steps.length - 1 && (
                <div className={`w-4 h-0.5 mx-1 shrink-0 ${
                  i < currentStep ? 'bg-green-600' : 'bg-slate-700'
                }`} />
              )}
            </li>
          );
        })}
      </ol>

      {/* Mobile vertical */}
      <div className="sm:hidden">
        <div className="flex items-center justify-between mb-2">
          <span className="text-sm text-slate-400">
            Step {currentStep + 1} of {steps.length}
          </span>
          <span className="text-sm font-medium text-blue-300">{steps[currentStep]}</span>
        </div>
        <div className="flex gap-1">
          {steps.map((label, i) => (
            <div
              key={label}
              className={`h-1 flex-1 rounded-full transition-colors ${
                i <= currentStep ? 'bg-blue-500' : 'bg-slate-700'
              }`}
            />
          ))}
        </div>
      </div>
    </nav>
  );
}
