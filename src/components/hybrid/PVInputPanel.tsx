'use client';

import { useState, useCallback } from 'react';
import type { PVFormState } from '@/lib/hybrid-calculator/form-types';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const INPUT_CLASS =
  'w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-white ' +
  'focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none ' +
  '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none';

const CELL_INPUT_CLASS =
  'w-full px-2 py-1 text-sm rounded bg-slate-800 border border-slate-700 text-white ' +
  'focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none ' +
  '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none';

interface PVInputPanelProps {
  pv: PVFormState;
  onUpdate: (field: keyof PVFormState, value: string | string[]) => void;
  latitude?: string;
  longitude?: string;
}

function FieldRow({ id, label, unit, children }: {
  id: string;
  label: string;
  unit?: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-slate-300 mb-1">
        {label}{unit && <span className="text-slate-500 ml-1">({unit})</span>}
      </label>
      {children}
    </div>
  );
}

export function PVInputPanel({ pv, onUpdate, latitude, longitude }: PVInputPanelProps): React.ReactElement {
  const [solarLoading, setSolarLoading] = useState(false);
  const [solarError, setSolarError] = useState<string | null>(null);

  const latNum = parseFloat(latitude ?? '');
  const lngNum = parseFloat(longitude ?? '');
  const canLookup = Number.isFinite(latNum) && Number.isFinite(lngNum)
    && latNum >= -90 && latNum <= 90 && lngNum >= -180 && lngNum <= 180;

  const handleSolarLookup = useCallback(async (): Promise<void> => {
    if (!canLookup) return;
    setSolarLoading(true);
    setSolarError(null);
    try {
      const res = await fetch('/api/v1/calculate/hybrid/solar-lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ latitude: latNum, longitude: lngNum }),
      });
      const json = await res.json();
      const data = json.result ?? json;
      if (!res.ok || !data.monthlyClearness || !data.monthlyTemps) {
        const msg = json.error?.message ?? json.message ?? 'Could not retrieve solar data. Please enter values manually.';
        setSolarError(msg);
        return;
      }
      onUpdate('monthlyClearness', (data.monthlyClearness as number[]).map(String));
      onUpdate('monthlyTemps', (data.monthlyTemps as number[]).map(String));
    } catch {
      setSolarError('Network error fetching solar data. Please enter values manually.');
    } finally {
      setSolarLoading(false);
    }
  }, [canLookup, latNum, lngNum, onUpdate]);

  function handleMonthlyClearness(index: number, value: string): void {
    const updated = [...pv.monthlyClearness];
    updated[index] = value;
    onUpdate('monthlyClearness', updated);
  }

  function handleMonthlyTemp(index: number, value: string): void {
    const updated = [...pv.monthlyTemps];
    updated[index] = value;
    onUpdate('monthlyTemps', updated);
  }

  return (
    <div className="space-y-6 hybrid-pv-input-panel">
      {/* System fields */}
      <div className="hybrid-pv-input-panel__section" data-section="system">
        <h4 className="text-sm font-semibold text-slate-400 uppercase tracking-wider mb-3">System</h4>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <FieldRow id="pvDcOutput" label="PV Array DC Output" unit="Wp">
            <input id="pvDcOutput" type="number" min="0" value={pv.dcOutput}
              onChange={(e) => onUpdate('dcOutput', e.target.value)} className={INPUT_CLASS} />
          </FieldRow>
          <FieldRow id="pvCoupling" label="PV Coupling">
            <select id="pvCoupling" value={pv.coupling}
              onChange={(e) => onUpdate('coupling', e.target.value)}
              className={INPUT_CLASS}>
              <option value="AC">AC</option>
              <option value="DC">DC</option>
            </select>
          </FieldRow>
          <FieldRow id="pvAcOutput" label="Inverter AC Output" unit="Wac">
            <input id="pvAcOutput" type="number" min="0" value={pv.acOutput}
              onChange={(e) => onUpdate('acOutput', e.target.value)} className={INPUT_CLASS} />
          </FieldRow>
        </div>
      </div>

      {/* Derating & efficiency */}
      <div className="hybrid-pv-input-panel__section" data-section="derating">
        <h4 className="text-sm font-semibold text-slate-400 uppercase tracking-wider mb-3">Derating &amp; Efficiency</h4>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FieldRow id="pvTempCoeff" label="Power Temp. Coefficient" unit="%/°C">
            <input id="pvTempCoeff" type="number" step="0.01" value={pv.powerTempCoefficient}
              onChange={(e) => onUpdate('powerTempCoefficient', e.target.value)} className={INPUT_CLASS} />
          </FieldRow>
          <FieldRow id="pvEnvDerating" label="Environmental Derating" unit="%">
            <input id="pvEnvDerating" type="number" min="0" max="100" value={pv.environmentalDerating}
              onChange={(e) => onUpdate('environmentalDerating', e.target.value)} className={INPUT_CLASS} />
          </FieldRow>
          <FieldRow id="pvMfrTolerance" label="Manufacturer Tolerance" unit="%">
            <input id="pvMfrTolerance" type="number" min="0" max="100" value={pv.manufacturerToleranceDerating}
              onChange={(e) => onUpdate('manufacturerToleranceDerating', e.target.value)} className={INPUT_CLASS} />
          </FieldRow>
          <FieldRow id="pvEfficiency" label="Inverter/SCC Efficiency" unit="%">
            <input id="pvEfficiency" type="number" min="0" max="100" value={pv.efficiency}
              onChange={(e) => onUpdate('efficiency', e.target.value)} className={INPUT_CLASS} />
          </FieldRow>
        </div>
      </div>

      {/* Orientation */}
      <div className="hybrid-pv-input-panel__section" data-section="orientation">
        <h4 className="text-sm font-semibold text-slate-400 uppercase tracking-wider mb-3">Orientation</h4>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <FieldRow id="pvTilt" label="Tilt Angle" unit="°">
            <input id="pvTilt" type="number" min="0" max="90" value={pv.tilt}
              onChange={(e) => onUpdate('tilt', e.target.value)} className={INPUT_CLASS} />
          </FieldRow>
          <FieldRow id="pvAzimuth" label="Azimuth Angle" unit="°">
            <input id="pvAzimuth" type="number" min="0" max="360" value={pv.azimuth}
              onChange={(e) => onUpdate('azimuth', e.target.value)} className={INPUT_CLASS} />
          </FieldRow>
          <FieldRow id="pvAlbedo" label="Ground Albedo" unit="%">
            <input id="pvAlbedo" type="number" min="0" max="100" value={pv.albedo}
              onChange={(e) => onUpdate('albedo', e.target.value)} className={INPUT_CLASS} />
          </FieldRow>
        </div>
      </div>

      {/* Monthly solar data table */}
      <div className="hybrid-pv-input-panel__section" data-section="monthly-solar">
        <div className="flex items-center justify-between mb-3">
          <h4 className="text-sm font-semibold text-slate-400 uppercase tracking-wider">Monthly Solar Data</h4>
          <button
            type="button"
            onClick={handleSolarLookup}
            disabled={!canLookup || solarLoading}
            data-state={solarLoading ? 'loading' : !canLookup ? 'disabled' : 'idle'}
            className="px-3 py-1.5 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors hybrid-pv-input-panel__lookup-btn"
          >
            {solarLoading ? 'Looking up…' : 'Lookup Solar Data'}
          </button>
        </div>
        {solarError && (
          <p className="text-sm text-amber-400 mb-2">{solarError}</p>
        )}
        {!canLookup && !solarError && (
          <p className="text-xs text-slate-500 mb-2">Enter valid latitude/longitude in Step 1 to enable auto-fill.</p>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse hybrid-pv-input-panel__solar-table">
            <thead>
              <tr className="border-b border-slate-700">
                <th className="py-2 px-2 text-left text-slate-400 font-medium w-16">Month</th>
                <th className="py-2 px-2 text-left text-slate-400 font-medium">Clearness Index (0–1)</th>
                <th className="py-2 px-2 text-left text-slate-400 font-medium">Ambient Temp (°C)</th>
              </tr>
            </thead>
            <tbody>
              {MONTHS.map((month, i) => (
                <tr key={month} className="border-b border-slate-800/50">
                  <td className="py-1 px-2 text-slate-500 text-xs font-mono">{month}</td>
                  <td className="py-1 px-2">
                    <input type="number" step="0.001" min="0" max="1"
                      value={pv.monthlyClearness[i] ?? '0'}
                      onChange={(e) => handleMonthlyClearness(i, e.target.value)}
                      className={CELL_INPUT_CLASS}
                      aria-label={`${month} clearness index`} />
                  </td>
                  <td className="py-1 px-2">
                    <input type="number" step="0.01"
                      value={pv.monthlyTemps[i] ?? '0'}
                      onChange={(e) => handleMonthlyTemp(i, e.target.value)}
                      className={CELL_INPUT_CLASS}
                      aria-label={`${month} ambient temperature`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-slate-500 mt-2">
          Percentage fields (derating, efficiency, albedo) are entered as percentages but converted to fractions before simulation.
        </p>
      </div>
    </div>
  );
}
