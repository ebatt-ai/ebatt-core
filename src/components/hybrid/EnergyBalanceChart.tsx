'use client';

import { useMemo } from 'react';
import type { SimulationSummary } from '@/lib/hybrid-calculator/engine/types';
import { hasPV, hasBattery, hasGenerator } from './SummaryCards';

interface EnergyBalanceChartProps {
  summary: SimulationSummary;
  topologyId: number;
}

interface Segment {
  label: string;
  value: number;
  color: string;
}

const BAR_HEIGHT = 36;
const CHART_WIDTH = 600;
const LEGEND_GAP = 8;

function buildSegments(summary: SimulationSummary, topologyId: number): Segment[] {
  const segments: Segment[] = [];

  if (hasPV(topologyId) && summary.pvOutput) {
    segments.push({ label: 'Useful PV', value: summary.pvOutput.usefulPV, color: '#eab308' });
  }

  if (hasBattery(topologyId) && summary.batterySupplied != null) {
    segments.push({ label: 'Battery', value: summary.batterySupplied, color: '#3b82f6' });
  }

  if (hasGenerator(topologyId) && summary.generatorOutput) {
    segments.push({ label: 'Generator', value: summary.generatorOutput.loadSupplied, color: '#22c55e' });
  }

  segments.push({ label: 'Unsupplied', value: summary.energyUnsupplied, color: '#ef4444' });

  return segments;
}

export function EnergyBalanceChart({ summary, topologyId }: EnergyBalanceChartProps): React.ReactElement {
  const segments = useMemo(() => buildSegments(summary, topologyId), [summary, topologyId]);

  const total = useMemo(() => {
    const sum = segments.reduce((acc, s) => acc + s.value, 0);
    return Math.max(sum, 1); // prevent division by zero
  }, [segments]);

  return (
    <div className="space-y-3 hybrid-energy-balance">
      <h3 className="text-sm font-medium text-slate-300 hybrid-energy-balance__title">Energy Balance</h3>
      <svg
        viewBox={`0 0 ${CHART_WIDTH} ${BAR_HEIGHT}`}
        className="w-full h-10 rounded-lg overflow-hidden hybrid-energy-balance__svg"
        preserveAspectRatio="none"
        role="img"
        aria-label="Energy balance stacked bar chart"
      >
        {segments.reduce<{ rects: React.ReactElement[]; x: number }>(
          (acc, seg, i) => {
            const width = (seg.value / total) * CHART_WIDTH;
            if (width < 0.5) return acc; // skip invisible segments
            acc.rects.push(
              <rect
                key={seg.label}
                x={acc.x}
                y={0}
                width={width}
                height={BAR_HEIGHT}
                fill={seg.color}
                opacity={0.85}
              >
                <title>{`${seg.label}: ${seg.value.toFixed(0)} kWh (${((seg.value / total) * 100).toFixed(1)}%)`}</title>
              </rect>
            );
            // Percentage label inside bar if wide enough
            if (width > 40) {
              const pct = ((seg.value / total) * 100).toFixed(0);
              acc.rects.push(
                <text
                  key={`${seg.label}-label`}
                  x={acc.x + width / 2}
                  y={BAR_HEIGHT / 2 + 1}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fill="white"
                  fontSize={11}
                  fontWeight={600}
                >
                  {pct}%
                </text>
              );
            }
            acc.x += width;
            return acc;
          },
          { rects: [], x: 0 }
        ).rects}
      </svg>
      <div className="flex flex-wrap gap-x-4 gap-y-1 hybrid-energy-balance__legend" style={{ marginTop: LEGEND_GAP }}>
        {segments.map((seg) => (
          <span key={seg.label} className="flex items-center gap-1.5 text-xs text-slate-400 hybrid-energy-balance__legend-item">
            <span
              className="inline-block w-3 h-2 rounded-sm"
              style={{ backgroundColor: seg.color }}
            />
            {seg.label}: {seg.value.toFixed(0)} kWh
          </span>
        ))}
      </div>
    </div>
  );
}

export { buildSegments };
