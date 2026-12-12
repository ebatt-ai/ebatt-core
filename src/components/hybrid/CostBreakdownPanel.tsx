'use client';

/**
 * CostBreakdownPanel — Inline cost breakdown for /hybrid-calculator simulation results.
 * Renders LCOE, capex stacked bar, annual costs, lifecycle NPV.
 *
 * Presentational consumer of cost-analysis state owned by <SimulationResultsView>.
 * The parent owns the regionId / countryOverride state and emits change handlers
 * through the dropdowns rendered here, so a single shared fetch drives both this
 * panel and <LocalSuppliersPanel>.
 */
import { useState, useCallback } from 'react';
import { AttributionPill } from './AttributionPill';
import { AttributionPopover } from './AttributionPopover';
import { CountryOverrideSelect } from './CountryOverrideSelect';
import type {
  CostAttribution,
  CostConfidence,
} from '@/lib/hybrid-calculator/cost-model/cost-data-types';
import type { VendorListingSummary } from '@/app/api/v1/hybrid/cost-analysis/route';

export interface CostData {
  costResult: {
    lcoe: number;
    totalCapex: number;
    annualFuel: number;
    annualOM: number;
    lifecycleCost: number;
  };
  componentCosts: {
    pvCapex: number;
    batteryCapex: number;
    generatorCapex: number;
    bosCapex: number;
    totalCapex: number;
  };
  annualCosts: {
    fuel: number;
    pvOM: number;
    batteryOM: number;
    generatorOMFixed: number;
    generatorOMRuntime: number;
    totalOM: number;
    totalAnnual: number;
  };
  config: {
    projectLifetimeYears: number;
    discountRate: number;
    batteryLifetimeYears: number;
  };
  batteryReplacementYears: number[];
  attributions?: CostAttribution[];
  overallConfidence?: CostConfidence;
  resolvedCountry?: string | null;
  resolvedRegion?: string | null;
  detectedFromProjectContext?: boolean;
  localSuppliers?: VendorListingSummary[];
}

const REGIONS = [
  { id: 'global', label: 'Global Average' },
  { id: 'sub-saharan-africa', label: 'Sub-Saharan Africa' },
  { id: 'southeast-asia', label: 'Southeast Asia' },
] as const;

function fmtDollar(n: number): string {
  return `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

function fmtPct(n: number, total: number): string {
  if (total <= 0) return '0%';
  return `${((n / total) * 100).toFixed(1)}%`;
}

function findAttribution(
  attributions: CostAttribution[] | undefined,
  field: string,
): CostAttribution | undefined {
  return attributions?.find((a) => a.field === field);
}

function CapexBar({ costs }: { costs: CostData['componentCosts'] }): React.ReactElement {
  const total = costs.totalCapex || 1;
  const segments = [
    { label: 'PV', value: costs.pvCapex, color: 'bg-blue-500' },
    { label: 'Battery', value: costs.batteryCapex, color: 'bg-green-500' },
    { label: 'Generator', value: costs.generatorCapex, color: 'bg-amber-500' },
    { label: 'BOS', value: costs.bosCapex, color: 'bg-slate-500' },
  ].filter((s) => s.value > 0);

  return (
    <div>
      {/* Stacked bar */}
      <div className="flex h-6 rounded overflow-hidden mb-2 hybrid-cost-breakdown__capex-bar">
        {segments.map((s) => (
          <div
            key={s.label}
            className={`${s.color} transition-all`}
            style={{ width: `${(s.value / total) * 100}%` }}
            title={`${s.label}: ${fmtDollar(s.value)} (${fmtPct(s.value, total)})`}
          />
        ))}
      </div>
      {/* Legend */}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs hybrid-cost-breakdown__capex-legend">
        {segments.map((s) => (
          <span key={s.label} className="flex items-center gap-1.5">
            <span className={`w-2.5 h-2.5 rounded-sm ${s.color}`} />
            <span className="text-slate-400">{s.label}</span>
            <span className="text-white font-medium">{fmtDollar(s.value)}</span>
            <span className="text-slate-500">({fmtPct(s.value, total)})</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function CostRow({
  label,
  value,
  pill,
}: {
  label: string;
  value: string;
  pill?: React.ReactElement | null;
}): React.ReactElement {
  return (
    <div className="flex justify-between items-center text-sm py-0.5 hybrid-cost-breakdown__row">
      <span className="text-slate-400 flex items-center gap-1.5">
        {label}
        {pill}
      </span>
      <span className="text-white font-medium">{value}</span>
    </div>
  );
}

interface CostBreakdownPanelProps {
  data: CostData | null;
  loading: boolean;
  error: string | null;
  regionId: string;
  onRegionChange: (e: React.ChangeEvent<HTMLSelectElement>) => void;
  countryOverride: { country: string | null; region: string | null };
  onCountryChange: (countryCode: string | null, regionCode?: string | null) => void;
}

export function CostBreakdownPanel({
  data,
  loading,
  error,
  regionId,
  onRegionChange,
  onCountryChange,
}: CostBreakdownPanelProps): React.ReactElement {
  const [popoverOpen, setPopoverOpen] = useState(false);

  const togglePopover = useCallback((): void => {
    setPopoverOpen((prev) => !prev);
  }, []);

  const closePopover = useCallback((): void => {
    setPopoverOpen(false);
  }, []);

  // Loading state
  if (loading && !data) {
    return (
      <div className="p-4 rounded-lg border border-slate-700 bg-slate-900/50">
        <div className="animate-pulse space-y-3">
          <div className="h-4 bg-slate-700 rounded w-1/3" />
          <div className="h-6 bg-slate-700 rounded w-1/2" />
          <div className="h-4 bg-slate-700 rounded w-full" />
        </div>
        <p className="text-xs text-slate-500 mt-2">Analyzing costs...</p>
      </div>
    );
  }

  // Error state
  if (error && !data) {
    return (
      <div className="p-3 rounded-lg border border-amber-700 bg-amber-950/30 text-sm text-amber-300">
        {error}
      </div>
    );
  }

  if (!data) return <></>;

  const lcoeDisplay = data.costResult.lcoe > 0
    ? `$${data.costResult.lcoe.toFixed(4)}/kWh`
    : '$0.00/kWh';

  const genOM = data.annualCosts.generatorOMFixed + data.annualCosts.generatorOMRuntime;

  const attributions = data.attributions ?? [];
  const hasAttributions = attributions.length > 0;
  const overallConfidence: CostConfidence = data.overallConfidence ?? 'medium';

  const lcoeAttribution = hasAttributions
    ? {
        confidence: overallConfidence,
        // "Mixed" if more than one distinct source contributed; else the single source.
        source:
          new Set(attributions.map((a) => a.source)).size > 1
            ? 'Mixed'
            : (attributions[0]?.source ?? 'Mixed'),
      }
    : null;

  const pvAttr = findAttribution(attributions, 'pvCostPerKWp');
  const battAttr = findAttribution(attributions, 'battCostPerKWh');
  const genAttr = findAttribution(attributions, 'genCostPerKW');
  const bosAttr = findAttribution(attributions, 'bosMultiplier');

  function pillFor(a: CostAttribution | undefined): React.ReactElement | null {
    if (!a) return null;
    return (
      <AttributionPill
        confidence={a.confidence}
        source={a.source}
        onClick={togglePopover}
        ariaExpanded={popoverOpen}
      />
    );
  }

  return (
    <div className="p-4 rounded-lg border border-slate-700 bg-slate-900/50 space-y-5 relative hybrid-cost-breakdown">
      {/* Header + controls */}
      <div className="flex items-center justify-between flex-wrap gap-2 hybrid-cost-breakdown__header">
        <h3 className="text-lg font-semibold text-white hybrid-cost-breakdown__title">Cost Analysis</h3>
        <div className="flex items-center gap-2 flex-wrap">
          <CountryOverrideSelect
            resolvedCountry={data.resolvedCountry ?? null}
            resolvedRegion={data.resolvedRegion ?? null}
            detectedFromProjectContext={data.detectedFromProjectContext ?? false}
            setCountry={onCountryChange}
          />
          <select
            aria-label="Regional preset"
            value={regionId}
            onChange={onRegionChange}
            className="text-xs bg-slate-800 border border-slate-600 rounded px-2 py-1 text-slate-300 hybrid-cost-breakdown__region-select"
          >
            {REGIONS.map((r) => (
              <option key={r.id} value={r.id}>{r.label}</option>
            ))}
          </select>
        </div>
      </div>

      {/* LCOE headline */}
      <div className="text-center py-3 bg-slate-800/60 rounded-lg relative hybrid-cost-breakdown__lcoe">
        <div className="text-3xl font-bold text-white hybrid-cost-breakdown__lcoe-value">{lcoeDisplay}</div>
        <div className="text-xs text-slate-400 mt-0.5 flex items-center justify-center gap-2 hybrid-cost-breakdown__lcoe-caption">
          <span>Levelized Cost of Energy</span>
          {lcoeAttribution && (
            <AttributionPill
              confidence={lcoeAttribution.confidence}
              source={lcoeAttribution.source}
              onClick={togglePopover}
              ariaExpanded={popoverOpen}
              ariaLabel="LCOE source attribution"
            />
          )}
        </div>
        {popoverOpen && hasAttributions && (
          <div className="absolute left-1/2 top-full -translate-x-1/2">
            <AttributionPopover attributions={attributions} onClose={closePopover} />
          </div>
        )}
      </div>

      {loading && (
        <div className="text-xs text-slate-500 text-center">Updating...</div>
      )}

      {/* Capex breakdown */}
      <div className="hybrid-cost-breakdown__section" data-section="capex">
        <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2 hybrid-cost-breakdown__section-title">
          Capital Expenditure
        </h4>
        <CapexBar costs={data.componentCosts} />
        <div className="mt-2 border-t border-slate-700 pt-1 space-y-0.5">
          <CostRow label="PV" value={fmtDollar(data.componentCosts.pvCapex)} pill={pillFor(pvAttr)} />
          <CostRow label="Battery" value={fmtDollar(data.componentCosts.batteryCapex)} pill={pillFor(battAttr)} />
          <CostRow label="Generator" value={fmtDollar(data.componentCosts.generatorCapex)} pill={pillFor(genAttr)} />
          <CostRow label="BOS" value={fmtDollar(data.componentCosts.bosCapex)} pill={pillFor(bosAttr)} />
          <CostRow label="Total CAPEX" value={fmtDollar(data.componentCosts.totalCapex)} />
        </div>
      </div>

      {/* Annual costs */}
      <div className="hybrid-cost-breakdown__section" data-section="annual">
        <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1 hybrid-cost-breakdown__section-title">
          Annual Operating Costs
        </h4>
        <CostRow label="Fuel" value={fmtDollar(data.annualCosts.fuel)} />
        <CostRow label="PV O&M" value={fmtDollar(data.annualCosts.pvOM)} />
        <CostRow label="Battery O&M" value={fmtDollar(data.annualCosts.batteryOM)} />
        <CostRow label="Generator O&M" value={fmtDollar(genOM)} />
        <div className="border-t border-slate-700 mt-1 pt-1">
          <CostRow label="Total Annual" value={fmtDollar(data.annualCosts.totalAnnual)} />
        </div>
      </div>

      {/* Lifecycle */}
      <div className="hybrid-cost-breakdown__section" data-section="lifecycle">
        <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1 hybrid-cost-breakdown__section-title">
          Lifecycle Summary
        </h4>
        <CostRow label="Lifecycle NPV" value={fmtDollar(data.costResult.lifecycleCost)} />
        <CostRow label="Project Lifetime" value={`${data.config.projectLifetimeYears} years`} />
        <CostRow label="Discount Rate" value={`${(data.config.discountRate * 100).toFixed(1)}%`} />
        {data.batteryReplacementYears.length > 0 && (
          <CostRow
            label="Battery Replacement"
            value={`Year ${data.batteryReplacementYears.join(', ')}`}
          />
        )}
      </div>
    </div>
  );
}
