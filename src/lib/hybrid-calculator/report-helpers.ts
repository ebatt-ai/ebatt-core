/**
 * Report helper functions for hybrid simulation PDF report generation.
 * Pure functions — no DOM dependencies.
 * EBATT-103 Sprint 4.
 */

import type { SimulationSummary } from './engine/types';
import type { HybridFormState } from './form-types';
import { HOURS_PER_MONTH } from './chart-helpers';

const TOPOLOGY_NAMES: Record<number, string> = {
  1: 'Generator Only',
  2: 'PV + Generator',
  3: 'PV + Battery',
  4: 'PV + Battery + Generator',
};

const MONTH_LABELS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const CONTROL_MODE_LABELS: Record<number, string> = {
  1: 'Load Following',
  2: 'Charge Depleting',
  3: 'Ramp Control',
  4: 'Scheduled Dispatch',
};

interface LabelValue {
  label: string;
  value: string;
}

/**
 * Sum 8760 hourly values into 12 monthly totals using HOURS_PER_MONTH buckets.
 * Input must be 8760 elements. Values are summed (not averaged).
 */
export function monthlyTotals(hourlyData: number[]): number[] {
  const result: number[] = [];
  let offset = 0;
  for (const hours of HOURS_PER_MONTH) {
    let sum = 0;
    const end = Math.min(offset + hours, hourlyData.length);
    for (let i = offset; i < end; i++) {
      sum += hourlyData[i];
    }
    result.push(sum);
    offset += hours;
  }
  return result;
}

/**
 * Adaptive kWh/MWh formatter.
 * Converts Wh input to kWh or MWh display.
 */
export function formatKwh(wh: number): string {
  const kwh = wh / 1000;
  const abs = Math.abs(kwh);
  if (abs >= 10_000) return `${(kwh / 1000).toFixed(1)} MWh`;
  if (abs >= 100) return `${Math.round(kwh).toLocaleString()} kWh`;
  if (abs >= 1) return `${kwh.toFixed(1)} kWh`;
  return `${kwh.toFixed(2)} kWh`;
}

/**
 * Format a percentage value for display.
 */
export function formatPercent(pct: number): string {
  if (pct >= 10) return `${pct.toFixed(1)}%`;
  return `${pct.toFixed(2)}%`;
}

/**
 * Build energy balance rows from SimulationSummary for PDF table.
 * Topology-conditional: hides battery rows for Gen-Only, hides generator rows for PV-Battery.
 */
export function energyBalanceRows(
  summary: SimulationSummary,
  topologyId: number,
): LabelValue[] {
  const rows: LabelValue[] = [
    { label: 'Total Energy Demand', value: formatKwh(summary.totalEnergyDemand) },
    { label: 'Energy Unsupplied', value: formatKwh(summary.energyUnsupplied) },
    { label: 'Demand Met', value: formatPercent(100 - summary.unsuppliedPercent) },
  ];

  if (summary.pvOutput && topologyId !== 1) {
    rows.push(
      { label: 'Total PV Generation', value: formatKwh(summary.pvOutput.totalPV) },
      { label: 'Useful PV', value: formatKwh(summary.pvOutput.usefulPV) },
      { label: 'Excess PV', value: formatKwh(summary.pvOutput.excessPV) },
    );
  }

  if (summary.batterySupplied != null && topologyId >= 3) {
    rows.push(
      { label: 'Battery Supplied', value: formatKwh(summary.batterySupplied) },
    );
  }

  if (summary.generatorOutput && topologyId !== 3) {
    rows.push(
      { label: 'Generator Supplied', value: formatKwh(summary.generatorOutput.loadSupplied) },
      { label: 'Excess Generator', value: formatKwh(summary.generatorOutput.excessGen) },
      { label: 'Fuel Used', value: `${summary.generatorOutput.fuelUsed.toFixed(1)} L` },
    );
  }

  return rows;
}

/**
 * Build input summary rows from HybridFormState for PDF cover page.
 * Shows key parameters: topology, location, control mode, component specs.
 */
export function inputSummaryRows(formState: HybridFormState): LabelValue[] {
  const rows: LabelValue[] = [
    { label: 'Topology', value: TOPOLOGY_NAMES[formState.topology ?? 0] ?? 'Unknown' },
    { label: 'Latitude', value: `${formState.latitude}°` },
    { label: 'Longitude', value: `${formState.longitude}°` },
  ];

  if (formState.topology === 4) {
    rows.push({
      label: 'Control Mode',
      value: CONTROL_MODE_LABELS[formState.controlMode] ?? `Mode ${formState.controlMode}`,
    });
  }

  if (formState.topology !== 1) {
    rows.push(
      { label: 'PV Peak Power', value: `${formState.pv.dcOutput} kWp` },
      { label: 'PV Tilt', value: `${formState.pv.tilt}°` },
    );
  }

  if (formState.topology && formState.topology >= 3) {
    rows.push(
      { label: 'Battery Capacity', value: `${formState.battery.nominalCapacity} Ah` },
      { label: 'Battery Units', value: formState.battery.numBatteries },
    );
  }

  if (formState.topology !== 3) {
    rows.push(
      { label: 'Generator Rated Power', value: `${formState.generator.nominalCapacity} kW` },
      { label: 'Number of Generators', value: formState.generator.numGenerators },
    );
  }

  return rows;
}

export interface MonthlyRow {
  month: string;
  load: string;
  pv: string;
  generator: string;
  battery: string;
  unsupplied: string;
}

/**
 * Build monthly breakdown table rows from hourly data arrays.
 * Converts W*h sums to kWh strings. Topology-conditional columns show 'N/A'.
 */
export function monthlyBreakdownRows(
  hourlyLoad: number[],
  topologyId: number,
  hourlyPV?: number[],
  hourlyGenerator?: number[],
  hourlySoC?: number[],
  hourlyUnsupplied?: number[],
): MonthlyRow[] {
  const loadMonthly = monthlyTotals(hourlyLoad);
  const pvMonthly = hourlyPV ? monthlyTotals(hourlyPV) : null;
  const genMonthly = hourlyGenerator ? monthlyTotals(hourlyGenerator) : null;
  const unsMonthly = hourlyUnsupplied ? monthlyTotals(hourlyUnsupplied) : null;

  return MONTH_LABELS.map((month, i) => ({
    month,
    load: formatKwh(loadMonthly[i]),
    pv: pvMonthly && topologyId !== 1 ? formatKwh(pvMonthly[i]) : 'N/A',
    generator: genMonthly && topologyId !== 3 ? formatKwh(genMonthly[i]) : 'N/A',
    battery: topologyId >= 3 ? (hourlySoC ? 'Yes' : 'N/A') : 'N/A',
    unsupplied: unsMonthly ? formatKwh(unsMonthly[i]) : '0 kWh',
  }));
}

export { TOPOLOGY_NAMES, MONTH_LABELS, CONTROL_MODE_LABELS };
export type { LabelValue };
