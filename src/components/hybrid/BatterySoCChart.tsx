'use client';

import { useMemo, useState, useCallback } from 'react';
import type { Resolution } from '@/lib/hybrid-calculator/chart-helpers';
import { downsampleHourly } from '@/lib/hybrid-calculator/chart-helpers';

interface BatterySoCChartProps {
  hourlySoC: number[];
  resolution: Resolution;
}

const CHART_W = 800;
const CHART_H = 220;
const PAD_L = 48;
const PAD_R = 16;
const PAD_T = 16;
const PAD_B = 28;
const PLOT_W = CHART_W - PAD_L - PAD_R;
const PLOT_H = CHART_H - PAD_T - PAD_B;
const Y_MAX = 100; // SoC is always 0-100%

function buildLinePath(data: number[]): string {
  if (data.length === 0) return '';
  const xStep = PLOT_W / Math.max(data.length - 1, 1);
  const parts: string[] = [];
  for (let i = 0; i < data.length; i++) {
    const x = PAD_L + i * xStep;
    const y = PAD_T + PLOT_H - (data[i] / Y_MAX) * PLOT_H;
    parts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return parts.join(' ');
}

function buildAreaPath(data: number[]): string {
  if (data.length === 0) return '';
  const xStep = PLOT_W / Math.max(data.length - 1, 1);
  const lineParts: string[] = [];
  for (let i = 0; i < data.length; i++) {
    const x = PAD_L + i * xStep;
    const y = PAD_T + PLOT_H - (data[i] / Y_MAX) * PLOT_H;
    lineParts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
  }
  // Close to bottom
  const lastX = PAD_L + (data.length - 1) * xStep;
  const bottom = PAD_T + PLOT_H;
  lineParts.push(`L${lastX.toFixed(1)},${bottom}`);
  lineParts.push(`L${PAD_L},${bottom}`);
  lineParts.push('Z');
  return lineParts.join(' ');
}

export function BatterySoCChart({ hourlySoC, resolution }: BatterySoCChartProps): React.ReactElement {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  // Trim 8761→8760 (remove initial state element at index 0)
  const trimmed = useMemo((): number[] => {
    if (hourlySoC.length > 8760) return hourlySoC.slice(1, 8761);
    return hourlySoC.slice(0, 8760);
  }, [hourlySoC]);

  const data = useMemo((): number[] => downsampleHourly(trimmed, resolution), [trimmed, resolution]);

  const handleMouseMove = useCallback(
    (e: React.MouseEvent<SVGSVGElement>): void => {
      const svg = e.currentTarget;
      const rect = svg.getBoundingClientRect();
      const svgX = ((e.clientX - rect.left) / rect.width) * CHART_W;
      const plotX = svgX - PAD_L;
      if (plotX < 0 || plotX > PLOT_W || data.length === 0) {
        setHoverIdx(null);
        return;
      }
      const idx = Math.round((plotX / PLOT_W) * (data.length - 1));
      setHoverIdx(Math.min(Math.max(idx, 0), data.length - 1));
    },
    [data.length],
  );

  const handleMouseLeave = useCallback((): void => setHoverIdx(null), []);

  const yTicks = [0, 20, 40, 60, 80, 100];

  return (
    <div className="space-y-2 hybrid-batt-soc-chart">
      <h3 className="text-sm font-medium text-slate-300 hybrid-batt-soc-chart__title">
        Battery State of Charge
        <span className="text-xs text-slate-500 ml-2 hybrid-batt-soc-chart__initial">
          Initial SoC: {hourlySoC[0]?.toFixed(1) ?? '—'}%
        </span>
      </h3>
      <svg
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        className="w-full hybrid-batt-soc-chart__svg"
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label="Battery state of charge chart"
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
      >
        <defs>
          <linearGradient id="soc-fill-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#22c55e" stopOpacity={0.3} />
            <stop offset="50%" stopColor="#eab308" stopOpacity={0.2} />
            <stop offset="80%" stopColor="#ef4444" stopOpacity={0.15} />
            <stop offset="100%" stopColor="#ef4444" stopOpacity={0.05} />
          </linearGradient>
        </defs>

        {/* Y-axis grid + labels */}
        {yTicks.map((val) => {
          const y = PAD_T + PLOT_H - (val / Y_MAX) * PLOT_H;
          return (
            <g key={val}>
              <line x1={PAD_L} y1={y} x2={CHART_W - PAD_R} y2={y} stroke="#334155" strokeWidth={0.5} />
              <text x={PAD_L - 6} y={y + 3} textAnchor="end" fill="#94a3b8" fontSize={9}>
                {val}%
              </text>
            </g>
          );
        })}

        {/* 20% threshold line (red) */}
        <line
          x1={PAD_L}
          y1={PAD_T + PLOT_H - (20 / Y_MAX) * PLOT_H}
          x2={CHART_W - PAD_R}
          y2={PAD_T + PLOT_H - (20 / Y_MAX) * PLOT_H}
          stroke="#ef4444"
          strokeWidth={0.8}
          strokeDasharray="4,4"
          opacity={0.5}
        />

        {/* 80% threshold line (green) */}
        <line
          x1={PAD_L}
          y1={PAD_T + PLOT_H - (80 / Y_MAX) * PLOT_H}
          x2={CHART_W - PAD_R}
          y2={PAD_T + PLOT_H - (80 / Y_MAX) * PLOT_H}
          stroke="#22c55e"
          strokeWidth={0.8}
          strokeDasharray="4,4"
          opacity={0.5}
        />

        {/* Area fill */}
        <path d={buildAreaPath(data)} fill="url(#soc-fill-grad)" />

        {/* SoC line */}
        <path d={buildLinePath(data)} fill="none" stroke="#3b82f6" strokeWidth={1.5} />

        {/* Hover indicator */}
        {hoverIdx !== null && data.length > 0 && (
          <>
            <line
              x1={PAD_L + (hoverIdx / Math.max(data.length - 1, 1)) * PLOT_W}
              y1={PAD_T}
              x2={PAD_L + (hoverIdx / Math.max(data.length - 1, 1)) * PLOT_W}
              y2={PAD_T + PLOT_H}
              stroke="#cbd5e1"
              strokeWidth={0.5}
              strokeDasharray="3,3"
            />
            <circle
              cx={PAD_L + (hoverIdx / Math.max(data.length - 1, 1)) * PLOT_W}
              cy={PAD_T + PLOT_H - (data[hoverIdx] / Y_MAX) * PLOT_H}
              r={3}
              fill="#3b82f6"
              stroke="white"
              strokeWidth={1}
            />
            <text
              x={Math.min(
                PAD_L + (hoverIdx / Math.max(data.length - 1, 1)) * PLOT_W + 8,
                CHART_W - 60,
              )}
              y={PAD_T + 14}
              fill="#e2e8f0"
              fontSize={10}
            >
              SoC: {data[hoverIdx].toFixed(1)}%
            </text>
          </>
        )}
      </svg>
    </div>
  );
}
