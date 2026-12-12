'use client';

/**
 * EBATT-952 Sprint 2 — the optional CYC-1 cycling panel.
 *
 * Controlled presentational component: the selection lives in the parent and
 * every field keeps the raw typed string. `toCyclingBody` is the pure parser
 * that turns that selection into the Quick Design request block; a blank or
 * invalid field is omitted, never defaulted or clamped (FX-6).
 */

import { useState } from 'react';
import { RAPS_DEFAULTS } from '@/lib/calculations/shared/raps-defaults';
import type { RapsChemistry } from '@/lib/calculations/shared/raps-types';
import type { QuickDesignCyclingInputs } from '@/lib/hybrid-calculator/auto-sizer/types';

export interface CyclingSelection {
  chemistry: RapsChemistry;
  /** Percent, blank = method default (lithium). */
  maxDepthOfDischarge: string;
  /** Percent, blank = method default (lithium). */
  dailyDepthOfDischargeLimit: string;
  /** Ah, lead-acid only. */
  ratedAh100h: string;
  cycleLifeCycles: string;
  cycleLifeRateC: string;
  cycleLifeTemperatureC: string;
  /** Percent. */
  cycleLifeDepth: string;
  /** Percent. */
  cycleLifeEndOfHealth: string;
  designLifeYears: string;
}

export const DEFAULT_CYCLING_SELECTION: CyclingSelection = {
  chemistry: 'lithium',
  maxDepthOfDischarge: '',
  dailyDepthOfDischargeLimit: '',
  ratedAh100h: '',
  cycleLifeCycles: '',
  cycleLifeRateC: '',
  cycleLifeTemperatureC: '',
  cycleLifeDepth: '',
  cycleLifeEndOfHealth: '',
  designLifeYears: '',
};

const CHEMISTRY_OPTIONS: readonly { value: RapsChemistry; label: string }[] = [
  { value: 'lithium', label: 'LFP (lithium)' },
  { value: 'vrla', label: 'Lead-acid (VRLA)' },
  { value: 'vla', label: 'Lead-acid (VLA)' },
];

/** Derived from the recorded 0.80 lithium usable fraction, never typed. */
const METHOD_DEFAULT_DEPTH_PLACEHOLDER = `${Math.round(RAPS_DEFAULTS.lithiumUsableFraction * 100)} (method default)`;

/** Finite number or undefined; a blank string is absent. */
function parseFinite(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : undefined;
}

/** Finite and strictly positive; cycles, rate C, Ah and design life. */
function parsePositive(raw: string): number | undefined {
  const value = parseFinite(raw);
  return value !== undefined && value > 0 ? value : undefined;
}

/** Percent entered as 0 < n <= 100, converted to a fraction; else omitted. */
function parsePercent(raw: string): number | undefined {
  const value = parsePositive(raw);
  return value !== undefined && value <= 100 ? value / 100 : undefined;
}

/** All five figures or none. */
function parseCycleLife(selection: CyclingSelection): QuickDesignCyclingInputs['cycleLife'] {
  const cycles = parsePositive(selection.cycleLifeCycles);
  const rateC = parsePositive(selection.cycleLifeRateC);
  const temperatureC = parseFinite(selection.cycleLifeTemperatureC);
  const depthOfDischarge = parsePercent(selection.cycleLifeDepth);
  const endOfHealthFraction = parsePercent(selection.cycleLifeEndOfHealth);
  if (
    cycles === undefined || rateC === undefined || temperatureC === undefined ||
    depthOfDischarge === undefined || endOfHealthFraction === undefined
  ) {
    return undefined;
  }
  return { cycles, rateC, temperatureC, depthOfDischarge, endOfHealthFraction };
}

/** Non-empty, finite fields only: a blank is omitted, never defaulted (FX-6). */
export function toCyclingBody(selection: CyclingSelection): {
  chemistry: RapsChemistry;
  cycling?: QuickDesignCyclingInputs;
} {
  const cycling: QuickDesignCyclingInputs = {};
  const maxDepth = parsePercent(selection.maxDepthOfDischarge);
  if (maxDepth !== undefined) cycling.maxDepthOfDischarge = maxDepth;
  const dailyDepth = parsePercent(selection.dailyDepthOfDischargeLimit);
  if (dailyDepth !== undefined) cycling.dailyDepthOfDischargeLimit = dailyDepth;
  // The 100 h basis is lead-acid only; the route refuses it for lithium (F1).
  if (selection.chemistry !== 'lithium') {
    const ratedAh100h = parsePositive(selection.ratedAh100h);
    if (ratedAh100h !== undefined) cycling.ratedAh100h = ratedAh100h;
  }
  const cycleLife = parseCycleLife(selection);
  if (cycleLife !== undefined) cycling.cycleLife = cycleLife;
  const designLifeYears = parsePositive(selection.designLifeYears);
  if (designLifeYears !== undefined) cycling.designLifeYears = designLifeYears;
  if (Object.keys(cycling).length === 0) return { chemistry: selection.chemistry };
  return { chemistry: selection.chemistry, cycling };
}

type TextFieldKey = Exclude<keyof CyclingSelection, 'chemistry'>;
type SetField = (field: TextFieldKey, next: string) => void;

interface FieldSpec {
  field: TextFieldKey;
  id: string;
  label: string;
  /** `text` offers the minus sign (F2); numeric fields keep `decimal`. */
  inputMode?: 'text' | 'decimal';
}

const DEPTH_FIELDS: readonly FieldSpec[] = [
  { field: 'maxDepthOfDischarge', id: 'cycling-max-depth', label: 'Maximum depth of discharge (%)' },
  { field: 'dailyDepthOfDischargeLimit', id: 'cycling-daily-depth', label: 'Daily depth of discharge (%)' },
];

const CYCLE_LIFE_FIELDS: readonly FieldSpec[] = [
  { field: 'cycleLifeCycles', id: 'cycling-cycle-cycles', label: 'Cycle life cycles' },
  { field: 'cycleLifeRateC', id: 'cycling-cycle-rate', label: 'Cycle life rate (C)' },
  { field: 'cycleLifeTemperatureC', id: 'cycling-cycle-temperature', label: 'Cycle life temperature (°C)', inputMode: 'text' },
  { field: 'cycleLifeDepth', id: 'cycling-cycle-depth', label: 'Cycle life depth of discharge (%)' },
  { field: 'cycleLifeEndOfHealth', id: 'cycling-cycle-end-health', label: 'Cycle life end state of health (%)' },
  { field: 'designLifeYears', id: 'cycling-design-life', label: 'Design life (years)' },
];

const INPUT_CLASS =
  'w-full px-4 py-3 rounded-lg bg-slate-800 border border-slate-700 text-white placeholder-slate-500 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none';

function TextField({ id, label, value, placeholder, inputMode = 'decimal', onChange }: {
  id: string; label: string; value: string; placeholder?: string;
  inputMode?: 'text' | 'decimal'; onChange: (next: string) => void;
}): React.ReactElement {
  return (
    <div>
      <label htmlFor={id} className="block text-sm text-slate-400 mb-1">
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode={inputMode}
        className={INPUT_CLASS}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function FieldGrid({ fields, value, setField, placeholder }: {
  fields: readonly FieldSpec[]; value: CyclingSelection; setField: SetField; placeholder?: string;
}): React.ReactElement {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      {fields.map(({ field, id, label, inputMode }) => (
        <TextField
          key={id}
          id={id}
          label={label}
          value={value[field]}
          placeholder={placeholder}
          inputMode={inputMode}
          onChange={(next) => setField(field, next)}
        />
      ))}
    </div>
  );
}

function ChemistryButtons({ value, onChange }: {
  value: RapsChemistry; onChange: (next: RapsChemistry) => void;
}): React.ReactElement {
  return (
    <div className="flex flex-wrap gap-3">
      {CHEMISTRY_OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={`px-5 py-2.5 rounded-full text-sm font-medium transition-all ${
            value === option.value
              ? 'bg-blue-600 text-white ring-1 ring-blue-500'
              : 'bg-slate-800 text-slate-300 border border-slate-700 hover:border-slate-600'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function CyclingInputs({ value, onChange }: {
  value: CyclingSelection; onChange: (next: CyclingSelection) => void;
}): React.ReactElement {
  const [expanded, setExpanded] = useState(false);
  const setField: SetField = (field, next) => onChange({ ...value, [field]: next });
  const depthPlaceholder = value.chemistry === 'lithium' ? METHOD_DEFAULT_DEPTH_PLACEHOLDER : 'required';

  return (
    <div className="mt-8 rounded-xl border border-slate-700 bg-slate-800/40">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full px-5 py-4 text-left text-sm font-medium text-slate-300 hover:text-slate-100 transition-colors"
      >
        Cycling details (optional)
      </button>
      {expanded && (
        <div className="px-5 pt-5 pb-5 space-y-5 border-t border-slate-700">
          <ChemistryButtons value={value.chemistry} onChange={(chemistry) => onChange({ ...value, chemistry })} />
          <FieldGrid fields={DEPTH_FIELDS} value={value} placeholder={depthPlaceholder} setField={setField} />
          {value.chemistry !== 'lithium' && (
            <div className="sm:w-1/2">
              <TextField id="cycling-rated-ah-100h" label="100 h capacity (Ah)" value={value.ratedAh100h} onChange={(next) => setField('ratedAh100h', next)} />
            </div>
          )}
          <fieldset>
            <legend className="text-sm font-medium text-slate-300 mb-3">Cycle life (optional)</legend>
            <FieldGrid fields={CYCLE_LIFE_FIELDS} value={value} setField={setField} />
          </fieldset>
        </div>
      )}
    </div>
  );
}
