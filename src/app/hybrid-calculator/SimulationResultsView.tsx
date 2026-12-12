'use client';

import { useState, useCallback, useEffect } from 'react';
import { OptimizationTab } from './optimize/OptimizationTab';
import { SummaryCards } from '@/components/hybrid/SummaryCards';
import { EnergyBalanceChart } from '@/components/hybrid/EnergyBalanceChart';
import { HourlyPowerChart } from '@/components/hybrid/HourlyPowerChart';
import { BatterySoCChart } from '@/components/hybrid/BatterySoCChart';
import { UnsuppliedChart } from '@/components/hybrid/UnsuppliedChart';
import type { SimulationSummary, SimulationOutput } from '@/lib/hybrid-calculator/engine/types';
import type { HybridFormState } from '@/lib/hybrid-calculator/form-types';
import type { Resolution } from '@/lib/hybrid-calculator/chart-helpers';
import type { OptimizedDesign } from './optimize/types';
import { exportCsv } from '@/lib/hybrid-calculator/chart-helpers';
import {
  useRequestQuote,
  buildHybridQuoteTitle,
  serializeHybridSourceData,
  estimateAnnualCycles,
  averageDOD,
} from '@/hooks/useRequestQuote';
import { CostBreakdownPanel, type CostData } from '@/components/hybrid/CostBreakdownPanel';
import { DIYProfessionalToggle, type InstallPath } from '@/components/hybrid/DIYProfessionalToggle';
import { LocalSuppliersPanel } from '@/components/hybrid/LocalSuppliersPanel';
import type { VendorListingSummary } from '@/app/api/v1/hybrid/cost-analysis/route';
import { useAuthCheck } from '@/hooks/useAuthCheck';
import { getComplianceNote } from '@/lib/regional-compliance';
import dynamic from 'next/dynamic';

const GENERIC_DIY_COMPLIANCE_BANNER =
  'Installations must comply with local electrical regulations. Consult a licensed electrician in your jurisdiction.';

const PdfDownloadSection = dynamic(
  () => import('@/components/hybrid/PdfDownloadSection').then((mod) => mod.PdfDownloadSection),
  { ssr: false },
);

interface SimulationResultsViewProps {
  simulationId: string;
  simulationSummary: SimulationSummary;
  topologyId: number;
  formState: HybridFormState;
  onBack: () => void;
  onApplyDesign?: (design: OptimizedDesign) => void;
}

const TOPOLOGY_NAMES: Record<number, string> = {
  1: 'Generator Only',
  2: 'PV + Generator',
  3: 'PV + Battery',
  4: 'PV + Battery + Generator',
};

const RESOLUTIONS: { value: Resolution; label: string }[] = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'hourly', label: 'Hourly' },
];

function hasNonZero(arr: number[] | undefined): boolean {
  if (!arr) return false;
  for (const v of arr) {
    if (v > 0) return true;
  }
  return false;
}

export function SimulationResultsView({
  simulationId,
  simulationSummary,
  topologyId,
  formState,
  onBack,
  onApplyDesign,
}: SimulationResultsViewProps): React.ReactElement {
  const [activeTab, setActiveTab] = useState<'results' | 'optimize'>('results');
  const [hourlyData, setHourlyData] = useState<SimulationOutput | null>(null);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [resolution, setResolution] = useState<Resolution>('daily');
  const [installPath, setInstallPath] = useState<InstallPath>('professional');
  const [costData, setCostData] = useState<CostData | null>(null);
  const [costLoading, setCostLoading] = useState(true);
  const [costError, setCostError] = useState<string | null>(null);
  const [regionId, setRegionId] = useState<string>('global');
  const [countryOverride, setCountryOverride] = useState<{
    country: string | null;
    region: string | null;
  }>({ country: null, region: null });
  const { user } = useAuthCheck();

  // Single shared cost-analysis fetch. Both <CostBreakdownPanel> and
  // <LocalSuppliersPanel> consume from this state so the country override
  // dropdown drives both panels with one request (BUG-FIX-122).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setCostLoading(true);
      setCostError(null);
      try {
        const params = new URLSearchParams({ simulationId, regionId });
        if (countryOverride.country) params.set('countryCode', countryOverride.country);
        if (countryOverride.region) params.set('regionCode', countryOverride.region);
        const res = await fetch(`/api/v1/hybrid/cost-analysis?${params.toString()}`);
        if (!res.ok) {
          const body = await res.json().catch(() => null);
          if (cancelled) return;
          setCostError(body?.detail ?? `Cost analysis failed (${res.status})`);
          return;
        }
        const json = await res.json();
        if (cancelled) return;
        setCostData((json?.result ?? json) as CostData);
      } catch {
        if (cancelled) return;
        setCostError('Unable to load cost analysis.');
      } finally {
        if (!cancelled) setCostLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [simulationId, regionId, countryOverride.country, countryOverride.region]);

  const handleCountryChange = useCallback(
    (countryCode: string | null, regionCode?: string | null): void => {
      setCountryOverride({ country: countryCode, region: regionCode ?? null });
    },
    [],
  );

  const handleRegionChange = useCallback((e: React.ChangeEvent<HTMLSelectElement>): void => {
    setRegionId(e.target.value);
  }, []);

  const localSuppliers: VendorListingSummary[] = Array.isArray(costData?.localSuppliers)
    ? costData.localSuppliers
    : [];
  const resolvedCountry = costData?.resolvedCountry ?? null;
  const resolvedRegion = costData?.resolvedRegion ?? null;

  // Quote bridge — only for battery topologies (3 = PV+Battery, 4 = PV+Battery+Generator)
  const hasBattery = topologyId === 3 || topologyId === 4;
  const batteryVdc = parseFloat(formState.battery.nominalVoltage) || 48;
  const batteryAh = parseFloat(formState.battery.nominalCapacity) || 0;
  const nBatt = parseFloat(formState.battery.numBatteries) || 1;
  const batteryCapacityKwh = (nBatt * batteryVdc * batteryAh) / 1000;
  const pvCapacityKw = formState.pv ? (parseFloat(formState.pv.dcOutput) || 0) / 1000 : undefined;
  const genCapacityKw = formState.generator ? parseFloat(formState.generator.nominalCapacity) || undefined : undefined;

  const annualCycles = hourlyData?.hourlySoC ? estimateAnnualCycles(hourlyData.hourlySoC) : 0;
  const avgDOD = hourlyData?.hourlySoC ? averageDOD(hourlyData.hourlySoC) : 0;

  const topologyName = TOPOLOGY_NAMES[topologyId] ?? `Topology ${topologyId}`;
  const quoteTitle = buildHybridQuoteTitle(topologyName, batteryCapacityKwh);
  const quoteSourceData = serializeHybridSourceData({
    topologyId,
    systemVoltage: batteryVdc,
    batteryCapacityKwh,
    estimatedAnnualCycles: annualCycles,
    averageDOD: avgDOD,
    pvCapacityKw: pvCapacityKw && pvCapacityKw > 0 ? pvCapacityKw : undefined,
    generatorCapacityKw: genCapacityKw,
    simulationId,
    simulationSummary: simulationSummary as unknown as Record<string, unknown>,
  });

  const { requestQuote, isLoading: quoteLoading, error: quoteError } = useRequestQuote({
    sourceType: 'hybrid_calculator',
    sourceDataJson: quoteSourceData,
    title: quoteTitle,
  });

  const handleViewHourly = useCallback(async (): Promise<void> => {
    if (hourlyData) return; // already loaded
    setLoading(true);
    setFetchError(null);
    try {
      const res = await fetch(`/api/v1/hybrid/simulations/${simulationId}?download=true`);
      if (!res.ok) {
        setFetchError('Failed to load hourly data.');
        return;
      }
      const json = await res.json();
      const output = json?.result?.output as SimulationOutput | undefined;
      if (!output?.hourlyLoad) {
        setFetchError('Simulation output is missing or incomplete.');
        return;
      }
      setHourlyData(output);
    } catch {
      setFetchError('Unable to load hourly data. The simulation summary is shown above.');
    } finally {
      setLoading(false);
    }
  }, [simulationId, hourlyData]);

  const handleExportCsv = useCallback((): void => {
    if (!hourlyData) return;
    const csv = exportCsv(hourlyData, topologyId);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `simulation-${simulationId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [hourlyData, topologyId, simulationId]);

  return (
    <div className="min-h-screen bg-slate-950 text-white">
      <div className="max-w-4xl mx-auto px-4 py-8">
        {/* Header */}
        <div className="mb-6">
          <h1 className="text-3xl font-bold mb-1">Simulation Results</h1>
          <p className="text-slate-400 text-sm">
            {TOPOLOGY_NAMES[topologyId] ?? `Topology ${topologyId}`}
            <span className="mx-2 text-slate-600">|</span>
            ID: {simulationId}
          </p>
        </div>

        {/* Tab bar */}
        <div className="mb-6 flex gap-1 border-b border-slate-700">
          {(['results', 'optimize'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={`px-4 py-2 text-sm font-medium transition-colors border-b-2 -mb-px ${
                activeTab === tab
                  ? 'border-blue-500 text-blue-400'
                  : 'border-transparent text-slate-400 hover:text-slate-300'
              }`}
            >
              {tab === 'results' ? 'Results' : 'Optimize'}
            </button>
          ))}
        </div>

        {/* Optimize tab */}
        {activeTab === 'optimize' && (
          <OptimizationTab
            simulationId={simulationId}
            topologyId={topologyId}
            formState={formState}
            onApplyDesign={onApplyDesign}
          />
        )}

        {activeTab === 'results' && <>
        <div className="mb-8">
          <SummaryCards summary={simulationSummary} topologyId={topologyId} />
        </div>
        <div className="mb-8 p-4 rounded-lg border border-slate-700 bg-slate-900/50">
          <EnergyBalanceChart summary={simulationSummary} topologyId={topologyId} />
        </div>
        <div className="mb-3 flex items-center gap-3">
          <span className="text-xs text-slate-400">Install path:</span>
          <DIYProfessionalToggle value={installPath} onChange={setInstallPath} />
        </div>
        <div className="mb-8">
          <CostBreakdownPanel
            data={costData}
            loading={costLoading}
            error={costError}
            regionId={regionId}
            onRegionChange={handleRegionChange}
            countryOverride={countryOverride}
            onCountryChange={handleCountryChange}
          />
        </div>
        <div className="mb-8">
          {installPath === 'professional' ? (
            <LocalSuppliersPanel
              suppliers={localSuppliers}
              resolvedCountry={resolvedCountry}
              resolvedRegion={resolvedRegion}
              systemSpec={{
                topologyId,
                batteryCapacityKwh,
                pvCapacityKw,
                generatorCapacityKw: genCapacityKw,
                simulationId,
              }}
              initialContactDetails={user ? { email: user.email } : undefined}
            />
          ) : (
            <div className="p-3 rounded-lg border border-amber-700 bg-amber-950/30 text-sm text-amber-300">
              {getComplianceNote(resolvedCountry, 'diy') ?? GENERIC_DIY_COMPLIANCE_BANNER}
            </div>
          )}
        </div>
        {hourlyData && (
          <div className="mb-8 space-y-6">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs text-slate-400">Resolution:</span>
              {RESOLUTIONS.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  onClick={() => setResolution(r.value)}
                  className={`px-3 py-1 rounded text-xs transition-colors ${
                    resolution === r.value
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
                  }`}
                >
                  {r.label}
                </button>
              ))}
              <button
                type="button"
                onClick={handleExportCsv}
                className="ml-auto px-4 py-1 rounded text-xs bg-slate-800 text-slate-300 hover:bg-slate-700 transition-colors"
              >
                Export CSV
              </button>
            </div>

            {/* Power chart */}
            <div className="p-4 rounded-lg border border-slate-700 bg-slate-900/50">
              <HourlyPowerChart
                hourlyLoad={hourlyData.hourlyLoad}
                hourlyPV={hourlyData.hourlyPV}
                hourlyGenerator={hourlyData.hourlyGenerator}
                hourlyUnsupplied={hourlyData.hourlyUnsupplied}
                resolution={resolution}
              />
            </div>

            {/* Battery SoC chart */}
            {hourlyData.hourlySoC && (
              <div className="p-4 rounded-lg border border-slate-700 bg-slate-900/50">
                <BatterySoCChart hourlySoC={hourlyData.hourlySoC} resolution={resolution} />
              </div>
            )}

            {/* Unsupplied chart */}
            {hasNonZero(hourlyData.hourlyUnsupplied) && (
              <div className="p-4 rounded-lg border border-slate-700 bg-slate-900/50">
                <UnsuppliedChart hourlyUnsupplied={hourlyData.hourlyUnsupplied!} resolution={resolution} />
              </div>
            )}
          </div>
        )}

        {/* Fetch error */}
        {fetchError && (
          <div className="mb-8 p-3 rounded-lg border border-amber-700 bg-amber-950/30 text-sm text-amber-300">
            {fetchError}
          </div>
        )}

        {/* Action buttons */}
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={onBack}
            className="px-6 py-2 rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 transition-colors"
          >
            Back to Wizard
          </button>
          <button
            type="button"
            onClick={handleViewHourly}
            disabled={loading || hourlyData !== null}
            className={`px-6 py-2 rounded-lg transition-colors ${
              hourlyData
                ? 'bg-slate-800 text-slate-500 cursor-not-allowed'
                : 'bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50'
            }`}
          >
            {loading ? 'Loading...' : hourlyData ? 'Hourly Details Loaded' : 'View Hourly Details'}
          </button>
          <PdfDownloadSection
            simulationId={simulationId}
            topologyId={topologyId}
            summary={simulationSummary}
            formState={formState}
            hourlyData={hourlyData}
          />
          {hasBattery && (
            <button
              type="button"
              onClick={requestQuote}
              disabled={quoteLoading || batteryCapacityKwh <= 0}
              className="px-6 py-2 rounded-lg bg-green-600 text-white hover:bg-green-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {quoteLoading ? 'Creating Quote...' : 'Request Battery Quote'}
            </button>
          )}
        </div>
        {quoteError && (
          <div className="mt-3 p-3 rounded-lg border border-red-700 bg-red-950/30 text-sm text-red-300">
            {quoteError}
          </div>
        )}
        </>}
      </div>
    </div>
  );
}
