'use client';

import { useMemo } from 'react';

interface LoadProfileTableProps {
  summerLoads: string[];
  winterLoads: string[];
  onSummerLoadChange: (index: number, value: string) => void;
  onWinterLoadChange: (index: number, value: string) => void;
}

const HOUR_LABELS: string[] = Array.from({ length: 24 }, (_, i) =>
  `${String(i).padStart(2, '0')}:00`
);

function parseLoad(value: string): number {
  const n = parseFloat(value);
  return isNaN(n) ? 0 : n;
}

export function LoadProfileTable({
  summerLoads,
  winterLoads,
  onSummerLoadChange,
  onWinterLoadChange,
}: LoadProfileTableProps): React.ReactElement {
  const summerTotal = useMemo(
    () => summerLoads.reduce((acc, v) => acc + parseLoad(v), 0),
    [summerLoads]
  );
  const winterTotal = useMemo(
    () => winterLoads.reduce((acc, v) => acc + parseLoad(v), 0),
    [winterLoads]
  );

  const inputClass =
    'w-full px-2 py-1 text-sm rounded bg-slate-800 border border-slate-700 text-white ' +
    'focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none [appearance:textfield] ' +
    '[&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none';

  return (
    <div className="overflow-x-auto hybrid-load-profile-table">
      <table className="w-full text-sm border-collapse hybrid-load-profile-table__table">
        <thead>
          <tr className="border-b border-slate-700 hybrid-load-profile-table__head-row">
            <th className="py-2 px-2 text-left text-slate-400 font-medium w-20">Hour</th>
            <th className="py-2 px-2 text-left text-slate-400 font-medium">Summer (kW)</th>
            <th className="py-2 px-2 text-left text-slate-400 font-medium">Winter (kW)</th>
          </tr>
        </thead>
        <tbody>
          {HOUR_LABELS.map((label, i) => (
            <tr key={label} className="border-b border-slate-800/50 hybrid-load-profile-table__data-row">
              <td className="py-1 px-2 text-slate-500 font-mono text-xs">{label}</td>
              <td className="py-1 px-2">
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={summerLoads[i] ?? '0'}
                  onChange={(e) => onSummerLoadChange(i, e.target.value)}
                  className={inputClass}
                  aria-label={`Summer load at ${label}`}
                />
              </td>
              <td className="py-1 px-2">
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={winterLoads[i] ?? '0'}
                  onChange={(e) => onWinterLoadChange(i, e.target.value)}
                  className={inputClass}
                  aria-label={`Winter load at ${label}`}
                />
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-slate-600 hybrid-load-profile-table__total-row">
            <td className="py-2 px-2 text-slate-300 font-semibold text-xs hybrid-load-profile-table__total-cell">Total</td>
            <td className="py-2 px-2 text-slate-300 font-semibold text-sm hybrid-load-profile-table__total-cell">
              {summerTotal.toFixed(1)} kWh
            </td>
            <td className="py-2 px-2 text-slate-300 font-semibold text-sm hybrid-load-profile-table__total-cell">
              {winterTotal.toFixed(1)} kWh
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
