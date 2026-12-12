/**
 * Chart helper functions for hybrid simulator time series visualization.
 * Pure functions — no DOM dependencies.
 * EBATT-103 Sprint 3.
 */

import type { SimulationOutput } from './engine/types';

export type Resolution = 'hourly' | 'daily' | 'weekly' | 'monthly';

const HOURS_PER_YEAR = 8760;

/** Month names for labels */
const MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/** Hours per month (non-leap year) */
const HOURS_PER_MONTH = [744, 672, 744, 720, 744, 720, 744, 744, 720, 744, 720, 744];

/**
 * Downsample hourly data by averaging values in each bucket.
 * Input must be 8760 elements. Returns averaged buckets.
 */
export function downsampleHourly(data: number[], mode: Resolution): number[] {
  if (mode === 'hourly') return data.slice(0, HOURS_PER_YEAR);

  if (mode === 'monthly') {
    const result: number[] = [];
    let offset = 0;
    for (const hours of HOURS_PER_MONTH) {
      let sum = 0;
      for (let i = offset; i < offset + hours && i < data.length; i++) {
        sum += data[i];
      }
      result.push(sum / hours);
      offset += hours;
    }
    return result;
  }

  const bucketSize = mode === 'daily' ? 24 : 168;
  const result: number[] = [];
  for (let i = 0; i < HOURS_PER_YEAR; i += bucketSize) {
    const end = Math.min(i + bucketSize, HOURS_PER_YEAR);
    let sum = 0;
    for (let j = i; j < end; j++) {
      sum += data[j];
    }
    result.push(sum / (end - i));
  }
  return result;
}

/**
 * Downsample hourly data by taking the peak (max) value per bucket.
 * Useful for highlighting worst-case unsupplied demand.
 */
export function downsampleMax(data: number[], mode: Resolution): number[] {
  if (mode === 'hourly') return data.slice(0, HOURS_PER_YEAR);

  if (mode === 'monthly') {
    const result: number[] = [];
    let offset = 0;
    for (const hours of HOURS_PER_MONTH) {
      let max = 0;
      for (let i = offset; i < offset + hours && i < data.length; i++) {
        if (data[i] > max) max = data[i];
      }
      result.push(max);
      offset += hours;
    }
    return result;
  }

  const bucketSize = mode === 'daily' ? 24 : 168;
  const result: number[] = [];
  for (let i = 0; i < HOURS_PER_YEAR; i += bucketSize) {
    const end = Math.min(i + bucketSize, HOURS_PER_YEAR);
    let max = 0;
    for (let j = i; j < end; j++) {
      if (data[j] > max) max = data[j];
    }
    result.push(max);
  }
  return result;
}

/**
 * Build x-axis time labels matching the downsampled data length.
 */
export function buildTimeLabels(mode: Resolution): string[] {
  if (mode === 'monthly') return MONTH_NAMES.slice();

  if (mode === 'daily') {
    const labels: string[] = [];
    for (let d = 0; d < 365; d++) {
      // Find which month this day belongs to
      let hoursSoFar = 0;
      let monthIdx = 0;
      for (let m = 0; m < 12; m++) {
        const daysInMonth = HOURS_PER_MONTH[m] / 24;
        if (d < hoursSoFar / 24 + daysInMonth) {
          monthIdx = m;
          break;
        }
        hoursSoFar += HOURS_PER_MONTH[m];
      }
      const dayInMonth = d - Math.floor(hoursSoFar / 24) + 1;
      labels.push(`${MONTH_NAMES[monthIdx]} ${dayInMonth}`);
    }
    return labels;
  }

  if (mode === 'weekly') {
    const weekCount = Math.ceil(HOURS_PER_YEAR / 168);
    const labels: string[] = [];
    for (let w = 0; w < weekCount; w++) {
      labels.push(`W${w + 1}`);
    }
    return labels;
  }

  // hourly — just hour indices
  const labels: string[] = [];
  for (let h = 0; h < HOURS_PER_YEAR; h++) {
    labels.push(`${h}`);
  }
  return labels;
}

/**
 * Adaptive watt formatting: "1.2 kW" / "450 W" / "2.3 MW".
 */
export function formatWatt(w: number): string {
  const abs = Math.abs(w);
  if (abs >= 1_000_000) return `${(w / 1_000_000).toFixed(1)} MW`;
  if (abs >= 1_000) return `${(w / 1_000).toFixed(1)} kW`;
  return `${Math.round(w)} W`;
}

/**
 * Export simulation output as RFC 4180 CSV.
 * Topology-conditional columns: only includes series that exist.
 */
export function exportCsv(output: SimulationOutput, topologyId: number): string {
  const headers = ['Hour', 'Load_W'];
  const hasHourlyPV = output.hourlyPV != null;
  const hasHourlyGen = output.hourlyGenerator != null;
  const hasHourlySoC = output.hourlySoC != null;
  const hasUnsupplied = output.hourlyUnsupplied != null;
  const hasExcessPV = output.hourlyExcessPV != null;
  const hasExcessGen = output.hourlyExcessGen != null;

  if (hasHourlyPV) headers.push('PV_W');
  if (hasHourlyGen) headers.push('Generator_W');
  if (hasHourlySoC) headers.push('SoC_pct');
  if (hasUnsupplied) headers.push('Unsupplied_W');
  if (hasExcessPV) headers.push('ExcessPV_W');
  if (hasExcessGen) headers.push('ExcessGen_W');

  const rows: string[] = [headers.join(',')];

  for (let h = 0; h < HOURS_PER_YEAR; h++) {
    const cols: string[] = [String(h), String(output.hourlyLoad[h] ?? 0)];
    if (hasHourlyPV) cols.push(String(output.hourlyPV![h] ?? 0));
    if (hasHourlyGen) cols.push(String(output.hourlyGenerator![h] ?? 0));
    if (hasHourlySoC) {
      // hourlySoC has 8761 elements; index h+1 aligns SoC with end-of-hour
      cols.push(String(output.hourlySoC![h + 1] ?? output.hourlySoC![h] ?? 0));
    }
    if (hasUnsupplied) cols.push(String(output.hourlyUnsupplied![h] ?? 0));
    if (hasExcessPV) cols.push(String(output.hourlyExcessPV![h] ?? 0));
    if (hasExcessGen) cols.push(String(output.hourlyExcessGen![h] ?? 0));
    rows.push(cols.join(','));
  }

  return rows.join('\n');
}

export { HOURS_PER_YEAR, MONTH_NAMES, HOURS_PER_MONTH };
