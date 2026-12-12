'use client';

import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import type { ComponentCosts } from '@/lib/hybrid-calculator/cost-model/types';

interface CostBreakdownPieProps {
  costs: ComponentCosts;
}

const COLORS = ['#eab308', '#3b82f6', '#ef4444', '#8b5cf6'];

const LABELS: Record<string, string> = {
  pvCapex: 'Solar PV',
  batteryCapex: 'Battery',
  generatorCapex: 'Generator',
  bosCapex: 'BOS / Install',
};

export function CostBreakdownPie({ costs }: CostBreakdownPieProps): React.ReactElement {
  const data = [
    { name: LABELS.pvCapex, value: Math.round(costs.pvCapex) },
    { name: LABELS.batteryCapex, value: Math.round(costs.batteryCapex) },
    { name: LABELS.generatorCapex, value: Math.round(costs.generatorCapex) },
    { name: LABELS.bosCapex, value: Math.round(costs.bosCapex) },
  ].filter((d) => d.value > 0);

  if (data.length === 0) {
    return <p className="text-slate-500 text-sm text-center py-4">No cost data available</p>;
  }

  return (
    <div className="w-full h-64">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={data}
            cx="50%"
            cy="50%"
            innerRadius={50}
            outerRadius={80}
            dataKey="value"
            label={({ name, percent }) => `${name ?? ''} ${((percent ?? 0) * 100).toFixed(0)}%`}
            labelLine={{ stroke: '#64748b' }}
          >
            {data.map((_, index) => (
              <Cell key={data[index].name} fill={COLORS[index % COLORS.length]} />
            ))}
          </Pie>
          <Tooltip
            formatter={(value) => `$${Number(value ?? 0).toLocaleString()}`}
            contentStyle={{ backgroundColor: '#1e293b', border: '1px solid #475569', borderRadius: '8px' }}
            itemStyle={{ color: '#e2e8f0' }}
          />
          <Legend wrapperStyle={{ color: '#94a3b8', fontSize: 12 }} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}
