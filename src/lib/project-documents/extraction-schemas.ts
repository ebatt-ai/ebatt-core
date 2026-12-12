/**
 * Zod extraction schemas for project document AI interpretation (EBATT-052).
 * 5 domain-specific schemas extending a common ProjectExtractionBase.
 * Used with Claude generateObject() for structured parameter extraction.
 */
import { z } from 'zod';
import type { ProjectType } from './types';
import { isFieldSatisfied } from './gap-analyzer';

// --- Base schema shared by all project types ---

/** EBATT-778 (PRD A2): the chemistries an extraction may name; one list for both chemistry fields. */
export const EXTRACTION_CHEMISTRIES = ['VRLA', 'VLA', 'LiFePO4', 'NiCd'] as const;

export const projectExtractionBaseSchema = z.object({
  projectType: z.enum(['substation', 'data_center', 'telecom_ups', 'renewable', 'general'])
    .describe('Detected project type'),
  projectName: z.string().optional().describe('Project name or title'),
  clientName: z.string().optional().describe('Client or customer name'),
  // Electrical
  systemVoltage: z.number().optional().describe('DC system voltage (V) — e.g., 48, 110, 125, 220'),
  backupDuration: z.number().optional().describe('Required autonomy in hours'),
  // Loads (flattened — no nested z.array(z.object()) to avoid Anthropic API complexity limits)
  loadSummary: z.string().optional()
    .describe('Semicolon-separated load list. Each entry: name, continuous|momentary, rating with unit (A, W or kW), duration with unit (min or h), optional start minute in minutes from the beginning of the discharge. Example: "Standing load, continuous, 2500W, 8h; Breaker trip, momentary, 50A, 1min, 0"'),
  totalLoadAmps: z.number().optional()
    .describe('Total continuous load in amps'),
  peakLoadAmps: z.number().optional()
    .describe('Peak momentary load in amps'),
  totalContinuousLoad: z.number().optional()
    .describe('Total continuous DC load in amps. Set it only when the document states the load in amps; the extractor computes it from totalContinuousLoadWatts and systemVoltage when the load is stated in watts'),
  totalContinuousLoadWatts: z.number().optional()
    .describe('The continuous load as the document states it in watts or kW (kW × 1000); undefined when it is stated in amps'),
  // Spatial
  roomLength: z.number().optional().describe('Battery room length in metres'),
  roomWidth: z.number().optional().describe('Battery room width in metres'),
  roomHeight: z.number().optional().describe('Battery room ceiling height in metres'),
  // Environmental — EBATT-544 (#1124): the stated range and the sizing basis are separate values
  ambientTemperature: z.number().optional()
    .describe('Battery sizing (temperature-correction) basis in °C as the document states it, e.g. "Temperature correction basis 15°C". A single stated design temperature when the document gives no range. Undefined when only a range is stated'),
  ambientTemperatureMin: z.number().optional()
    .describe('Lowest ambient temperature of the range stated for the battery location, in °C'),
  ambientTemperatureMax: z.number().optional()
    .describe('Highest ambient temperature of the range stated for the battery location, in °C'),
  seismicZone: z.string().optional().describe('Seismic zone classification'),
  altitude: z.number().optional().describe('Site altitude in metres'),
  // Compliance
  complianceStandards: z.array(z.string()).optional()
    .describe('Required standards — e.g., IEEE 485, IEC 62485-2, EN 50272-2'),
  // Battery preferences
  preferredChemistry: z.enum(EXTRACTION_CHEMISTRIES).optional()
    .describe('The one battery chemistry the document requires or prefers. Undefined when it permits several and prefers none'),
  acceptableChemistries: z.array(z.enum(EXTRACTION_CHEMISTRIES)).optional()
    .describe('Every battery chemistry the document permits, when it permits more than one, e.g. "VRLA, VLA or NiCd" → ["VRLA", "VLA", "NiCd"]'),
  preferredManufacturer: z.string().optional().describe('Preferred battery manufacturer'),
  designLifeYears: z.number().optional().describe('Required design life in years'),
  // Design margin
  designMarginPercent: z.number().optional().describe('Design margin percentage'),
  agingFactor: z.number().optional().describe('Aging factor (e.g., 1.25)'),
  endOfDischargeVpc: z.number().optional()
    .describe('End-of-discharge voltage per cell in volts, e.g. 1.75 or 1.85 — per cell, not per string or block'),
  temperatureCompensation: z.boolean().optional()
    .describe('Whether temperature compensation is required'),
});

// --- Domain-specific extensions ---

export const substationExtractionSchema = projectExtractionBaseSchema.extend({
  projectType: z.literal('substation'),
  stationType: z.enum(['transmission', 'distribution', 'generation']).optional()
    .describe('Type of substation — set it only when the document states the substation role in those words (a transmission, distribution or generation substation). A DC distribution board, panel or system is not a station type. Otherwise undefined'),
  switchgearType: z.string().optional()
    .describe('Switchgear technology the document names (e.g. AIS, GIS, metal-clad). Never use a description of a DC switch or a bus-tie. Otherwise undefined'),
  protectionRelays: z.number().optional()
    .describe('Number of protection relays — set it only when the document states a number of protection relays. Never derive it from breaker, feeder or bay counts. Otherwise undefined'),
  circuitBreakerTripping: z.string().optional()
    .describe('The breaker trip-coil requirement as the document states it: trip-coil current, voltage, count or duration (for example "10 breakers × 5 A trip, 1 min"), in one sentence of at most 150 characters. Pole count, interrupting capacity, coordination and breaker ratings are not tripping requirements; undefined when the document states no trip-coil requirement'),
  loadScheduleSummary: z.string().optional()
    .describe('DC load schedule as text. Each entry: period, load in amps, duration in minutes. A period\'s start is its absolute start minute from the beginning of the discharge. Example: "0-1min: 350A; 1-60min: 150A; 60-240min: 120A"'),
});

export const dataCenterExtractionSchema = projectExtractionBaseSchema.extend({
  projectType: z.literal('data_center'),
  tierLevel: z.number().optional().describe('Data center tier level (1-4)'),
  rackCount: z.number().optional().describe('Number of server racks'),
  totalITLoad: z.number().optional().describe('Total IT load in kW'),
  redundancy: z.enum(['N', 'N+1', '2N']).optional()
    .describe('UPS redundancy configuration'),
  coolingType: z.string().optional().describe('Cooling system type'),
  upsTopology: z.string().optional().describe('UPS topology (e.g., double-conversion)'),
});

export const telecomUpsExtractionSchema = projectExtractionBaseSchema.extend({
  projectType: z.literal('telecom_ups'),
  siteType: z.enum(['cell_tower', 'central_office', 'data_center']).optional()
    .describe('Telecom site type'),
  equipmentLoad: z.number().optional().describe('Equipment load in watts'),
  rectifierRating: z.number().optional().describe('Rectifier rating in amps'),
  outdoorEnclosure: z.boolean().optional()
    .describe('Whether an outdoor enclosure is required'),
});

export const renewableExtractionSchema = projectExtractionBaseSchema.extend({
  projectType: z.literal('renewable'),
  solarCapacity: z.number().optional().describe('Solar PV capacity in kWp'),
  windCapacity: z.number().optional().describe('Wind capacity in kW'),
  gridConnected: z.boolean().optional().describe('Whether the system is grid-connected'),
  cyclesPerDay: z.number().optional().describe('Expected charge/discharge cycles per day'),
  depthOfDischarge: z.number().optional().describe('Maximum depth of discharge (0-1)'),
});

export const generalExtractionSchema = projectExtractionBaseSchema.extend({
  projectType: z.literal('general'),
});

// --- Schema registry for lookup by project type ---

export const extractionSchemasByType: Record<ProjectType, z.ZodObject<z.ZodRawShape>> = {
  substation: substationExtractionSchema as unknown as z.ZodObject<z.ZodRawShape>,
  data_center: dataCenterExtractionSchema as unknown as z.ZodObject<z.ZodRawShape>,
  telecom_ups: telecomUpsExtractionSchema as unknown as z.ZodObject<z.ZodRawShape>,
  renewable: renewableExtractionSchema as unknown as z.ZodObject<z.ZodRawShape>,
  general: generalExtractionSchema as unknown as z.ZodObject<z.ZodRawShape>,
};

/** Project type classification schema for the first Claude call. */
export const projectTypeClassificationSchema = z.object({
  projectType: z.enum(['substation', 'data_center', 'telecom_ups', 'renewable', 'general'])
    .describe('The most likely project type based on document content'),
  confidence: z.number().min(0).max(1)
    .describe('Confidence in classification (0-1)'),
  reasoning: z.string()
    .describe('Brief explanation of why this project type was selected'),
});

// --- Inferred types ---

export type ProjectExtractionBase = z.infer<typeof projectExtractionBaseSchema>;
export type SubstationExtraction = z.infer<typeof substationExtractionSchema>;
export type DataCenterExtraction = z.infer<typeof dataCenterExtractionSchema>;
export type TelecomUpsExtraction = z.infer<typeof telecomUpsExtractionSchema>;
export type RenewableExtraction = z.infer<typeof renewableExtractionSchema>;
export type GeneralExtraction = z.infer<typeof generalExtractionSchema>;
export type ProjectTypeClassification = z.infer<typeof projectTypeClassificationSchema>;

/** Union of all domain extraction types. */
export type DomainExtraction =
  | SubstationExtraction
  | DataCenterExtraction
  | TelecomUpsExtraction
  | RenewableExtraction
  | GeneralExtraction;

/**
 * Identify which base fields are missing from an extraction result.
 * Returns field names that were not populated.
 */
export function identifyGaps(params: Record<string, unknown>): string[] {
  const criticalFields = [
    'systemVoltage',
    'backupDuration',
    'totalContinuousLoad',
    'roomLength',
    'roomWidth',
    'roomHeight',
    'ambientTemperature',
    'preferredChemistry',
  ];

  // EBATT-544 (#1124): the Confirm gate's rule, so the card never marks MISSING a value it lists.
  return criticalFields.filter((field) => !isFieldSatisfied(params, field));
}
