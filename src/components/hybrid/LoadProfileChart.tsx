'use client';

import { useMemo } from 'react';

interface LoadProfileChartProps {
  summerLoads: string[];
  winterLoads: string[];
}

function parseLoad(value: string): number {
  const n = parseFloat(value);
  return isNaN(n) ? 0 : n;
}

const CHART_WIDTH = 480;
const CHART_HEIGHT = 120;
const BAR_GROUP_GAP = 2;
const BAR_GAP = 1;
const Y_PADDING = 8;

export function LoadProfileChart({
  summerLoads,
  winterLoads,
}: LoadProfileChartProps): React.ReactElement {
  const { summerParsed, winterParsed, maxValue } = useMemo(() => {
    const s = summerLoads.map(parseLoad);
    const w = winterLoads.map(parseLoad);
    const max = Math.max(...s, ...w, 1);
    return { summerParsed: s, winterParsed: w, maxValue: max };
  }, [summerLoads, winterLoads]);

  const groupWidth = (CHART_WIDTH - BAR_GROUP_GAP * 24) / 24;
  const barWidth = (groupWidth - BAR_GAP) / 2;
  const usableHeight = CHART_HEIGHT - Y_PADDING;

  function barHeight(value: number): number {
    return (value / maxValue) * usableHeight;
  }

  return (
    <div className="w-full hybrid-load-profile-chart">
      <div className="flex items-center gap-4 mb-2 hybrid-load-profile-chart__legend">
        <span className="flex items-center gap-1.5 text-xs text-slate-400">
          <span className="inline-block w-3 h-2 rounded-sm bg-blue-500 hybrid-load-profile-chart__swatch" data-series="summer" />
          Summer
        </span>
        <span className="flex items-center gap-1.5 text-xs text-slate-400">
          <span className="inline-block w-3 h-2 rounded-sm bg-amber-500 hybrid-load-profile-chart__swatch" data-series="winter" />
          Winter
        </span>
        <span className="ml-auto text-xs text-slate-500 hybrid-load-profile-chart__peak">
          Peak: {maxValue.toFixed(1)} kW
        </span>
      </div>
      <svg
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        className="w-full h-28 bg-slate-900 rounded-lg border border-slate-700 hybrid-load-profile-chart__svg"
        preserveAspectRatio="none"
        role="img"
        aria-label="24-hour load profile chart"
      >
        {summerParsed.map((sVal, i) => {
          const wVal = winterParsed[i];
          const groupX = i * (groupWidth + BAR_GROUP_GAP);
          const sH = barHeight(sVal);
          const wH = barHeight(wVal);
          return (
            <g key={i}>
              <rect
                x={groupX}
                y={CHART_HEIGHT - sH}
                width={barWidth}
                height={sH}
                fill="#3b82f6"
                rx={1}
              />
              <rect
                x={groupX + barWidth + BAR_GAP}
                y={CHART_HEIGHT - wH}
                width={barWidth}
                height={wH}
                fill="#f59e0b"
                rx={1}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
}
