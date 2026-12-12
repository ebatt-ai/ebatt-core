'use client';

import { useMemo, useState, useCallback } from 'react';
import type { Resolution } from '@/lib/hybrid-calculator/chart-helpers';
import { downsampleHourly, formatWatt } from '@/lib/hybrid-calculator/chart-helpers';

interface HourlyPowerChartProps {
  hourlyLoad: number[];
  hourlyPV?: number[];
  hourlyGenerator?: number[];
  hourlyUnsupplied?: number[];
  resolution: Resolution;
}

interface Series {
  label: string;
  data: number[];
  color: string;
}

const CHART_W = 800;
const CHART_H = 260;
const PAD_L = 60;
const PAD_R = 16;
const PAD_T = 16;
const PAD_B = 28;
const PLOT_W = CHART_W - PAD_L - PAD_R;
const PLOT_H = CHART_H - PAD_T - PAD_B;
const Y_TICKS = 5;

function buildPath(data: number[], yMax: number): string {
  if (data.length === 0) return '';
  const xStep = PLOT_W / Math.max(data.length - 1, 1);
  const parts: string[] = [];
  for (let i = 0; i < data.length; i++) {
    const x = PAD_L + i * xStep;
    const y = PAD_T + PLOT_H - (data[i] / yMax) * PLOT_H;
    parts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return parts.join(' ');
}

export function HourlyPowerChart({
  hourlyLoad,
  hourlyPV,
  hourlyGenerator,
  hourlyUnsupplied,
  resolution,
}: HourlyPowerChartProps): React.ReactElement {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const allSeries = useMemo((): Series[] => {
    const series: Series[] = [
      { label: 'Load', data: downsampleHourly(hourlyLoad, resolution), color: '#94a3b8' },
    ];
    if (hourlyPV) {
      series.push({ label: 'PV', data: downsampleHourly(hourlyPV, resolution), color: '#eab308' });
    }
    if (hourlyGenerator) {
      series.push({ label: 'Generator', data: downsampleHourly(hourlyGenerator, resolution), color: '#22c55e' });
    }
    if (hourlyUnsupplied) {
      series.push({ label: 'Unsupplied', data: downsampleHourly(hourlyUnsupplied, resolution), color: '#ef4444' });
    }
    return series;
  }, [hourlyLoad, hourlyPV, hourlyGenerator, hourlyUnsupplied, resolution]);

  const yMax = useMemo((): number => {
    let max = 0;
    for (const s of allSeries) {
      for (const v of s.data) {
        if (v > max) max = v;
      }
    }
    return Math.max(max * 1.1, 1); // 10% headroom
  }, [allSeries]);

  const dataLen = allSeries[0]?.data.length ?? 0;

  const handleMouseMove = useCallback(
    (e: React.MouseEvent<SVGSVGElement>): void => {
      const svg = e.currentTarget;
      const rect = svg.getBoundingClientRect();
      const svgX = ((e.clientX - rect.left) / rect.width) * CHART_W;
      const plotX = svgX - PAD_L;
      if (plotX < 0 || plotX > PLOT_W || dataLen === 0) {
        setHoverIdx(null);
        return;
      }
      const idx = Math.round((plotX / PLOT_W) * (dataLen - 1));
      setHoverIdx(Math.min(Math.max(idx, 0), dataLen - 1));
    },
    [dataLen],
  );

  const handleMouseLeave = useCallback((): void => setHoverIdx(null), []);

  // Y-axis tick values
  const yTicks = useMemo((): number[] => {
    const ticks: number[] = [];
    for (let i = 0; i <= Y_TICKS; i++) {
      ticks.push((yMax / Y_TICKS) * i);
    }
    return ticks;
  }, [yMax]);

  return (
    <div className="space-y-2 hybrid-hourly-power-chart">
      <h3 className="text-sm font-medium text-slate-300 hybrid-hourly-power-chart__title">Power Output</h3>
      <svg
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        className="w-full hybrid-hourly-power-chart__svg"
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label="Hourly power output chart"
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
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

        {/* Series paths */}
        {allSeries.map((s) => (
          <path
            key={s.label}
            d={buildPath(s.data, yMax)}
            fill="none"
            stroke={s.color}
            strokeWidth={1.5}
            opacity={0.85}
          />
        ))}

        {/* Hover vertical line + tooltip */}
        {hoverIdx !== null && dataLen > 0 && (
          <>
            <line
              x1={PAD_L + (hoverIdx / Math.max(dataLen - 1, 1)) * PLOT_W}
              y1={PAD_T}
              x2={PAD_L + (hoverIdx / Math.max(dataLen - 1, 1)) * PLOT_W}
              y2={PAD_T + PLOT_H}
              stroke="#cbd5e1"
              strokeWidth={0.5}
              strokeDasharray="3,3"
            />
            <foreignObject
              x={Math.min(
                PAD_L + (hoverIdx / Math.max(dataLen - 1, 1)) * PLOT_W + 8,
                CHART_W - 140,
              )}
              y={PAD_T}
              width={130}
              height={allSeries.length * 16 + 8}
            >
              <div
                style={{
                  background: 'rgba(15,23,42,0.92)',
                  border: '1px solid #475569',
                  borderRadius: 4,
                  padding: '3px 6px',
                  fontSize: 9,
                  lineHeight: '14px',
                  color: '#e2e8f0',
                }}
              >
                {allSeries.map((s) => (
                  <div key={s.label}>
                    <span style={{ color: s.color }}>{s.label}:</span>{' '}
                    {formatWatt(s.data[hoverIdx] ?? 0)}
                  </div>
                ))}
              </div>
            </foreignObject>
          </>
        )}
      </svg>

      {/* Legend */}
      <div className="flex flex-wrap gap-x-4 gap-y-1 hybrid-hourly-power-chart__legend">
        {allSeries.map((s) => (
          <span key={s.label} className="flex items-center gap-1.5 text-xs text-slate-400 hybrid-hourly-power-chart__legend-item">
            <span className="inline-block w-3 h-0.5 rounded-sm" style={{ backgroundColor: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}
