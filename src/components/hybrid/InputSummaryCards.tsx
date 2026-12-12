'use client';

import { getRequiredSections } from '@/lib/hybrid-calculator/form-types';
import type { HybridFormState } from '@/lib/hybrid-calculator/form-types';
import type { TopologyType } from '@/lib/hybrid-calculator/engine/types';

/** Topology display names (matches TopologySelector) */
const TOPOLOGY_NAMES: Record<number, string> = {
  1: 'Genset Only',
  2: 'PV + Genset',
  3: 'PV + Battery',
  4: 'PV + Battery + Genset',
};

/** Control mode display names */
const CONTROL_MODE_NAMES: Record<number, string> = {
  1: 'Load Following',
  2: 'Cycle Charging',
  3: 'Ramp Control',
  4: 'Combined Dispatch',
};

interface InputSummaryCardsProps {
  formState: HybridFormState;
}

function SummaryCard({ title, children }: { title: string; children: React.ReactNode }): React.ReactElement {
  return (
    <div className="rounded-lg border border-slate-700 bg-slate-900/60 p-4 hybrid-input-summary__card">
      <h3 className="text-sm font-semibold text-slate-300 uppercase tracking-wide mb-3 hybrid-input-summary__card-title">{title}</h3>
      {children}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }): React.ReactElement {
  return (
    <div className="flex justify-between py-1 text-sm hybrid-input-summary__row">
      <span className="text-slate-400 hybrid-input-summary__row-label">{label}</span>
      <span className="text-slate-200 font-medium hybrid-input-summary__row-value">{value}</span>
    </div>
  );
}

/** Compute peak and average from a 24-element load array */
export function computeLoadStats(loads: string[]): { peak: string; average: string } {
  const nums = loads.map(Number).filter(n => !isNaN(n));
  if (nums.length === 0) return { peak: '0', average: '0' };
  const peak = Math.max(...nums);
  const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
  return { peak: peak.toFixed(1), average: avg.toFixed(1) };
}

export function InputSummaryCards({ formState }: InputSummaryCardsProps): React.ReactElement {
  const sections = getRequiredSections(formState.topology);
  const summerStats = computeLoadStats(formState.summerLoads);
  const winterStats = computeLoadStats(formState.winterLoads);

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 hybrid-input-summary">
      {/* System Config */}
      <SummaryCard title="System Configuration">
        <Row label="Topology" value={TOPOLOGY_NAMES[formState.topology as number] ?? 'Not selected'} />
        <Row label="Latitude" value={`${formState.latitude}\u00B0`} />
        <Row label="Longitude" value={`${formState.longitude}\u00B0`} />
        {formState.topology === 4 && (
          <Row label="Control Mode" value={CONTROL_MODE_NAMES[formState.controlMode] ?? String(formState.controlMode)} />
        )}
      </SummaryCard>

      {/* Load Profile */}
      <SummaryCard title="Load Profile">
        <Row label="Preset" value={formState.loadPreset} />
        <Row label="Summer Peak" value={`${summerStats.peak} kW`} />
        <Row label="Summer Average" value={`${summerStats.average} kW`} />
        <Row label="Winter Peak" value={`${winterStats.peak} kW`} />
        <Row label="Winter Average" value={`${winterStats.average} kW`} />
        <Row label="Summer Sigma" value={formState.summerSigma} />
        <Row label="Winter Sigma" value={formState.winterSigma} />
      </SummaryCard>

      {/* PV */}
      {sections.pv && (
        <SummaryCard title="Solar PV">
          <Row label="DC Output" value={`${formState.pv.dcOutput} W`} />
          <Row label="AC Output" value={`${formState.pv.acOutput} W`} />
          <Row label="Coupling" value={formState.pv.coupling} />
          <Row label="Tilt" value={`${formState.pv.tilt}\u00B0`} />
          <Row label="Azimuth" value={`${formState.pv.azimuth}\u00B0`} />
          <Row label="Efficiency" value={`${formState.pv.efficiency}%`} />
          <Row label="Albedo" value={`${formState.pv.albedo}%`} />
        </SummaryCard>
      )}

      {/* Battery */}
      {sections.battery && (
        <SummaryCard title="Battery Storage">
          <Row label="Units" value={formState.battery.numBatteries} />
          <Row label="Capacity" value={`${formState.battery.nominalCapacity} Ah`} />
          <Row label="Voltage" value={`${formState.battery.nominalVoltage} V`} />
          <Row label="Efficiency" value={`${formState.battery.efficiency}%`} />
          <Row label="Min SoC" value={`${formState.battery.minCharge}%`} />
          <Row label="Initial SoC" value={`${formState.battery.initialCharge}%`} />
        </SummaryCard>
      )}

      {/* Generator */}
      {sections.generator && (
        <SummaryCard title="Generator">
          <Row label="Units" value={formState.generator.numGenerators} />
          <Row label="Rated Power" value={`${formState.generator.nominalCapacity} kW`} />
          <Row label="Min Loading" value={`${formState.generator.minLoading}%`} />
          <Row label="Fuel Efficiency" value={`${formState.generator.fuelEfficiency} L/kWh`} />
          <Row label="Charger Efficiency" value={`${formState.generator.chargerEfficiency}%`} />
        </SummaryCard>
      )}
    </div>
  );
}
