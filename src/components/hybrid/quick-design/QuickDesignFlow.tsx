'use client';

import { useState, useCallback, useEffect } from 'react';
import { generateQuickDesignScenarios } from '@/lib/hybrid-calculator/auto-sizer';
import { trackQuickDesignEvent } from '@/lib/hybrid-calculator/auto-sizer/analytics';
import type {
  AutoSizerOutput,
  AutonomyHours,
  BudgetPreference,
  QuickDesignBatterySizing,
  QuickDesignSize,
  QuickDesignSolarData,
} from '@/lib/hybrid-calculator/auto-sizer/types';
import { ProgressIndicator } from './ProgressIndicator';
import { ApplicationSelector } from './ApplicationSelector';
import { SizeSelector } from './SizeSelector';
import { LocationInput } from './LocationInput';
import { AutonomySelector } from './AutonomySelector';
import { BudgetSelector } from './BudgetSelector';
import {
  CyclingInputs,
  DEFAULT_CYCLING_SELECTION,
  toCyclingBody,
  type CyclingSelection,
} from './CyclingInputs';
import type { QuickDesignState, QuickDesignStep, QuickDesignLocation } from './types';
import { INITIAL_QUICK_DESIGN_STATE } from './types';

interface QuickDesignFlowProps {
  onComplete: (output: AutoSizerOutput) => void;
  onSwitchToFineTune: () => void;
}

export function QuickDesignFlow({ onComplete, onSwitchToFineTune }: QuickDesignFlowProps): React.ReactElement {
  const [state, setState] = useState<QuickDesignState>(INITIAL_QUICK_DESIGN_STATE);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [cyclingSelection, setCyclingSelection] = useState<CyclingSelection>(DEFAULT_CYCLING_SELECTION);

  // Track step_enter on every step change
  useEffect(() => {
    trackQuickDesignEvent({ eventType: 'step_enter', step: state.currentStep, applicationId: state.applicationId ?? undefined });
  }, [state.currentStep, state.applicationId]);

  const goToStep = useCallback((step: QuickDesignStep): void => {
    setState((prev) => ({ ...prev, currentStep: step }));
  }, []);

  const handleApplicationSelect = useCallback((applicationId: string): void => {
    trackQuickDesignEvent({ eventType: 'step_complete', step: 1, applicationId });
    setState((prev) => ({ ...prev, applicationId, currentStep: 2 as QuickDesignStep }));
  }, []);

  const handleSizeSelect = useCallback((size: QuickDesignSize): void => {
    trackQuickDesignEvent({ eventType: 'step_complete', step: 2 });
    setState((prev) => ({ ...prev, sizeLevel: size, currentStep: 3 as QuickDesignStep }));
  }, []);

  const handleLocationSelect = useCallback((location: QuickDesignLocation, solarData: QuickDesignSolarData | null): void => {
    trackQuickDesignEvent({ eventType: 'step_complete', step: 3 });
    setState((prev) => ({
      ...prev,
      location,
      solarData,
      solarStatus: solarData ? 'loaded' : 'error',
      currentStep: 4 as QuickDesignStep,
    }));
  }, []);

  const handleAutonomySelect = useCallback((hours: AutonomyHours): void => {
    trackQuickDesignEvent({ eventType: 'step_complete', step: 4 });
    setState((prev) => ({ ...prev, autonomyHours: hours, currentStep: 5 as QuickDesignStep }));
  }, []);

  const handleBudgetComplete = useCallback(async (preference: BudgetPreference): Promise<void> => {
    setState((prev) => ({ ...prev, budgetPreference: preference }));
    setError(null);

    // Assemble QuickDesignInput; the CYC-1 banks come from the sizing route.
    const { applicationId, sizeLevel, location, autonomyHours, solarData } = state;
    if (!applicationId || !sizeLevel || !location || !autonomyHours) {
      setError('Missing required selections. Please go back and complete all steps.');
      return;
    }
    if (submitting) return;
    setSubmitting(true);

    const { chemistry, cycling } = toCyclingBody(cyclingSelection);
    const input = {
      applicationId,
      size: sizeLevel,
      location: { latitude: location.latitude, longitude: location.longitude },
      autonomyHours,
      budgetPreference: preference,
      solarData: solarData ?? undefined,
      ...(chemistry !== 'lithium' ? { chemistry } : {}),
      ...(cycling !== undefined ? { cycling } : {}),
    };

    try {
      const response = await fetch('/api/v1/hybrid/quick-design', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      const payload = await response.json();
      if (!response.ok || payload.success !== true) {
        throw new Error(payload?.error?.message ?? 'Quick design sizing failed');
      }
      const batteries = payload.result?.batteries;
      if (!Array.isArray(batteries) || batteries.length !== 3) {
        throw new Error('Quick design sizing returned the wrong number of batteries');
      }
      trackQuickDesignEvent({ eventType: 'step_complete', step: 5 });
      trackQuickDesignEvent({ eventType: 'flow_complete', applicationId });
      onComplete(
        generateQuickDesignScenarios(
          input,
          batteries as readonly QuickDesignBatterySizing[],
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate scenarios.');
    } finally {
      setSubmitting(false);
    }
  }, [state, onComplete, submitting, cyclingSelection]);

  return (
    <div>
      <ProgressIndicator currentStep={state.currentStep} />

      {error && (
        <div className="mb-4 p-3 rounded-lg bg-red-900/30 border border-red-700 text-red-300 text-sm">
          {error}
        </div>
      )}

      {state.currentStep === 1 && (
        <ApplicationSelector
          selected={state.applicationId}
          onSelect={handleApplicationSelect}
        />
      )}

      {state.currentStep === 2 && state.applicationId && (
        <SizeSelector
          applicationId={state.applicationId}
          selected={state.sizeLevel}
          onSelect={handleSizeSelect}
          onBack={() => goToStep(1)}
        />
      )}

      {state.currentStep === 3 && (
        <LocationInput
          location={state.location}
          solarStatus={state.solarStatus}
          onLocationSelect={handleLocationSelect}
          onBack={() => goToStep(2)}
        />
      )}

      {state.currentStep === 4 && (
        <AutonomySelector
          selected={state.autonomyHours}
          onSelect={handleAutonomySelect}
          onBack={() => goToStep(3)}
        />
      )}

      {state.currentStep === 5 && (
        <>
          <BudgetSelector
            selected={state.budgetPreference}
            onComplete={handleBudgetComplete}
            onBack={() => goToStep(4)}
          />
          <CyclingInputs value={cyclingSelection} onChange={setCyclingSelection} />
        </>
      )}

      <div className="mt-8 text-center">
        <button
          type="button"
          onClick={onSwitchToFineTune}
          className="text-sm text-slate-500 hover:text-slate-300 underline transition-colors"
        >
          Switch to Fine Tune mode (40-input wizard)
        </button>
      </div>
    </div>
  );
}
