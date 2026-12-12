'use client';

import type { BatteryFormState } from '@/lib/hybrid-calculator/form-types';
import type { ControlMode } from '@/lib/hybrid-calculator/engine/types';

const INPUT_CLASS =
  'w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-white ' +
  'focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none ' +
  '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none';

const CELL_INPUT_CLASS =
  'w-full px-2 py-1 text-sm rounded bg-slate-800 border border-slate-700 text-white ' +
  'focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none ' +
  '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none';

/** Minimum and maximum rows for discharge characteristics table */
export const MIN_DISCHARGE_ROWS = 2;
export const MAX_DISCHARGE_ROWS = 10;

interface BatteryInputPanelProps {
  battery: BatteryFormState;
  controlMode: ControlMode;
  onUpdate: (field: keyof BatteryFormState, value: string | string[]) => void;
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

export function BatteryInputPanel({ battery, controlMode, onUpdate }: BatteryInputPanelProps): React.ReactElement {
  const rowCount = battery.dischargeHours.length;

  function handleAddRow(): void {
    if (rowCount >= MAX_DISCHARGE_ROWS) return;
    onUpdate('dischargeHours', [...battery.dischargeHours, '']);
    onUpdate('dischargeCurrents', [...battery.dischargeCurrents, '']);
  }

  function handleRemoveRow(index: number): void {
    if (rowCount <= MIN_DISCHARGE_ROWS) return;
    onUpdate('dischargeHours', battery.dischargeHours.filter((_, i) => i !== index));
    onUpdate('dischargeCurrents', battery.dischargeCurrents.filter((_, i) => i !== index));
  }

  function handleDischargeHour(index: number, value: string): void {
    const updated = [...battery.dischargeHours];
    updated[index] = value;
    onUpdate('dischargeHours', updated);
  }

  function handleDischargeCurrent(index: number, value: string): void {
    const updated = [...battery.dischargeCurrents];
    updated[index] = value;
    onUpdate('dischargeCurrents', updated);
  }

  return (
    <div className="space-y-6 hybrid-battery-input-panel">
      {/* System fields */}
      <div className="hybrid-battery-input-panel__section" data-section="system">
        <h4 className="text-sm font-semibold text-slate-400 uppercase tracking-wider mb-3">Battery System</h4>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FieldRow id="battNumBatteries" label="Number of Batteries">
            <input id="battNumBatteries" type="number" min="1" step="1" value={battery.numBatteries}
              onChange={(e) => onUpdate('numBatteries', e.target.value)} className={INPUT_CLASS} />
          </FieldRow>
          <FieldRow id="battNominalCapacity" label="Nominal Capacity" unit="Ah">
            <input id="battNominalCapacity" type="number" min="0" value={battery.nominalCapacity}
              onChange={(e) => onUpdate('nominalCapacity', e.target.value)} className={INPUT_CLASS} />
          </FieldRow>
          <FieldRow id="battNominalVoltage" label="Nominal DC Voltage" unit="V">
            <input id="battNominalVoltage" type="number" min="0" value={battery.nominalVoltage}
              onChange={(e) => onUpdate('nominalVoltage', e.target.value)} className={INPUT_CLASS} />
          </FieldRow>
          <FieldRow id="battEfficiency" label="Battery Efficiency" unit="%">
            <input id="battEfficiency" type="number" min="0" max="100" value={battery.efficiency}
              onChange={(e) => onUpdate('efficiency', e.target.value)} className={INPUT_CLASS} />
          </FieldRow>
        </div>
      </div>

      {/* State of Charge */}
      <div className="hybrid-battery-input-panel__section" data-section="soc">
        <h4 className="text-sm font-semibold text-slate-400 uppercase tracking-wider mb-3">State of Charge</h4>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <FieldRow id="battInitialSoc" label="Initial SoC" unit="%">
            <input id="battInitialSoc" type="number" min="0" max="100" value={battery.initialCharge}
              onChange={(e) => onUpdate('initialCharge', e.target.value)} className={INPUT_CLASS} />
          </FieldRow>
          <FieldRow id="battMinSoc" label="Minimum SoC" unit="%">
            <input id="battMinSoc" type="number" min="0" max="100" value={battery.minCharge}
              onChange={(e) => onUpdate('minCharge', e.target.value)} className={INPUT_CLASS} />
          </FieldRow>
          <FieldRow id="battChargeSetpoint" label="Charge Setpoint" unit="%">
            <input id="battChargeSetpoint" type="number" min="0" max="100" value={battery.chargeSetpoint}
              onChange={(e) => onUpdate('chargeSetpoint', e.target.value)} className={INPUT_CLASS} />
          </FieldRow>
        </div>
      </div>

      {/* Mode 4 ramp control — conditionally rendered */}
      {controlMode === 4 && (
        <div className="hybrid-battery-input-panel__section" data-section="mode4">
          <h4 className="text-sm font-semibold text-slate-400 uppercase tracking-wider mb-3">Mode 4 Ramp Control</h4>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <FieldRow id="battPvSetpoint" label="PV Output Setpoint" unit="W">
              <input id="battPvSetpoint" type="number" min="0" value={battery.pvOutputSetpoint}
                onChange={(e) => onUpdate('pvOutputSetpoint', e.target.value)} className={INPUT_CLASS} />
            </FieldRow>
            <FieldRow id="battRampStart" label="Ramp Start Time" unit="hour">
              <input id="battRampStart" type="number" min="0" max="23" step="1" value={battery.rampStartTime}
                onChange={(e) => onUpdate('rampStartTime', e.target.value)} className={INPUT_CLASS} />
            </FieldRow>
            <FieldRow id="battRampStop" label="Ramp Stop Time" unit="hour">
              <input id="battRampStop" type="number" min="0" max="23" step="1" value={battery.rampStopTime}
                onChange={(e) => onUpdate('rampStopTime', e.target.value)} className={INPUT_CLASS} />
            </FieldRow>
          </div>
        </div>
      )}

      {/* Discharge characteristics table */}
      <div className="hybrid-battery-input-panel__section" data-section="discharge">
        <div className="flex items-center justify-between mb-3">
          <h4 className="text-sm font-semibold text-slate-400 uppercase tracking-wider">Discharge Characteristics</h4>
          <button type="button" onClick={handleAddRow} disabled={rowCount >= MAX_DISCHARGE_ROWS}
            data-state={rowCount >= MAX_DISCHARGE_ROWS ? 'disabled' : 'enabled'}
            className="px-3 py-1 text-xs rounded bg-slate-700 text-slate-300 hover:bg-slate-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors hybrid-battery-input-panel__add-row">
            + Add Row
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse hybrid-battery-input-panel__discharge-table">
            <thead>
              <tr className="border-b border-slate-700">
                <th className="py-2 px-2 text-left text-slate-400 font-medium w-12">#</th>
                <th className="py-2 px-2 text-left text-slate-400 font-medium">Time (hours)</th>
                <th className="py-2 px-2 text-left text-slate-400 font-medium">Current (A)</th>
                <th className="py-2 px-2 w-16" />
              </tr>
            </thead>
            <tbody>
              {battery.dischargeHours.map((_, i) => (
                <tr key={i} className="border-b border-slate-800/50">
                  <td className="py-1 px-2 text-slate-500 text-xs font-mono">{i + 1}</td>
                  <td className="py-1 px-2">
                    <input type="number" step="0.1" min="0"
                      value={battery.dischargeHours[i] ?? ''}
                      onChange={(e) => handleDischargeHour(i, e.target.value)}
                      className={CELL_INPUT_CLASS}
                      aria-label={`Discharge time row ${i + 1}`} />
                  </td>
                  <td className="py-1 px-2">
                    <input type="number" step="0.1" min="0"
                      value={battery.dischargeCurrents[i] ?? ''}
                      onChange={(e) => handleDischargeCurrent(i, e.target.value)}
                      className={CELL_INPUT_CLASS}
                      aria-label={`Discharge current row ${i + 1}`} />
                  </td>
                  <td className="py-1 px-2 text-center">
                    <button type="button" onClick={() => handleRemoveRow(i)}
                      disabled={rowCount <= MIN_DISCHARGE_ROWS}
                      data-state={rowCount <= MIN_DISCHARGE_ROWS ? 'disabled' : 'enabled'}
                      className="text-xs text-red-400 hover:text-red-300 disabled:opacity-30 disabled:cursor-not-allowed hybrid-battery-input-panel__remove-row"
                      aria-label={`Remove discharge row ${i + 1}`}>
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-slate-500 mt-2">
          {rowCount}/{MAX_DISCHARGE_ROWS} rows. Minimum {MIN_DISCHARGE_ROWS} required for battery constant estimation.
        </p>
      </div>
    </div>
  );
}
