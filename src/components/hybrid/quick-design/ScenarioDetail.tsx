'use client';

import type {
  QuickDesignBatterySizing,
  QuickDesignScenario,
} from '@/lib/hybrid-calculator/auto-sizer/types';
import type { MatchedProduct } from '@/lib/hybrid-calculator/auto-sizer/bom-matcher';
import type { ManufacturerMatch } from '@ebatt/types';
import type { ComponentCosts } from '@/lib/hybrid-calculator/cost-model/types';
import { computeComponentCosts, estimateBatteryCapacityKWh } from '@/lib/hybrid-calculator/cost-model';
import { LoadGenerationChart } from './LoadGenerationChart';
import { CostBreakdownPie } from './CostBreakdownPie';
import { VendorCard } from './VendorCard';

interface ScenarioDetailProps {
  scenario: QuickDesignScenario;
  matchedProducts?: MatchedProduct[];
  matchedVendors?: ManufacturerMatch[];
  onRequestQuote?: (manufacturerId: number) => void;
}

interface BOMRow {
  component: string;
  spec: string;
  value: string;
}

/** A pre-952 output has no chemistry and was sized as lithium. */
function chemistryLabel(chemistry: QuickDesignBatterySizing['chemistry']): string {
  if (chemistry === 'vrla') return 'Lead-acid (VRLA)';
  if (chemistry === 'vla') return 'Lead-acid (VLA)';
  return 'LFP (lithium)';
}

function buildBOMRows(scenario: QuickDesignScenario): BOMRow[] {
  const { simulationInput } = scenario;
  const rows: BOMRow[] = [];

  if (simulationInput.pv) {
    const pvKw = simulationInput.pv.pStc / 1000;
    rows.push({
      component: 'Solar PV',
      spec: 'Peak power',
      value: `${pvKw.toFixed(1)} kWp`,
    });
    if (simulationInput.pv.pInv > 0) {
      rows.push({
        component: 'Inverter',
        spec: 'Rated power',
        value: `${(simulationInput.pv.pInv / 1000).toFixed(1)} kW`,
      });
    }
  }

  if (simulationInput.battery) {
    const capacityKwh = estimateBatteryCapacityKWh(simulationInput);
    rows.push({
      component: 'Battery Bank',
      spec: 'Capacity',
      value: `${capacityKwh.toFixed(1)} kWh (${simulationInput.battery.nBatt} units)`,
    });
    rows.push({
      component: 'Battery Bank',
      spec: 'DC bus voltage',
      value: `${simulationInput.battery.vDc} V`,
    });
    if (scenario.batterySizing) {
      rows.push({
        component: 'Battery Bank',
        spec: 'Sizing method',
        value: `${scenario.batterySizing.methodVersion} — ${scenario.batterySizing.standard}`,
      });
      rows.push({
        component: 'Battery Bank',
        spec: 'Design temperature',
        value: `${scenario.batterySizing.designTemperatureC} °C (coldest monthly mean)`,
      });
      const { chemistry, ratedAh100h } = scenario.batterySizing;
      rows.push({
        component: 'Battery Bank',
        spec: 'Chemistry',
        value: chemistryLabel(chemistry),
      });
      const isLeadAcid = chemistry === 'vrla' || chemistry === 'vla';
      if (isLeadAcid && ratedAh100h != null) {
        rows.push({
          component: 'Battery Bank',
          spec: 'Capacity basis',
          value: `${ratedAh100h} Ah at 100 h`,
        });
      }
    }
  }

  if (simulationInput.generator) {
    const totalKw = simulationInput.generator.nGen * simulationInput.generator.pGen;
    rows.push({
      component: 'Generator',
      spec: 'Rated power',
      value: `${totalKw.toFixed(1)} kW (${simulationInput.generator.nGen}×${simulationInput.generator.pGen} kW)`,
    });
  }

  return rows;
}

function computeCosts(scenario: QuickDesignScenario): ComponentCosts {
  return computeComponentCosts(scenario.simulationInput, scenario.costConfig);
}

export function ScenarioDetail({
  scenario,
  matchedProducts,
  matchedVendors,
  onRequestQuote,
}: ScenarioDetailProps): React.ReactElement {
  const bomRows = buildBOMRows(scenario);
  const costs = computeCosts(scenario);

  return (
    <div className="mt-4 space-y-6 border-t border-slate-700 pt-4">
      {/* BOM Table */}
      <div>
        <h4 className="text-sm font-semibold text-slate-300 mb-2">Bill of Materials</h4>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-slate-400 border-b border-slate-700">
              <th className="text-left py-1.5 font-medium">Component</th>
              <th className="text-left py-1.5 font-medium">Specification</th>
              <th className="text-right py-1.5 font-medium">Value</th>
            </tr>
          </thead>
          <tbody>
            {bomRows.map((row, i) => (
              <tr key={`${row.component}-${row.spec}`} className={i % 2 === 0 ? 'bg-slate-800/30' : ''}>
                <td className="py-1.5 text-slate-300">{row.component}</td>
                <td className="py-1.5 text-slate-400">{row.spec}</td>
                <td className="py-1.5 text-right text-white font-mono">{row.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {scenario.batterySizing && (
          <>
            {scenario.batterySizing.provisional !== null && (
              <p className="text-xs text-amber-400">{scenario.batterySizing.provisional}</p>
            )}
            {scenario.batterySizing.designMarginNote !== null && (
              <p className="text-xs text-slate-400">{scenario.batterySizing.designMarginNote}</p>
            )}
            <p className="text-xs text-slate-400">
              {`Battery sized to supply ${Math.round(Math.min(scenario.batterySizing.batteryShare, 1) * 100)}% of the daily load between recharges${scenario.batterySizing.batteryShare > 1 ? ` for ${scenario.batterySizing.batteryShare.toFixed(2)} days` : ''}; PV and the generator serve the rest directly.`}
            </p>
          </>
        )}
      </div>

      {/* 24h Load vs PV Chart */}
      <div>
        <h4 className="text-sm font-semibold text-slate-300 mb-2">24-Hour Load vs Generation</h4>
        <LoadGenerationChart
          load={scenario.simulationInput.load}
          pv={scenario.simulationInput.pv}
        />
      </div>

      {/* Cost Breakdown Pie */}
      <div>
        <h4 className="text-sm font-semibold text-slate-300 mb-2">Capital Cost Breakdown</h4>
        <CostBreakdownPie costs={costs} />
      </div>

      {/* Matched Products */}
      {matchedProducts !== undefined && (
        <div>
          <h4 className="text-sm font-semibold text-slate-300 mb-2">Matched Products</h4>
          {matchedProducts.length === 0 ? (
            <p className="text-xs text-slate-500 italic">No products found in catalog for this configuration.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-slate-400 border-b border-slate-700">
                  <th className="text-left py-1.5 font-medium">Model</th>
                  <th className="text-left py-1.5 font-medium">Manufacturer</th>
                  <th className="text-right py-1.5 font-medium">Capacity</th>
                  <th className="text-right py-1.5 font-medium">Units</th>
                  <th className="text-right py-1.5 font-medium">Fit</th>
                </tr>
              </thead>
              <tbody>
                {matchedProducts.slice(0, 3).map((p, i) => (
                  <tr key={p.batteryId} className={i % 2 === 0 ? 'bg-slate-800/30' : ''}>
                    <td className="py-1.5 text-slate-300">{p.modelName}</td>
                    <td className="py-1.5 text-slate-400">{p.manufacturer}</td>
                    <td className="py-1.5 text-right text-white font-mono">{p.nominalCapacityAh} Ah</td>
                    <td className="py-1.5 text-right text-white font-mono">{p.unitsNeeded}</td>
                    <td className="py-1.5 text-right text-emerald-400 font-mono">{Math.round(p.capacityFitScore * 100)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Available Suppliers */}
      {matchedVendors !== undefined && (
        <div>
          <h4 className="text-sm font-semibold text-slate-300 mb-2">Available Suppliers</h4>
          {matchedVendors.length === 0 ? (
            <p className="text-xs text-slate-500 italic">
              Contact us for vendor recommendations.{' '}
              <a href="/contact" className="underline text-blue-400 hover:text-blue-300">Get in touch</a>
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2">
              {matchedVendors.map((v) => (
                <VendorCard
                  key={v.manufacturerId}
                  vendor={v}
                  onRequestQuote={onRequestQuote ?? (() => {})}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
