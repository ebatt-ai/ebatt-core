/**
 * Gap analyzer for project document extraction (EBATT-052 Sprint 2).
 * Identifies critical and optional missing fields per project type.
 * Determines workflow readiness based on extraction completeness.
 */
import type { ProjectType, GapItem, GapAnalysisResult } from './types';
import { parseLoadSchedule } from './load-bridge';

/** Field requirement definition. */
interface FieldRequirement {
  field: string;
  description: string;
}

/** Required fields shared across all project types (critical for workflow). */
const BASE_CRITICAL_FIELDS: FieldRequirement[] = [
  { field: 'systemVoltage', description: 'DC system voltage (V)' },
  { field: 'backupDuration', description: 'Required backup duration (hours)' },
  { field: 'totalContinuousLoad', description: 'Total continuous load (amps or watts)' },
];

/** Optional fields shared across all project types. */
const BASE_OPTIONAL_FIELDS: FieldRequirement[] = [
  { field: 'roomLength', description: 'Battery room length (metres)' },
  { field: 'roomWidth', description: 'Battery room width (metres)' },
  { field: 'roomHeight', description: 'Battery room ceiling height (metres)' },
  { field: 'ambientTemperature', description: 'Ambient temperature (°C)' },
  { field: 'preferredChemistry', description: 'Preferred battery chemistry' },
  { field: 'designLifeYears', description: 'Required design life (years)' },
  { field: 'complianceStandards', description: 'Required compliance standards' },
  { field: 'designMarginPercent', description: 'Design margin percentage' },
  { field: 'agingFactor', description: 'Aging factor' },
];

/** Additional critical fields per project type. */
const TYPE_CRITICAL_FIELDS: Record<ProjectType, FieldRequirement[]> = {
  substation: [
    { field: 'loadSummary', description: 'DC load schedule summary' },
  ],
  data_center: [
    { field: 'tierLevel', description: 'Data center tier level (1-4)' },
    { field: 'redundancy', description: 'UPS redundancy configuration (N/N+1/2N)' },
  ],
  telecom_ups: [
    { field: 'equipmentLoad', description: 'Equipment load (watts)' },
  ],
  renewable: [
    { field: 'cyclesPerDay', description: 'Expected charge/discharge cycles per day' },
    { field: 'depthOfDischarge', description: 'Maximum depth of discharge' },
  ],
  general: [],
};

/** Additional optional fields per project type. */
const TYPE_OPTIONAL_FIELDS: Record<ProjectType, FieldRequirement[]> = {
  substation: [
    { field: 'stationType', description: 'Substation type (transmission/distribution/generation)' },
    { field: 'switchgearType', description: 'Switchgear type' },
    { field: 'protectionRelays', description: 'Number of protection relays' },
    { field: 'circuitBreakerTripping', description: 'Circuit breaker tripping requirements' },
  ],
  data_center: [
    { field: 'rackCount', description: 'Number of server racks' },
    { field: 'totalITLoad', description: 'Total IT load (kW)' },
    { field: 'upsTopology', description: 'UPS topology' },
    { field: 'coolingType', description: 'Cooling system type' },
  ],
  telecom_ups: [
    { field: 'siteType', description: 'Telecom site type' },
    { field: 'rectifierRating', description: 'Rectifier rating (amps)' },
    { field: 'outdoorEnclosure', description: 'Outdoor enclosure required' },
  ],
  renewable: [
    { field: 'solarCapacity', description: 'Solar PV capacity (kWp)' },
    { field: 'windCapacity', description: 'Wind capacity (kW)' },
    { field: 'gridConnected', description: 'Grid connection status' },
  ],
  general: [
    { field: 'preferredManufacturer', description: 'Preferred battery manufacturer' },
    { field: 'seismicZone', description: 'Seismic zone classification' },
  ],
};

/**
 * Check if a field has a meaningful value in the extracted params.
 */
function hasValue(params: Record<string, unknown>, field: string): boolean {
  const value = params[field];
  if (value === null || value === undefined) return false;
  if (typeof value === 'string' && value.trim() === '') return false;
  if (Array.isArray(value) && value.length === 0) return false;
  return true;
}

/** A positive rating and its unit at the start of a load-summary part: "2500W (~23.15A)" → 2500 W. */
const RATED = /^\d+(?:\.\d+)?\s*(?:kW|W|A)\b/i;

/**
 * EBATT-544 (#1124): one loadSummary entry ("name, type, rating[, duration]") that is a rated
 * continuous load. The type is found by position, so a name that contains a comma still matches.
 */
function isRatedContinuousEntry(entry: string): boolean {
  const parts = entry.split(',').map((p) => p.trim());
  return parts.some((part, i) => i > 0 && part.toLowerCase() === 'continuous'
    && RATED.test(parts[i + 1] ?? '') && parseFloat(parts[i + 1] ?? '') > 0);
}

/** EBATT-544: a load string the load bridge reads at least one load from (a period or a rated entry). */
function hasReadableSchedule(value: unknown): boolean {
  if (typeof value !== 'string' || value.trim() === '') return false;
  const parsed = parseLoadSchedule(value, null);
  return parsed.status === 'needsVoltage' || (parsed.status === 'ok' && parsed.steps.length > 0);
}

/**
 * EBATT-544 (#1124): other ways an extraction states a required value. The model does not always
 * total the loads it lists (audit J1 run 2), and a stated range covers the single temperature.
 * Nothing here computes a value; each rule only accepts that the document stated one.
 */
const SATISFIED_BY: Readonly<Record<string, (params: Record<string, unknown>) => boolean>> = {
  totalContinuousLoad: (p) => hasValue(p, 'totalLoadAmps')
    || (typeof p.loadSummary === 'string' && p.loadSummary.split(';').some(isRatedContinuousEntry))
    || hasReadableSchedule(p.loadScheduleSummary),
  loadSummary: (p) => hasReadableSchedule(p.loadScheduleSummary),
  ambientTemperature: (p) => hasValue(p, 'ambientTemperatureMin') && hasValue(p, 'ambientTemperatureMax'),
  // EBATT-778 (PRD A2): a document that permits several chemistries has stated its chemistry requirement.
  preferredChemistry: (p) => Array.isArray(p.acceptableChemistries) && p.acceptableChemistries.length >= 2,
};

/**
 * EBATT-544: true when the extraction states `field` itself or through one of its SATISFIED_BY rules.
 * Shared by the Confirm gate (analyzeGaps) and the card's MISSING markers (identifyGaps).
 *
 * @param params - Extracted parameters (merged or single document)
 * @param field - Extraction field name, e.g. 'totalContinuousLoad'
 * @returns Whether the field counts as stated
 */
export function isFieldSatisfied(params: Record<string, unknown>, field: string): boolean {
  return hasValue(params, field) || (SATISFIED_BY[field]?.(params) ?? false);
}

/**
 * Analyze extraction gaps for a specific project type.
 * Returns critical gaps (blocking workflow), optional gaps (nice-to-have),
 * and a completeness percentage.
 *
 * @param params - Extracted parameters (merged or single document)
 * @param projectType - Detected project type
 * @returns GapAnalysisResult with gaps, completeness, and workflow readiness
 */
export function analyzeGaps(
  params: Record<string, unknown>,
  projectType: ProjectType,
): GapAnalysisResult {
  const allCritical = [
    ...BASE_CRITICAL_FIELDS,
    ...(TYPE_CRITICAL_FIELDS[projectType] ?? []),
  ];
  const allOptional = [
    ...BASE_OPTIONAL_FIELDS,
    ...(TYPE_OPTIONAL_FIELDS[projectType] ?? []),
  ];

  const criticalGaps: GapItem[] = allCritical
    .filter((req) => !isFieldSatisfied(params, req.field))
    .map((req) => ({
      field: req.field,
      severity: 'critical' as const,
      description: req.description,
    }));

  const optionalGaps: GapItem[] = allOptional
    .filter((req) => !isFieldSatisfied(params, req.field))
    .map((req) => ({
      field: req.field,
      severity: 'optional' as const,
      description: req.description,
    }));

  const totalRequired = allCritical.length + allOptional.length;
  const totalPresent = totalRequired - criticalGaps.length - optionalGaps.length;
  const completenessPercent = totalRequired > 0
    ? Math.round((totalPresent / totalRequired) * 100)
    : 100;

  return {
    criticalGaps,
    optionalGaps,
    completenessPercent,
    canStartWorkflow: criticalGaps.length === 0,
  };
}
