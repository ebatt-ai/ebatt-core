'use client';

import { BarChart, Bar, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import type { LoadModelParams, SolarParams } from '@/lib/hybrid-calculator/engine/types';

interface LoadGenerationChartProps {
  load: LoadModelParams;
  pv?: SolarParams;
}

/** Build 24-hour data from summer load profile + estimated PV curve. */
function buildChartData(
  load: LoadModelParams,
  pv?: SolarParams,
): Array<{ hour: string; load: number; pv: number }> {
  const pvPeakKw = pv ? pv.pStc / 1000 : 0;
  return load.summerLoad.map((loadKw, i) => ({
    hour: `${String(i).padStart(2, '0')}:00`,
    load: Math.round(loadKw * 100) / 100,
    pv: pvPeakKw > 0 ? Math.round(estimateHourlyPV(i, pvPeakKw) * 100) / 100 : 0,
  }));
}

/** Simple bell-curve PV estimate peaking at noon for display purposes. */
function estimateHourlyPV(hour: number, peakKw: number): number {
  if (hour < 6 || hour > 18) return 0;
  const normalized = (hour - 6) / 12;
  return peakKw * Math.sin(normalized * Math.PI) * 0.85;
}

export function LoadGenerationChart({ load, pv }: LoadGenerationChartProps): React.ReactElement {
  const data = buildChartData(load, pv);

  return (
    <div className="w-full h-64">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
          <XAxis
            dataKey="hour"
            tick={{ fill: '#94a3b8', fontSize: 11 }}
            interval={3}
          />
          <YAxis
            tick={{ fill: '#94a3b8', fontSize: 11 }}
            label={{ value: 'kW', angle: -90, position: 'insideLeft', fill: '#94a3b8', fontSize: 12 }}
          />
          <Tooltip
            contentStyle={{ backgroundColor: '#1e293b', border: '1px solid #475569', borderRadius: '8px' }}
            labelStyle={{ color: '#e2e8f0' }}
            itemStyle={{ color: '#e2e8f0' }}
          />
          <Legend wrapperStyle={{ color: '#94a3b8', fontSize: 12 }} />
          <Bar dataKey="load" name="Load" fill="#ef4444" radius={[2, 2, 0, 0]} />
          {pv && <Bar dataKey="pv" name="PV Output" fill="#eab308" radius={[2, 2, 0, 0]} />}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
