'use client';

import { useState, useCallback } from 'react';
import { InputSummaryCards } from './InputSummaryCards';
import { convertFormToSimulationInput } from '@/lib/hybrid-calculator/input-converter';
import type { HybridFormState } from '@/lib/hybrid-calculator/form-types';
import type { SimulationSummary } from '@/lib/hybrid-calculator/engine/types';

type RunStatus = 'idle' | 'running' | 'success' | 'error';

interface ReviewRunStepProps {
  formState: HybridFormState;
  onSimulationComplete: (id: string, summary: SimulationSummary) => void;
}

interface SimulationApiResponse {
  success: boolean;
  result?: {
    id: string;
    status: string;
    summary: SimulationSummary;
  };
  error?: {
    type?: string;
    message: string;
  };
}

export function ReviewRunStep({ formState, onSimulationComplete }: ReviewRunStepProps): React.ReactElement {
  const [status, setStatus] = useState<RunStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isDevMode, setIsDevMode] = useState(false);

  const canRun = formState.topology !== null;

  const handleRunSimulation = useCallback(async (): Promise<void> => {
    if (!canRun) return;

    setStatus('running');
    setErrorMessage(null);

    try {
      const simInput = convertFormToSimulationInput(formState);
      const body = {
        topology: simInput.system.topology,
        controlMode: simInput.system.controlMode,
        latitude: simInput.system.latitude,
        seed: simInput.seed,
        load: simInput.load,
        pv: simInput.pv,
        battery: simInput.battery,
        generator: simInput.generator,
      };

      const res = await fetch('/api/v1/hybrid/simulations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        cache: 'no-store',
      });

      if (!res.ok) {
        const errBody = await res.json().catch(() => null) as SimulationApiResponse | null;
        const msg = errBody?.error?.message ?? `Server error (${res.status})`;
        setIsDevMode(errBody?.error?.type === 'internal_error' && msg.includes('npm run dev:cf'));
        setStatus('error');
        setErrorMessage(msg);
        return;
      }

      const data = await res.json() as SimulationApiResponse;
      if (!data.success || !data.result) {
        setStatus('error');
        setErrorMessage(data.error?.message ?? 'Unexpected response from server');
        return;
      }

      setStatus('success');
      onSimulationComplete(data.result.id, data.result.summary);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Network error — check your connection';
      setStatus('error');
      setErrorMessage(msg);
    }
  }, [canRun, formState, onSimulationComplete]);

  const handleRetry = useCallback((): void => {
    setStatus('idle');
    setErrorMessage(null);
  }, []);

  return (
    <div className="hybrid-review-run-step space-y-6">
      <h2 className="text-lg font-semibold text-slate-200">Review & Run Simulation</h2>
      <p className="text-sm text-slate-400">
        Review your input parameters below. When ready, click &ldquo;Run Simulation&rdquo; to execute the 8760-hour chronological simulation.
      </p>

      <InputSummaryCards formState={formState} />

      {/* Action area */}
      <div className="hybrid-review-run-step__action-row flex flex-col items-center gap-4 pt-4">
        {status === 'idle' && (
          <button
            type="button"
            onClick={handleRunSimulation}
            disabled={!canRun}
            className="px-8 py-3 rounded-lg bg-green-600 text-white font-semibold hover:bg-green-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors text-lg"
          >
            Run Simulation
          </button>
        )}

        {status === 'running' && (
          <div className="flex flex-col items-center gap-3">
            <div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
            <p className="text-slate-300 text-sm">Running 8760-hour simulation...</p>
          </div>
        )}

        {status === 'error' && isDevMode && (
          <div data-status="warn" className="hybrid-review-run-step__info-banner w-full max-w-md rounded-lg border border-amber-700 bg-amber-950/30 p-4 text-center">
            <p className="text-amber-400 font-medium mb-2">Local Dev Mode</p>
            <p className="text-amber-300 text-sm mb-4">
              API unavailable in local dev mode. Run <code className="bg-slate-800 px-1.5 py-0.5 rounded text-xs font-mono">npm run dev:cf</code> to test with Cloudflare bindings.
            </p>
          </div>
        )}

        {status === 'error' && !isDevMode && (
          <div data-status="fault" className="hybrid-review-run-step__info-banner w-full max-w-md rounded-lg border border-red-700 bg-red-950/30 p-4 text-center">
            <p className="text-red-400 font-medium mb-2">Simulation Failed</p>
            <p className="text-red-300 text-sm mb-4">{errorMessage}</p>
            <button
              type="button"
              onClick={handleRetry}
              className="px-6 py-2 rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 transition-colors"
            >
              Try Again
            </button>
          </div>
        )}

        {status === 'success' && (
          <div className="flex flex-col items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-green-600 flex items-center justify-center">
              <svg className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <p className="text-green-400 text-sm">Simulation complete — loading results...</p>
          </div>
        )}

        {!canRun && status === 'idle' && (
          <p data-status="warn" className="hybrid-review-run-step__validation-pill text-amber-400 text-sm">
            Please select a topology in Step 1 before running the simulation.
          </p>
        )}
      </div>
    </div>
  );
}
