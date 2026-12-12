"use client";

/**
 * CostAnalysisCard — Chat card for hybrid energy system cost analysis.
 * Displays LCOE, capex breakdown, annual costs, and lifecycle summary.
 *
 * EBATT-107 Sprint 2.
 */
import React from "react";
import { ToolCardShell } from "@/components/ui/ToolCardShell";

export interface CostAnalysisOutput {
  lcoe: number;
  lcoeFormatted: string;
  regionName: string;
  regionId: string;
  capex: {
    pv: string;
    pvPct: string;
    battery: string;
    batteryPct: string;
    generator: string;
    generatorPct: string;
    bos: string;
    bosPct: string;
    total: string;
  };
  annualCosts: {
    fuel: string;
    pvOM: string;
    batteryOM: string;
    generatorOM: string;
    totalAnnual: string;
  };
  lifecycle: {
    npv: string;
    projectYears: number;
    discountRate: string;
  };
  batteryReplacementYears: number[];
  warnings?: string[];
}

function Row({ label, value, pct }: { label: string; value: string; pct?: string }): React.ReactElement {
  return (
    <div className="flex justify-between text-sm py-0.5">
      <span className="text-gray-600">{label}</span>
      <span className="font-medium">
        {value}
        {pct && <span className="text-gray-400 ml-1">({pct})</span>}
      </span>
    </div>
  );
}

export function CostAnalysisCard({ data }: { data: CostAnalysisOutput }): React.ReactElement {
  return (
    <ToolCardShell toolName="costAnalysis">
      <div className="space-y-4">
        {/* Header — LCOE */}
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-gray-900">Cost Analysis</h3>
          <span className="text-xs bg-[--rim]/10 text-[--rim] px-2 py-0.5 rounded">{data.regionName}</span>
        </div>

        <div className="text-center py-2 bg-gray-50 rounded-lg">
          <div className="text-2xl font-bold text-gray-900">{data.lcoeFormatted}</div>
          <div className="text-xs text-gray-500">Levelized Cost of Energy</div>
        </div>

        {data.warnings && data.warnings.length > 0 && (
          <div className="text-xs text-[--warn] bg-[--warn]/10 p-2 rounded">
            {data.warnings.join('; ')}
          </div>
        )}

        {/* Capex Breakdown */}
        <div>
          <h4 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Capital Expenditure</h4>
          <Row label="PV Array" value={data.capex.pv} pct={data.capex.pvPct} />
          <Row label="Battery Bank" value={data.capex.battery} pct={data.capex.batteryPct} />
          <Row label="Generator" value={data.capex.generator} pct={data.capex.generatorPct} />
          <Row label="BOS / Installation" value={data.capex.bos} pct={data.capex.bosPct} />
          <div className="border-t border-gray-100 mt-1 pt-1">
            <Row label="Total CAPEX" value={data.capex.total} />
          </div>
        </div>

        {/* Annual Costs */}
        <div>
          <h4 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Annual Operating Costs</h4>
          <Row label="Fuel" value={data.annualCosts.fuel} />
          <Row label="PV O&M" value={data.annualCosts.pvOM} />
          <Row label="Battery O&M" value={data.annualCosts.batteryOM} />
          <Row label="Generator O&M" value={data.annualCosts.generatorOM} />
          <div className="border-t border-gray-100 mt-1 pt-1">
            <Row label="Total Annual" value={data.annualCosts.totalAnnual} />
          </div>
        </div>

        {/* Lifecycle */}
        <div>
          <h4 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Lifecycle Summary</h4>
          <Row label="Lifecycle NPV" value={data.lifecycle.npv} />
          <Row label="Project Lifetime" value={`${data.lifecycle.projectYears} years`} />
          <Row label="Discount Rate" value={data.lifecycle.discountRate} />
          {data.batteryReplacementYears.length > 0 && (
            <Row label="Battery Replacement" value={`Year ${data.batteryReplacementYears.join(', ')}`} />
          )}
        </div>
      </div>
    </ToolCardShell>
  );
}
