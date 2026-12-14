/**
 * EBATT-535: extraction-card params → a POST /api/v1/projects/{id}/requirements
 * body. Pure. Every emitted value passes the route's own validator, so one bad
 * value is reported in `unmapped` ("not saved") instead of failing the write.
 * EBATT-544 (P12): ambientTemperatureMin/Max → temperatureRangeC; ambientTemperature is the sizing basis,
 * never a {t,t} range (SPEC D-8); endOfDischargeVpc → the D8 field of the same name.
 * EBATT-554 (#1235): totalContinuousLoad (A) × systemVoltage over backupDuration → one loadProfile step;
 * unmapped when either is absent.
 * EBATT-962 Sprint 4: a period loadScheduleSummary → the flattened multi-step loadProfile, saved
 * instead of (never beside) the continuous fallback; a failed schedule is listed as not saved.
 * EBATT-971 (#3342): the same builder reads loadSummary too — the continuous entry starts at minute 0,
 * each momentary entry at its stated minute; a usable period schedule wins, an unusable one falls back
 * to the summary, and nothing is placed that the document does not state.
 */
import { RequirementValuesSchema, STANDARD_CODES, type RequirementsWriteInput } from '@/lib/project-context/schemas';
import { parseLoadSchedule, type ParsedLoadStep } from '@/lib/project-documents/load-bridge';
import { buildDutyCycleProjectSteps, type DutyCycleRowInput } from '@/lib/project-context/ieee485-load-profile';
import type { LoadProfile, RequirementField, RequirementSource, StandardCode } from '@/lib/project-context/types';

export interface ExtractionConflict { field: string; sources: Array<{ value: unknown; uploadId: string }>; }
export interface ExtractionInput {
  params: Record<string, unknown>;
  /** The card's uploadId — the default `spec:` source. */
  uploadId: string;
  sourceMap?: Record<string, { uploadId: string }>;
  conflicts?: ExtractionConflict[];
  /** Conflict field → index into its `sources`. Unset: the last source. */
  resolutions?: Record<string, number>;
}
export interface UnmappedValue { key: string; value: string; }
export interface ExtractionRequirements { body: RequirementsWriteInput | null; unmapped: UnmappedValue[]; }

const MINUTES_PER_HOUR = 60;
const PERCENT = 100;
const FACTOR_PRECISION = 10_000; // 4 decimal places: 15 % → 1.15, not 1.1500000000000001
const APPLICATION_BY_PROJECT_TYPE: Readonly<Record<string, string>> = {
  substation: 'substation',
  data_center: 'data_center',
  telecom_ups: 'telecom',
};

/** EBATT-554 (#1235): the continuous load (A, extraction-schemas.ts:27-28) as one step over the backup time. */
const CONTINUOUS_LOAD_KEY = 'totalContinuousLoad';
const CONTINUOUS_LOAD_LABEL = 'Total continuous load';
const MILLIWATTS_PER_WATT = 1_000;
const MILLIWATTS_PER_KW = 1_000_000;

/**
 * EBATT-554 (#1235): the no-schedule fallback — one step from the card's own voltage and backup
 * duration (SPEC D-6); undefined when either is absent. Used only when the card has no load string
 * (EBATT-962 Sprint 4 / EBATT-971: a schedule or summary is the complete duty cycle and must not gain this row).
 */
function singleContinuousStepProfile(params: Record<string, unknown>): LoadProfile | undefined {
  const { totalContinuousLoad: amps, systemVoltage: volts, backupDuration: hours } = params;
  if (typeof amps !== 'number' || typeof volts !== 'number' || typeof hours !== 'number') return undefined;
  // A × V = W, rounded at milliwatt precision to remove float noise (23.15 × 108 → 2.5002 kW).
  const loadKw = Math.round(amps * volts * MILLIWATTS_PER_WATT) / MILLIWATTS_PER_KW;
  return { presetId: null, steps: [{ durationMinutes: Math.round(hours * MINUTES_PER_HOUR), loadKw, label: CONTINUOUS_LOAD_LABEL }] };
}

type Transform = (v: unknown) => unknown;
const same: Transform = (v) => v;
const num = (fn: (n: number) => unknown): Transform => (v) => (typeof v === 'number' ? fn(v) : v);

/** Extraction key → requirement field + value transform (SPEC §2.5). */
const FIELD_MAP: ReadonlyArray<readonly [string, RequirementField, Transform]> = [
  ['systemVoltage', 'systemVoltageV', same],
  ['backupDuration', 'backupTimeMinutes', num((h) => Math.round(h * MINUTES_PER_HOUR))],
  ['preferredChemistry', 'chemistryPreference', same],
  ['projectType', 'application', (v) => APPLICATION_BY_PROJECT_TYPE[String(v)]],
  ['redundancy', 'redundancy', same],
  ['agingFactor', 'agingFactor', same],
  ['designMarginPercent', 'designMarginFactor', num((p) => Math.round((1 + p / PERCENT) * FACTOR_PRECISION) / FACTOR_PRECISION)],
  ['designLifeYears', 'designLifeYears', num(Math.round)],
  ['ambientTemperature', 'sizingTemperatureC', same],
  ['endOfDischargeVpc', 'endOfDischargeVpc', same],
];

/** EBATT-544 (#1124): the two extraction keys of the stated range, saved together as temperatureRangeC. */
const RANGE_KEYS = ['ambientTemperatureMin', 'ambientTemperatureMax'] as const;

/** "IEEE 485-2020" → "IEEE-485"; "IEEE Std 1375 (latest)" → "IEEE-1375". */
export function normaliseStandard(raw: string): string {
  return raw.toUpperCase().replace(/\(.*?\)/g, ' ').replace(/\bSTD\b\.?/g, ' ').trim()
    .replace(/\s+/g, '-').replace(/-(19|20)\d{2}$/, '');
}

const isStandardCode = (s: string): s is StandardCode => (STANDARD_CODES as readonly string[]).includes(s);
const display = (v: unknown): string =>
  Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v);

/** Apply the card's conflict choices (default: last source, as the old buildConfirmMessage did). */
function resolve(input: ExtractionInput): { params: Record<string, unknown>; uploadIds: Record<string, string> } {
  const params = { ...input.params };
  const uploadIds: Record<string, string> = {};
  for (const [key, info] of Object.entries(input.sourceMap ?? {})) uploadIds[key] = info.uploadId;
  for (const c of input.conflicts ?? []) {
    const chosen = c.sources[input.resolutions?.[c.field] ?? c.sources.length - 1];
    if (chosen) {
      params[c.field] = chosen.value;
      uploadIds[c.field] = chosen.uploadId;
    }
  }
  return { params, uploadIds };
}

/**
 * EBATT-962 Sprint 4 (SPEC §4.7) / EBATT-971 (#3342): the ONE extraction → duty-cycle builder. The
 * period schedule wins when usable; otherwise the summary grammar (continuous at minute 0, momentary
 * at its stated minute). The parser and the flattener are the existing ones; nothing is invented.
 */
export function buildDutyCycleProfile(params: Record<string, unknown>): LoadProfile | null {
  return selectLoadProfile(params)?.profile ?? null;
}

/** L1 (#3342): one parsed summary entry → its absolute duty-cycle row. The continuous entry runs
 *  from minute 0; a momentary load is placed only at the minute the document states. */
function summaryRow(step: ParsedLoadStep): DutyCycleRowInput | null {
  if (step.kind === 'continuous') {
    return { label: step.label, loadKw: step.loadKw, startMinute: 0, durationMinutes: step.durationMinutes };
  }
  if (step.kind === 'momentary' && step.startMinute !== undefined) {
    return { label: step.label, loadKw: step.loadKw, startMinute: step.startMinute, durationMinutes: step.durationMinutes };
  }
  return null;
}

/** A period step already carries its absolute start; one without a start is unplaceable. */
function periodRow(step: ParsedLoadStep): DutyCycleRowInput | null {
  if (step.startMinute === undefined) return null;
  return { label: step.label, loadKw: step.loadKw, startMinute: step.startMinute, durationMinutes: step.durationMinutes };
}

/** Schedule first, then summary (SPEC §2.3, A1). */
const LOAD_STRING_KEYS = ['loadScheduleSummary', 'loadSummary'] as const;
type LoadStringKey = (typeof LOAD_STRING_KEYS)[number];

/** A load param, trimmed-empty treated as absent. */
function loadString(params: Record<string, unknown>, key: LoadStringKey): string | null {
  const raw = params[key];
  return typeof raw === 'string' && raw.trim() !== '' ? raw : null;
}

/**
 * EBATT-971 (A1/A2): the one selection shared by the builder and the mapper. A string is usable
 * only when the parse is `ok` with zero skipped entries, has at least one step, every step is
 * placeable, and the flatten succeeds; otherwise the next string is tried. One bad entry never
 * yields a partial profile (it would undercount), and the summary is tried when the schedule
 * cannot be read.
 */
function selectLoadProfile(
  params: Record<string, unknown>,
): { key: LoadStringKey; profile: LoadProfile } | null {
  const rawVoltage = params.systemVoltage;
  const voltage = typeof rawVoltage === 'number' && Number.isFinite(rawVoltage) && rawVoltage > 0
    ? rawVoltage
    : null;
  for (const key of LOAD_STRING_KEYS) {
    const raw = loadString(params, key);
    if (raw === null) continue;
    const parsed = parseLoadSchedule(raw, voltage);
    if (parsed.status !== 'ok' || parsed.skippedCount !== 0 || parsed.steps.length === 0) continue;
    const rowOf = key === 'loadSummary' ? summaryRow : periodRow;
    const rows: DutyCycleRowInput[] = [];
    let placeable = true;
    for (const step of parsed.steps) {
      const row = rowOf(step);
      if (row === null) { placeable = false; break; }
      rows.push(row);
    }
    if (!placeable) continue;
    const mapping = buildDutyCycleProjectSteps({ rows });
    if (!mapping.ok) continue;
    return { key, profile: { presetId: null, steps: mapping.steps } };
  }
  return null;
}

/** Map extraction params to a requirements write body plus the values that cannot be saved. */
export function buildRequirementsFromExtraction(input: ExtractionInput): ExtractionRequirements {
  const { params, uploadIds } = resolve(input);
  const values: Record<string, unknown> = {};
  const fieldSources: Partial<Record<RequirementField, RequirementSource>> = {};
  const unmapped: UnmappedValue[] = [];
  const handled = new Set<string>(['complianceStandards']);
  const put = (key: string, field: RequirementField, value: unknown): void => {
    if (value !== undefined && RequirementValuesSchema.shape[field].safeParse(value).success) {
      values[field] = value;
      const id = uploadIds[key];
      if (id && id !== input.uploadId) fieldSources[field] = `spec:${id}`;
    } else unmapped.push({ key, value: display(params[key]) });
  };
  for (const [key, field, transform] of FIELD_MAP) {
    handled.add(key);
    if (params[key] != null) put(key, field, transform(params[key]));
  }
  // EBATT-971 (#3342, A1–A3): one selection decides the load profile. Both load strings are always
  // consumed, and the one actually used is the profile's field source (A2). The one-step continuous
  // fallback runs only when NO load string is present; a string (or the fallback load) that could
  // not be placed is listed as not saved, once each.
  const present = LOAD_STRING_KEYS.filter((key) => loadString(params, key) !== null);
  for (const key of LOAD_STRING_KEYS) handled.add(key);
  const selection = present.length > 0 ? selectLoadProfile(params) : null;
  if (selection !== null) put(selection.key, 'loadProfile', selection.profile);
  else for (const key of present) unmapped.push({ key, value: display(params[key]) });
  handled.add(CONTINUOUS_LOAD_KEY);
  if (params[CONTINUOUS_LOAD_KEY] != null) {
    if (present.length === 0) put(CONTINUOUS_LOAD_KEY, 'loadProfile', singleContinuousStepProfile(params));
    else if (selection === null) unmapped.push({ key: CONTINUOUS_LOAD_KEY, value: display(params[CONTINUOUS_LOAD_KEY]) });
  }
  // EBATT-544: a half or inverted range is listed as not saved, never completed.
  RANGE_KEYS.forEach((k) => handled.add(k));
  const range = { min: params.ambientTemperatureMin, max: params.ambientTemperatureMax };
  if (range.min != null || range.max != null) {
    if (RequirementValuesSchema.shape.temperatureRangeC.safeParse(range).success) put(RANGE_KEYS[0], 'temperatureRangeC', range);
    else for (const k of RANGE_KEYS) if (params[k] != null) unmapped.push({ key: k, value: display(params[k]) });
  }
  const raw = Array.isArray(params.complianceStandards) ? params.complianceStandards.map(String) : [];
  for (const s of raw) if (!isStandardCode(normaliseStandard(s))) unmapped.push({ key: 'complianceStandards', value: s });
  const standards = [...new Set(raw.map(normaliseStandard).filter(isStandardCode))];
  if (standards.length > 0) put('complianceStandards', 'standards', standards);
  for (const [key, v] of Object.entries(params)) if (!handled.has(key) && v != null) unmapped.push({ key, value: display(v) });
  if (Object.keys(values).length === 0) return { body: null, unmapped };
  const source: RequirementSource = `spec:${input.uploadId}`;
  const body = { values, source, ...(Object.keys(fieldSources).length > 0 ? { fieldSources } : {}) };
  // Safe: each value passed its own field validator in put() above.
  return { body: body as RequirementsWriteInput, unmapped };
}
