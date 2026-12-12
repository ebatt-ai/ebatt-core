'use client';

import { useState, useMemo, useEffect, useCallback } from 'react';
import type { AutoSizerOutput, QuickDesignScenario, QuickDesignMetrics, QuickDesignBatterySizing } from '@/lib/hybrid-calculator/auto-sizer/types';
import type { MatchedProduct } from '@/lib/hybrid-calculator/auto-sizer/bom-matcher';
import type { ManufacturerMatch } from '@ebatt/types';
import { ScenarioDetail } from './ScenarioDetail';
import { LeadCaptureModal } from './LeadCaptureModal';
import { useSimulationVerification } from './useSimulationVerification';
import type { VerificationStatus } from './useSimulationVerification';

interface QuickDesignResultsProps {
  output: AutoSizerOutput;
  onCustomize: (scenario: QuickDesignScenario) => void;
  onReset: () => void;
}

function formatCurrency(value: number): string {
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(0)}k`;
  return `$${value.toFixed(0)}`;
}

function formatLCOE(value: number): string {
  return `$${value.toFixed(3)}/kWh`;
}

function formatPercent(fraction: number): string {
  return `${(fraction * 100).toFixed(0)}%`;
}

function formatCO2(kgYear: number): string {
  if (kgYear >= 1000) return `${(kgYear / 1000).toFixed(1)} t/yr`;
  return `${kgYear.toFixed(0)} kg/yr`;
}

/** Catalogue chemistry: a pre-952 or lithium output keeps the old LFP value. */
function catalogueChemistry(sizing?: QuickDesignBatterySizing): string {
  if (sizing?.chemistry === 'vrla') return 'VRLA';
  if (sizing?.chemistry === 'vla') return 'VLA';
  return 'LiFePO4';
}

function VerificationBadge({ status }: { status: VerificationStatus }): React.ReactElement {
  if (status === 'pending') {
    return <span className="text-xs text-slate-400 animate-pulse">Verifying...</span>;
  }
  if (status === 'verified') {
    return <span className="text-xs text-green-400">{'\u2713'} Verified by simulation</span>;
  }
  if (status === 'refined') {
    return <span className="text-xs text-amber-400">Refined estimate</span>;
  }
  return <span className="text-xs text-slate-500">Verification unavailable</span>;
}

interface ProductMatchState {
  products: MatchedProduct[];
  vendors: ManufacturerMatch[];
  loading: boolean;
}

export function QuickDesignResults({ output, onCustomize, onReset }: QuickDesignResultsProps): React.ReactElement {
  const [expandedIndex, setExpandedIndex] = useState<number | null>(null);
  const [leadCaptureScenario, setLeadCaptureScenario] = useState<QuickDesignScenario | null>(null);
  const [matchState, setMatchState] = useState<Record<number, ProductMatchState>>({});
  const verification = useSimulationVerification(output);

  // Fetch product/vendor matches when a scenario is expanded
  useEffect(() => {
    if (expandedIndex === null) return;
    if (matchState[expandedIndex]) return; // already fetched

    const scenario = output.scenarios[expandedIndex];
    if (!scenario.simulationInput.battery) return;

    const battery = scenario.simulationInput.battery;
    const capacityKwh = (battery.nBatt * battery.vDc * Math.max(...battery.currents.map((c, i) => c * (battery.times[i] ?? 0)))) / 1000;

    if (capacityKwh <= 0) return;

    setMatchState((prev) => ({ ...prev, [expandedIndex]: { products: [], vendors: [], loading: true } }));

    fetch('/api/v1/calculate/hybrid/match-products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chemistry: catalogueChemistry(scenario.batterySizing),
        nominalVoltage: battery.vDc,
        estimatedCapacityKwh: capacityKwh,
        requiredUnits: battery.nBatt,
      }),
    })
      .then((res) => res.json())
      .then((data) => {
        const result = data.result ?? data;
        setMatchState((prev) => ({
          ...prev,
          [expandedIndex]: {
            products: result.products ?? [],
            vendors: result.vendors ?? [],
            loading: false,
          },
        }));
      })
      .catch(() => {
        setMatchState((prev) => ({
          ...prev,
          [expandedIndex]: { products: [], vendors: [], loading: false },
        }));
      });
  }, [expandedIndex, output.scenarios, matchState]);

  const handleRequestQuote = useCallback(
    (manufacturerId: number) => {
      if (expandedIndex === null) return;
      const scenario = output.scenarios[expandedIndex];
      const battery = scenario.simulationInput.battery;
      if (!battery) return;

      fetch('/api/v1/quotes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source_type: 'hybrid_calculator',
          chemistry: catalogueChemistry(scenario.batterySizing),
          system_voltage: battery.vDc,
          min_capacity_ah: Math.round((scenario.metrics.estimatedCapex > 0 ? battery.nBatt : 1)),
          manufacturer_id: manufacturerId,
          source_data_json: JSON.stringify(scenario.metrics),
        }),
      })
        .then((res) => res.json())
        .then((data) => {
          const quoteId = data.result?.id ?? data.id;
          if (quoteId) {
            window.location.href = `/quotes/${quoteId}`;
          }
        })
        .catch(() => {
          // Fallback: navigate to contact page
          window.location.href = '/contact';
        });
    },
    [expandedIndex, output.scenarios],
  );

  // Use refined metrics if available, otherwise heuristic
  const scenarioMetrics: QuickDesignMetrics[] = useMemo(() => {
    if (verification.status === 'refined' && verification.refinedMetrics) {
      return verification.refinedMetrics;
    }
    return output.scenarios.map((s) => s.metrics);
  }, [verification, output.scenarios]);

  return (
    <div className="space-y-6">
      <div className="text-center mb-2">
        <h2 className="text-xl font-bold text-white">Your Quick Design Results</h2>
        <p className="text-slate-400 text-sm mt-1">
          3 scenarios optimized for your {output.input.size} {output.input.applicationId} site
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {output.scenarios.map((scenario, index) => {
          const isExpanded = expandedIndex === index;
          const isRecommended = scenario.budgetPreference === 'balanced';
          const metrics = scenarioMetrics[index];

          return (
            <div
              key={scenario.budgetPreference}
              className={`rounded-xl border p-4 transition-all ${
                isRecommended
                  ? 'border-blue-500 bg-slate-800/80 ring-1 ring-blue-500/30'
                  : 'border-slate-700 bg-slate-800/50'
              }`}
            >
              {/* Header */}
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-lg font-semibold text-white">{scenario.label}</h3>
                {isRecommended && (
                  <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-blue-600 text-blue-100">
                    Recommended
                  </span>
                )}
              </div>

              {/* Verification Badge */}
              <div className="mb-2">
                <VerificationBadge status={verification.status} />
              </div>

              {/* Key Metrics */}
              <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-slate-400">Capital Cost</span>
                  <span className="text-white font-mono">{formatCurrency(metrics.estimatedCapex)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">LCOE</span>
                  <span className="text-white font-mono">{formatLCOE(metrics.estimatedLCOE)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Monthly Fuel</span>
                  <span className="text-white font-mono">{formatCurrency(metrics.monthlyFuelCost)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Renewable</span>
                  <span className="text-emerald-400 font-mono">{formatPercent(metrics.renewableFraction)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">CO₂ Savings</span>
                  <span className="text-emerald-400 font-mono">{formatCO2(metrics.co2SavingsKgYear)}</span>
                </div>
              </div>

              {/* Actions */}
              <div className="mt-4 space-y-2">
                <button
                  type="button"
                  onClick={() => setLeadCaptureScenario(scenario)}
                  className="w-full px-3 py-1.5 rounded-lg text-sm font-medium bg-emerald-600 text-white hover:bg-emerald-500 transition-colors"
                >
                  Download Full Report
                </button>
                <button
                  type="button"
                  onClick={() => setExpandedIndex(isExpanded ? null : index)}
                  className="w-full px-3 py-1.5 rounded-lg text-sm font-medium bg-slate-700 text-slate-200 hover:bg-slate-600 transition-colors"
                >
                  {isExpanded ? 'Hide Details' : 'View Full Design'}
                </button>
                <button
                  type="button"
                  onClick={() => onCustomize(scenario)}
                  className="w-full px-3 py-1.5 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-500 transition-colors"
                >
                  Customize This Design
                </button>
              </div>

              {/* Expanded Detail */}
              {isExpanded && (
                <ScenarioDetail
                  scenario={scenario}
                  matchedProducts={matchState[index]?.loading ? undefined : matchState[index]?.products}
                  matchedVendors={matchState[index]?.loading ? undefined : matchState[index]?.vendors}
                  onRequestQuote={handleRequestQuote}
                />
              )}
            </div>
          );
        })}
      </div>

      {/* Disclaimer + Reset */}
      <div className="text-center space-y-3">
        <p className="text-xs text-slate-500 italic">
          Preliminary estimates for planning purposes only. Actual performance depends on site conditions,
          equipment selection, and detailed engineering analysis.
        </p>
        <button
          type="button"
          onClick={onReset}
          className="text-sm text-slate-400 hover:text-slate-200 underline transition-colors"
        >
          Start Over
        </button>
      </div>

      {/* Lead Capture Modal */}
      {leadCaptureScenario && (
        <LeadCaptureModal
          scenario={leadCaptureScenario}
          onClose={() => setLeadCaptureScenario(null)}
        />
      )}
    </div>
  );
}
