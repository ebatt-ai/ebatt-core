'use client';

import { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import type { CostModelConfig } from '@/lib/hybrid-calculator/cost-model/types';
import { DEFAULT_COST_CONFIG } from '@/lib/hybrid-calculator/cost-model';
import type { OptimizationResult, ParetoSolution } from '@/lib/hybrid-calculator/optimizer/types';
import { DEFAULT_CONSTRAINTS } from '@/lib/hybrid-calculator/optimizer/presets';
import {
  useRequestQuote,
  buildHybridQuoteTitle,
  serializeHybridSourceData,
} from '@/hooks/useRequestQuote';
import { CostConstraintPanel } from './CostConstraintPanel';
import { DrillDownPanel } from './DrillDownPanel';
import { ResultsSection } from './ResultsSection';
import { toScenarioCard } from './types';
import type {
  OptimizationTabProps,
  OptimizationStatus,
  OptimizationPreset,
  ConstraintInputs,
  OptimizeRequest,
  OptimizedDesign,
  ScenarioCardData,
} from './types';
import { STAGE_LABELS } from './types';

export function OptimizationTab({
  simulationId,
  topologyId,
  formState,
  onApplyDesign,
}: OptimizationTabProps): React.ReactElement {
  const [status, setStatus] = useState<OptimizationStatus>('configuring');
  const [preset, setPreset] = useState<OptimizationPreset>('balanced');
  const [costConfig, setCostConfig] = useState<CostModelConfig>({ ...DEFAULT_COST_CONFIG });
  const [constraints, setConstraints] = useState<ConstraintInputs>({ ...DEFAULT_CONSTRAINTS });
  const [result, setResult] = useState<OptimizationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progressStage, setProgressStage] = useState<string>('sampling');
  const [runtimeMs, setRuntimeMs] = useState(0);
  const [selectedSolutionIdx, setSelectedSolutionIdx] = useState<number | null>(null);
  const [drillDownSolution, setDrillDownSolution] = useState<ParetoSolution | null>(null);
  const quotePendingRef = useRef(false);

  const hasBattery = topologyId === 3 || topologyId === 4;
  const batteryUnitV = parseFloat(formState.battery.nominalVoltage) || 48;
  const batteryUnitAh = parseFloat(formState.battery.nominalCapacity) || 0;
  const baseFuelPrice = 1.2; // Default diesel $/L — cFuel not exposed in form UI

  const baseCards = useMemo(() => {
    if (!result) return [];
    return result.curatedScenarios.map((s, i) => toScenarioCard(s, i, batteryUnitV, batteryUnitAh));
  }, [result, batteryUnitV, batteryUnitAh]);

  // Quote bridge for drill-down "Get Battery Quote"
  const selectedDesign = drillDownSolution ? drillDownSolution.design : {};
  const nBattQuote = typeof selectedDesign['nBatt'] === 'number' ? selectedDesign['nBatt'] : 0;
  const battCapKwh = (nBattQuote * batteryUnitV * batteryUnitAh) / 1000;
  const quoteTitle = buildHybridQuoteTitle(
    topologyId === 3 ? 'PV + Battery' : 'PV + Battery + Generator',
    battCapKwh,
  );
  const quoteSourceData = serializeHybridSourceData({
    topologyId,
    systemVoltage: batteryUnitV,
    batteryCapacityKwh: battCapKwh,
    estimatedAnnualCycles: 0,
    averageDOD: 0,
    simulationId,
    simulationSummary: (drillDownSolution?.meanSummary ?? {}) as unknown as Record<string, unknown>,
  });
  const { requestQuote } = useRequestQuote({
    sourceType: 'hybrid_calculator',
    sourceDataJson: quoteSourceData,
    title: quoteTitle,
  });

  const handleSelectSolution = useCallback((index: number): void => {
    setSelectedSolutionIdx(index);
    if (result) {
      setDrillDownSolution(result.paretoFront[index] ?? null);
    }
  }, [result]);

  const handleSelectCurated = useCallback((index: number): void => {
    setSelectedSolutionIdx(index);
    if (result) {
      // Find the curated scenario's index in the full paretoFront
      const curated = result.curatedScenarios[index];
      if (curated) {
        const frontIdx = result.paretoFront.indexOf(curated);
        setDrillDownSolution(curated);
        if (frontIdx >= 0) setSelectedSolutionIdx(frontIdx);
      }
    }
  }, [result]);

  const handleApply = useCallback((design: OptimizedDesign): void => {
    setDrillDownSolution(null);
    onApplyDesign?.(design);
  }, [onApplyDesign]);

  const handleGetQuoteFromCard = useCallback((card: ScenarioCardData): void => {
    // Open drill-down and flag quote pending — useEffect fires requestQuote
    // after React re-renders with the new drillDownSolution (fixes setTimeout race)
    if (result) {
      const curated = result.curatedScenarios[card.index];
      if (curated) {
        quotePendingRef.current = true;
        setDrillDownSolution(curated);
      }
    }
  }, [result]);

  // Fire requestQuote after drillDownSolution state has settled
  useEffect(() => {
    if (drillDownSolution && quotePendingRef.current) {
      quotePendingRef.current = false;
      requestQuote();
    }
  }, [drillDownSolution, requestQuote]);

  const handleCostChange = useCallback((field: keyof CostModelConfig, value: number): void => {
    setCostConfig((prev) => ({ ...prev, [field]: value }));
  }, []);

  const handleConstraintChange = useCallback(
    (field: keyof ConstraintInputs, value: number | null): void => {
      setConstraints((prev) => ({ ...prev, [field]: value }));
    },
    [],
  );

  const handleRun = useCallback(async (): Promise<void> => {
    setStatus('running');
    setError(null);
    setProgressStage('sampling');
    setRuntimeMs(0);

    const startTime = Date.now();
    const timer = setInterval(() => {
      setRuntimeMs(Date.now() - startTime);
    }, 200);

    try {
      const requestBody: OptimizeRequest = {
        simulationId,
        preset,
        costConfig,
        constraints,
      };

      const res = await fetch('/api/v1/hybrid/optimize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      });

      clearInterval(timer);

      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        const msg =
          (errJson as Record<string, unknown> | null)?.message ??
          `Optimization failed (HTTP ${res.status})`;
        setError(String(msg));
        setStatus('error');
        return;
      }

      const json = (await res.json()) as { result: OptimizationResult };
      setResult(json.result);
      setRuntimeMs(json.result.runtimeMs);
      setStatus('complete');
    } catch (err: unknown) {
      clearInterval(timer);
      setError(err instanceof Error ? err.message : 'Network error');
      setStatus('error');
    }
  }, [simulationId, preset, costConfig, constraints]);

  const isRunning = status === 'running';

  return (
    <div className="space-y-6">
      {/* Configuration panel */}
      <div className="p-4 rounded-lg border border-slate-700 bg-slate-900/50">
        <h3 className="text-lg font-semibold mb-4">Optimization Configuration</h3>
        <CostConstraintPanel
          costConfig={costConfig}
          constraints={constraints}
          preset={preset}
          disabled={isRunning}
          onCostChange={handleCostChange}
          onConstraintChange={handleConstraintChange}
          onPresetChange={setPreset}
        />
      </div>

      {/* Run button */}
      <div className="flex items-center gap-4">
        <button
          type="button"
          onClick={handleRun}
          disabled={isRunning}
          className="px-6 py-2.5 rounded-lg bg-blue-600 text-white font-medium hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          {isRunning ? 'Optimizing...' : 'Run Optimization'}
        </button>
        {status === 'complete' && result && (
          <span className="text-sm text-slate-400">
            {result.paretoFront.length} solutions found in{' '}
            {(result.runtimeMs / 1000).toFixed(1)}s
          </span>
        )}
      </div>

      {/* Progress indicator */}
      {isRunning && (
        <div className="p-4 rounded-lg border border-blue-800 bg-blue-950/30">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-4 h-4 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
            <span className="text-sm text-blue-300">
              {STAGE_LABELS[progressStage] ?? 'Optimizing'}
            </span>
          </div>
          {/* 3-stage progress */}
          <div className="flex gap-1">
            {(['sampling', 'evolving', 'validating'] as const).map((stage) => (
              <div
                key={stage}
                className={`flex-1 h-1.5 rounded-full transition-colors ${
                  stage === progressStage
                    ? 'bg-blue-500 animate-pulse'
                    : ['sampling', 'evolving', 'validating'].indexOf(stage) <
                        ['sampling', 'evolving', 'validating'].indexOf(progressStage)
                      ? 'bg-blue-600'
                      : 'bg-slate-700'
                }`}
              />
            ))}
          </div>
          <div className="mt-2 text-xs text-slate-500">
            Elapsed: {(runtimeMs / 1000).toFixed(1)}s
          </div>
        </div>
      )}

      {/* Error state */}
      {status === 'error' && error && (
        <div className="p-4 rounded-lg border border-red-700 bg-red-950/30">
          <p className="text-sm text-red-300 mb-3">{error}</p>
          <button
            type="button"
            onClick={handleRun}
            className="px-4 py-1.5 rounded bg-red-800 text-sm text-red-200 hover:bg-red-700 transition-colors"
          >
            Retry
          </button>
        </div>
      )}

      {/* Results: summary stats + scenario cards + Pareto scatter + sensitivity */}
      {status === 'complete' && result && (
        <ResultsSection
          result={result}
          selectedSolutionIdx={selectedSolutionIdx}
          costConfig={costConfig}
          baseCards={baseCards}
          batteryUnitV={batteryUnitV}
          batteryUnitAh={batteryUnitAh}
          baseFuelPrice={baseFuelPrice}
          hasBattery={hasBattery}
          onSelectCurated={handleSelectCurated}
          onApply={handleApply}
          onGetQuoteFromCard={handleGetQuoteFromCard}
          onSelectSolution={handleSelectSolution}
        />
      )}

      {/* Drill-down panel */}
      {drillDownSolution && (
        <DrillDownPanel
          solution={drillDownSolution}
          topologyId={topologyId}
          hasBattery={hasBattery}
          batteryUnitV={batteryUnitV}
          batteryUnitAh={batteryUnitAh}
          onClose={() => setDrillDownSolution(null)}
          onApply={handleApply}
          onGetQuote={requestQuote}
        />
      )}
    </div>
  );
}
