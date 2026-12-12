'use client';

import { useMemo } from 'react';
import type { Resolution } from '@/lib/hybrid-calculator/chart-helpers';
import { downsampleMax, formatWatt } from '@/lib/hybrid-calculator/chart-helpers';

interface UnsuppliedChartProps {
  hourlyUnsupplied: number[];
  resolution: Resolution;
}

const CHART_W = 800;
const CHART_H = 180;
const PAD_L = 60;
const PAD_R = 16;
const PAD_T = 16;
const PAD_B = 28;
const PLOT_W = CHART_W - PAD_L - PAD_R;
const PLOT_H = CHART_H - PAD_T - PAD_B;
const Y_TICKS = 4;

export function UnsuppliedChart({ hourlyUnsupplied, resolution }: UnsuppliedChartProps): React.ReactElement {
  const data = useMemo(
    (): number[] => downsampleMax(hourlyUnsupplied, resolution),
    [hourlyUnsupplied, resolution],
  );

  const yMax = useMemo((): number => {
    let max = 0;
    for (const v of data) {
      if (v > max) max = v;
    }
    return Math.max(max * 1.1, 1);
  }, [data]);

  const totalUnsuppliedKWh = useMemo((): number => {
    let sum = 0;
    for (const v of hourlyUnsupplied) sum += v;
    return sum / 1000; // W·h → kWh
  }, [hourlyUnsupplied]);

  const deficitHours = useMemo((): number => {
    let count = 0;
    for (const v of hourlyUnsupplied) {
      if (v > 0) count++;
    }
    return count;
  }, [hourlyUnsupplied]);

  const barWidth = Math.max(PLOT_W / data.length, 0.5);

  const yTicks = useMemo((): number[] => {
    const ticks: number[] = [];
    for (let i = 0; i <= Y_TICKS; i++) {
      ticks.push((yMax / Y_TICKS) * i);
    }
    return ticks;
  }, [yMax]);

  return (
    <div className="space-y-2 hybrid-unsupplied-chart">
      <div className="flex items-baseline justify-between hybrid-unsupplied-chart__header" data-deficit={deficitHours > 0 ? 'present' : 'none'}>
        <h3 className="text-sm font-medium text-slate-300 hybrid-unsupplied-chart__title">Unsupplied Demand</h3>
        <span className="text-xs text-slate-400 hybrid-unsupplied-chart__caption">
          {totalUnsuppliedKWh.toFixed(1)} kWh unmet across {deficitHours} hours
        </span>
      </div>
      <svg
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        className="w-full hybrid-unsupplied-chart__svg"
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label="Unsupplied demand chart"
      >
        {/* Y-axis grid + labels */}
        {yTicks.map((val) => {
          const y = PAD_T + PLOT_H - (val / yMax) * PLOT_H;
          return (
            <g key={val}>
              <line x1={PAD_L} y1={y} x2={CHART_W - PAD_R} y2={y} stroke="#334155" strokeWidth={0.5} />
              <text x={PAD_L - 6} y={y + 3} textAnchor="end" fill="#94a3b8" fontSize={9}>
                {formatWatt(val)}
              </text>
            </g>
          );
        })}

        {/* Bars */}
        {data.map((val, i) => {
          if (val <= 0) return null;
          const x = PAD_L + (i / data.length) * PLOT_W;
          const h = (val / yMax) * PLOT_H;
          const y = PAD_T + PLOT_H - h;
          return (
            <rect
              key={i}
              x={x}
              y={y}
              width={barWidth}
              height={h}
              fill="#ef4444"
              opacity={0.7}
            >
              <title>{formatWatt(val)}</title>
            </rect>
          );
        })}
      </svg>
    </div>
  );
}
