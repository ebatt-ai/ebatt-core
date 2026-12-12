'use client';

import { useState, useMemo, useCallback } from 'react';
import {
  ScatterChart,
  Scatter,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from 'recharts';
import type { ParetoSolution } from '@/lib/hybrid-calculator/optimizer/types';
import type { ObjectiveAxis } from './types';
import { AXIS_LABELS, extractMetric } from './types';

interface ParetoScatterProps {
  paretoFront: ParetoSolution[];
  curatedScenarios: ParetoSolution[];
  selectedIndex: number | null;
  onSelectSolution: (index: number) => void;
}

const AXIS_OPTIONS = Object.entries(AXIS_LABELS) as [ObjectiveAxis, string][];

interface ScatterPoint {
  x: number;
  y: number;
  colorValue: number;
  index: number;
  isCurated: boolean;
  label: string;
}

/** Interpolate between blue (#3b82f6) and red (#ef4444) based on t in [0,1]. */
function interpolateColor(t: number): string {
  const r = Math.round(59 + (239 - 59) * t);
  const g = Math.round(130 + (68 - 130) * t);
  const b = Math.round(246 + (68 - 246) * t);
  return `rgb(${r},${g},${b})`;
}

function AxisSelector({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: ObjectiveAxis;
  onChange: (axis: ObjectiveAxis) => void;
}): React.ReactElement {
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="text-xs text-slate-400">{label}:</label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value as ObjectiveAxis)}
        className="px-2 py-1 rounded bg-slate-800 border border-slate-700 text-xs text-white focus:border-blue-500 outline-none"
      >
        {AXIS_OPTIONS.map(([key, name]) => (
          <option key={key} value={key}>{name}</option>
        ))}
      </select>
    </div>
  );
}

function CustomTooltip({ active, payload }: {
  active?: boolean;
  payload?: Array<{ payload: ScatterPoint }>;
}): React.ReactElement | null {
  if (!active || !payload?.length) return null;
  const point = payload[0].payload;
  return (
    <div className="p-2 rounded bg-slate-800 border border-slate-600 text-xs shadow-lg">
      <div className="font-medium text-white mb-1">{point.label}</div>
      <div className="text-slate-300">X: {point.x.toFixed(3)}</div>
      <div className="text-slate-300">Y: {point.y.toFixed(3)}</div>
      <div className="text-slate-300">Color: {point.colorValue.toFixed(2)}</div>
    </div>
  );
}

export function ParetoScatter({
  paretoFront,
  curatedScenarios,
  selectedIndex,
  onSelectSolution,
}: ParetoScatterProps): React.ReactElement {
  const [xAxis, setXAxis] = useState<ObjectiveAxis>('lcoe');
  const [yAxis, setYAxis] = useState<ObjectiveAxis>('unsuppliedPercent');
  const [colorAxis, setColorAxis] = useState<ObjectiveAxis>('renewableFraction');

  const curatedIndices = useMemo(() => {
    const set = new Set<number>();
    curatedScenarios.forEach((cs) => {
      const idx = paretoFront.indexOf(cs);
      if (idx >= 0) set.add(idx);
    });
    // Fallback: match by design reference if indexOf fails (different object refs)
    if (set.size === 0 && curatedScenarios.length > 0) {
      curatedScenarios.forEach((cs) => {
        for (let i = 0; i < paretoFront.length; i++) {
          if (paretoFront[i].scenarioLabel === cs.scenarioLabel && cs.scenarioLabel) {
            set.add(i);
          }
        }
      });
    }
    return set;
  }, [paretoFront, curatedScenarios]);

  const points: ScatterPoint[] = useMemo(
    () =>
      paretoFront.map((s, i) => ({
        x: extractMetric(s, xAxis),
        y: extractMetric(s, yAxis),
        colorValue: extractMetric(s, colorAxis),
        index: i,
        isCurated: curatedIndices.has(i),
        label: s.scenarioLabel ?? `Solution ${i + 1}`,
      })),
    [paretoFront, xAxis, yAxis, colorAxis, curatedIndices],
  );

  const { colorMin, colorMax } = useMemo(() => {
    if (points.length === 0) return { colorMin: 0, colorMax: 1 };
    const vals = points.map((p) => p.colorValue);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    return { colorMin: min, colorMax: max === min ? min + 1 : max };
  }, [points]);

  const handleClick = useCallback(
    (data: ScatterPoint) => {
      onSelectSolution(data.index);
    },
    [onSelectSolution],
  );

  if (paretoFront.length === 0) {
    return (
      <div className="p-4 rounded-lg border border-slate-700 bg-slate-900/50 text-sm text-slate-400">
        No Pareto solutions to display.
      </div>
    );
  }

  return (
    <div className="p-4 rounded-lg border border-slate-700 bg-slate-900/50">
      <div className="flex flex-wrap items-center gap-4 mb-4">
        <h3 className="text-sm font-medium text-slate-300 uppercase tracking-wider">
          Pareto Front
        </h3>
        <div className="flex gap-4 ml-auto">
          <AxisSelector id="pareto-x" label="X Axis" value={xAxis} onChange={setXAxis} />
          <AxisSelector id="pareto-y" label="Y Axis" value={yAxis} onChange={setYAxis} />
          <AxisSelector id="pareto-color" label="Color" value={colorAxis} onChange={setColorAxis} />
        </div>
      </div>

      <div className="flex items-center gap-4 mb-2 text-xs text-slate-500">
        <span className="flex items-center gap-1">
          <span className="inline-block w-2 h-2 rounded-full border-2 border-white bg-slate-500" /> Curated
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block w-2 h-2 rounded-full" style={{ background: 'linear-gradient(90deg, #3b82f6, #ef4444)' }} /> {AXIS_LABELS[colorAxis]}
        </span>
      </div>

      <ResponsiveContainer width="100%" height={320}>
        <ScatterChart margin={{ top: 10, right: 20, bottom: 10, left: 10 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
          <XAxis
            type="number"
            dataKey="x"
            name={AXIS_LABELS[xAxis]}
            tick={{ fill: '#94a3b8', fontSize: 11 }}
            label={{ value: AXIS_LABELS[xAxis], position: 'insideBottom', offset: -5, fill: '#94a3b8', fontSize: 11 }}
          />
          <YAxis
            type="number"
            dataKey="y"
            name={AXIS_LABELS[yAxis]}
            tick={{ fill: '#94a3b8', fontSize: 11 }}
            label={{ value: AXIS_LABELS[yAxis], angle: -90, position: 'insideLeft', fill: '#94a3b8', fontSize: 11 }}
          />
          <Tooltip content={<CustomTooltip />} />
          <Scatter
            data={points}
            onClick={(data: { payload?: ScatterPoint }) => {
              if (data?.payload) handleClick(data.payload);
            }}
            cursor="pointer"
          >
            {points.map((point) => {
              const t = (point.colorValue - colorMin) / (colorMax - colorMin);
              return (
                <Cell
                  key={point.index}
                  fill={selectedIndex === point.index ? '#facc15' : interpolateColor(t)}
                  stroke={point.isCurated ? '#ffffff' : 'none'}
                  strokeWidth={point.isCurated ? 2 : 0}
                  r={selectedIndex === point.index ? 8 : point.isCurated ? 6 : 4}
                />
              );
            })}
          </Scatter>
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  );
}
