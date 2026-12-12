/**
 * EBATT-200: ProjectContext Zod validation schemas.
 * Used by API routes (EBATT-201+) for request validation.
 */
import { z } from 'zod';
import { EODV_INPUT_BOUNDS } from '@/lib/calculations/shared/voltage-tables';
import { MAX_DESIGN_LIFE_REQUIREMENT_YEARS } from '@/lib/batteries/design-life-schemas';
import { REQUIREMENT_FIELDS } from './requirement-fields';
import type { RequirementSource } from './types';
import { SEISMIC_CLASSES } from '@/lib/calculations/shared/rack-config-schemas';
import { EQUIPMENT_RACK_PROFILE_IDS } from '@/lib/calculations/shared/equipment-rack-profiles';
import { RU_SLOTTING_LIMITS } from '@/lib/calculations/shared/ru-slotting-schemas';
import { ELEVATION_TEMPLATE_IDS, REDUNDANCIES } from '@/lib/calculations/shared/ru-slotting-types';
import { studioBatteriesInCabinetSchema } from './studio-batteries-schema';
import { distributionTopologySchema } from '@/lib/distribution/topology-schema';

// ---------------------------------------------------------------------------
// Enum constants
// ---------------------------------------------------------------------------

export const APPLICATION_CATEGORIES = [
  'telecom', 'substation', 'data_center', 'off_grid', 'ups', 'hybrid', 'other',
] as const;

export const STANDARD_CODES = [
  'IEEE-485', 'IEEE-1184', 'IEEE-1375', 'EN-50272-2', 'NEC-480',
] as const;

export const REDUNDANCY_OPTIONS = ['N', 'N+1', '2N'] as const;

export const ESCALATION_STATUSES = [
  'none', 'requested', 'under-review', 'resolved',
] as const;

export const WALL_POSITIONS = ['north', 'south', 'east', 'west'] as const; // mirrors h2-visualization/types.ts WallPosition
export const PORT_TYPES = ['inlet', 'outlet'] as const;                    // mirrors h2-visualization/types.ts PortType

/** Keys of CLEARANCE_PRESETS (src/lib/spatial/clearance-presets.ts, re-exported by DesignFormPanel.tsx).
 *  Repeated here as the z.enum tuple; studio-selection.test.ts and
 *  src/__tests__/spatial/clearance-presets.test.ts pin the two against each other. */
export const CLEARANCE_PRESET_KEYS = [
  'telecom_indoor', 'utility_standard', 'data_centre', 'outdoor_nema', 'custom',
] as const;

/** DesignMode (src/app/room-layout-3d/rack-mode.ts:25). */
export const STUDIO_DESIGN_MODES = ['cabinet', 'rack', 'dc', 'equipment'] as const;

/** EQUIPMENT_VOLTAGES_DC (src/app/room-layout-3d/equipment-mode.ts:16), repeated because
 *  src/lib does not import src/app; studio-selection.test.ts pins the two (EBATT-608). */
export const STUDIO_EQUIPMENT_VOLTAGES_DC = [24, 48, 110, 125, 220] as const;

// ---------------------------------------------------------------------------
// Child schemas
// ---------------------------------------------------------------------------

const locationSchema = z.object({
  country: z.string().nullable(),
  region: z.string().nullable(),
  lat: z.number().min(-90).max(90).nullable(),
  lng: z.number().min(-180).max(180).nullable(),
  altitudeM: z.number().nullable(),
  seismicZone: z.string().nullable(),
}).strict();

const loadStepSchema = z.object({
  durationMinutes: z.number().positive(),
  loadKw: z.number().positive(),
  label: z.string().min(1),
}).strict();

const loadProfileSchema = z.object({
  presetId: z.string().nullable(),
  steps: z.array(loadStepSchema),
}).strict();

const temperatureRangeSchema = z.object({
  min: z.number(),
  max: z.number(),
}).strict().refine(
  (data) => data.min <= data.max,
  { message: 'Temperature min must be <= max' },
);

const batterySnapshotSchema = z.object({
  batteryId: z.string(),
  model: z.string(),
  manufacturer: z.string(),
  chemistry: z.string(),
  // Value constraints intentionally mirror batteryRowSchema (the snapshot's
  // source contract): the catalog enforces no positivity and allows nullable
  // weight_kg, so a frozen snapshot of any legitimate catalog row must parse.
  // Non-positive values degrade gracefully downstream (block-count.ts guards
  // cellsPerUnit <= 0). Key strictness (.strict()) is the load-bearing part.
  blockVoltageV: z.number(),
  cellCount: z.number().int(),
  capacityAh: z.number(),
  dimensionsMm: z.object({
    lengthMm: z.number(),
    widthMm: z.number(),
    heightMm: z.number(),
  }).strict(),
  weightKg: z.number().nullable(),
  capturedAt: z.string(),
}).strict();

const selectedBatterySchema = z.object({
  batteryId: z.string().nullable(),
  userBatteryId: z.string().nullable(),
  quantity: z.number().int().positive().nullable(),
  seriesGroups: z.number().int().positive().nullable(),
  parallelGroups: z.number().int().positive().nullable(),
  snapshot: batterySnapshotSchema.nullable().optional(),
}).strict();

const roomDimensionsSchema = z.object({
  lengthM: z.number().positive().nullable(),
  widthM: z.number().positive().nullable(),
  heightM: z.number().positive().nullable(),
}).strict();

const layoutArtifactsSchema = z.object({
  glbUrl: z.string().optional(),
  pngUrl: z.string().optional(),
}).strict();

const ventPortSchema = z.object({
  id: z.string().min(1),
  wall: z.enum(WALL_POSITIONS),
  offset: z.number().min(0),
  type: z.enum(PORT_TYPES),
  heightM: z.number().min(0).optional(),
  airflow: z.enum(['natural', 'fan']).optional(), // EBATT-818: mirrors h2-visualization/types.ts PortAirflow; absent ⇒ pre-EBATT-818 port
}).strict();

const drawingSetSchema = z.object({
  floorDocId: z.string().nullable(),
  elevationDocId: z.string().nullable(),
  floor3dDocId: z.string().nullable(),
  generatedAt: z.string(),
  inputsHash: z.string(),
}).strict();

/** EBATT-309: manual drag-to-edit placement overrides: drawn footprint centres in corner-origin room metres
 *  (scene position + half the room; EBATT-619 D3), keyed by rackId; versioned for forward migration. */
export const placementOverridesSchema = z.object({
  version: z.literal(1),
  entries: z.record(
    z.string().min(1),
    z.object({ x: z.number().min(0), y: z.number().min(0) }).strict(),
  ),
}).strict();

export type PlacementOverridesJson = z.infer<typeof placementOverridesSchema>;

const clearanceMm = z.number().min(0).max(1000);
const cabinetMm = z.number().positive().max(10_000);

/** power_components.id bound (src/lib/components/schemas.ts:20). */
const componentIdRef = z.string().min(1).max(100);

/**
 * EBATT-608: the equipment-mode inputs (EquipmentFormState, equipment-mode.ts:26-38) behind a
 * layout saved in equipment mode. Bounds are validateEquipmentDesignForm's and the RU body's
 * (ru-slotting-schemas.ts:10-18). A null module or sub-rack is the auto-pick; panelQuantities
 * lists the panels in the rack (quantity text "" and "0" are not stored).
 * EBATT-BUGFIX-1530: batteriesInCabinet, present only when "Batteries in this cabinet" is ticked.
 */
export const studioEquipmentSchema = z.object({
  profileId: z.enum(EQUIPMENT_RACK_PROFILE_IDS),
  rectificationKw: z.number().positive().max(RU_SLOTTING_LIMITS.MAX_RECTIFICATION_KW),
  voltageDc: z.number().refine((v) => STUDIO_EQUIPMENT_VOLTAGES_DC.some((x) => x === v), {
    message: `voltageDc must be one of ${STUDIO_EQUIPMENT_VOLTAGES_DC.join(', ')}`,
  }),
  redundancy: z.enum(REDUNDANCIES),
  moduleComponentId: componentIdRef.nullable(),
  subrackComponentId: componentIdRef.nullable(),
  panelQuantities: z
    .record(componentIdRef, z.number().int().min(0).max(RU_SLOTTING_LIMITS.MAX_QUANTITY))
    .refine((q) => Object.keys(q).length <= RU_SLOTTING_LIMITS.MAX_EXPLICIT_ENTRIES, {
      message: `at most ${RU_SLOTTING_LIMITS.MAX_EXPLICIT_ENTRIES} panel entries`,
    }),
  templatePreference: z.union([z.literal('auto'), z.enum(ELEVATION_TEMPLATE_IDS)]),
  batteriesInCabinet: studioBatteriesInCabinetSchema.optional(),
}).strict();

export type StudioEquipment = z.infer<typeof studioEquipmentSchema>;

/**
 * EBATT-541 (P09, #1131): the Design Studio inputs that produced the saved
 * layout and that no other project field holds. roomDimensions, sectorPreset
 * and selectedCandidateIndex already persist; battery fields come from
 * selectedBattery (EBATT-270). clearancesMm are the effective values the
 * generate path used, because the preset key alone does not determine them.
 */
export const studioSelectionSchema = z.object({
  designMode: z.enum(STUDIO_DESIGN_MODES),
  cabinetMode: z.enum(['library', 'custom']),
  cabinetId: z.string().min(1).max(64).nullable(),
  clearancePreset: z.enum(CLEARANCE_PRESET_KEYS),
  clearancesMm: z.object({
    aboveTerminals: clearanceMm,
    rear: clearanceMm,
    side: clearanceMm,
    betweenBlocks: clearanceMm,
    shelfThickness: clearanceMm,
  }).strict(),
  customCabinetMm: z.object({
    width: cabinetMm,
    depth: cabinetMm,
    height: cabinetMm,
    wallThickness: z.number().positive().max(100),
    compartments: z.number().int().min(1).max(20),
  }).strict().nullable(),
  includeCharger: z.boolean(),
  rackFrameId: z.string().min(1).max(64).nullable(),
  seismicRequirement: z.enum(SEISMIC_CLASSES).nullable(),
  // EBATT-608: present only on a selection saved in equipment mode; omitted, never null.
  equipment: studioEquipmentSchema.optional(),
  distribution: distributionTopologySchema.optional(), // EBATT-627: omitted, never null; absent = single-path system. Last: earlier saves keep their bytes
}).strict();

export type StudioSelection = z.infer<typeof studioSelectionSchema>;

// ---------------------------------------------------------------------------
// Create schema (required fields for new project)
// ---------------------------------------------------------------------------

/** Regex for user-supplied project_code. Uppercase alnum + hyphens, 2–20. */
export const PROJECT_CODE_REGEX = /^[A-Z0-9-]{2,20}$/;

export const ProjectContextCreateSchema = z.object({
  name: z.string().min(1).max(200),
  projectType: z.enum(['battery', 'hybrid']).default('battery'),
  application: z.enum(APPLICATION_CATEGORIES).nullable().optional(),
  /**
   * Optional user-supplied project code (e.g. `"DC-ALPHA"`). If blank or
   * absent, the server generates `PRJ-<6hex>` at INSERT time. Immutable
   * after creation (no exported UPDATE path writes to `project_code`).
   */
  projectCode: z
    .string()
    .regex(PROJECT_CODE_REGEX, 'Project code must be 2–20 uppercase letters, digits, or hyphens')
    .optional(),
  // BUG-FIX-147: optional country/region at create time so AI extension
  // (assembleProjectContext) can resolve regional vendor/compliance hints.
  // ISO 3166-1 alpha-2 enforced by regex; persisted into location_json.
  country: z
    .string()
    .regex(/^[A-Z]{2}$/, 'Country must be a 2-letter ISO 3166-1 alpha-2 code')
    .optional(),
  region: z.string().min(1).max(120).optional(),
}).strict();

export type ProjectContextCreateInput = z.infer<typeof ProjectContextCreateSchema>;

// ---------------------------------------------------------------------------
// Patch schema (all optional, strict rejects unknown keys)
// ---------------------------------------------------------------------------

export const ProjectContextPatchSchema = z.object({
  name: z.string().min(1).max(200),
  archivedAt: z.string().nullable(),
  stage: z.number().int().min(1).max(10),
  stageStatuses: z.record(z.string(), z.enum(['not-started', 'touched', 'complete', 'stale'])),
  projectType: z.enum(['battery', 'hybrid']),
  application: z.enum(APPLICATION_CATEGORIES).nullable(),
  location: locationSchema,
  systemVoltageV: z.number().positive().nullable(),
  loadProfile: loadProfileSchema,
  backupTimeMinutes: z.number().int().positive().nullable(),
  temperatureRangeC: temperatureRangeSchema.nullable(),
  redundancy: z.enum(REDUNDANCY_OPTIONS).nullable(),
  standards: z.array(z.enum(STANDARD_CODES)),
  chemistryPreference: z.string().nullable(),
  seismicZone: z.string().nullable(),
  ieee485Result: z.unknown().nullable(),
  dcSystemResult: z.unknown().nullable(),
  h2VentResult: z.unknown().nullable(),
  selectedBattery: selectedBatterySchema,
  shortlistBatteryIds: z.array(z.string()),
  riskAssessment: z.unknown().nullable(),
  escalationStatus: z.enum(ESCALATION_STATUSES).nullable(),
  escalationId: z.string().nullable(),
  rfqId: z.string().nullable(),
  rfqStatus: z.string().nullable(),
  manufacturersInvited: z.array(z.string()),
  normalisedQuoteIds: z.array(z.string()),
  selectedQuoteId: z.string().nullable(),
  roomDimensions: roomDimensionsSchema,
  cabinetPlacements: z.array(z.unknown()),
  clearanceValidation: z.unknown().nullable(),
  h2ZoneResult: z.unknown().nullable(),
  layoutArtifacts: layoutArtifactsSchema,
  documentRegisterId: z.string().nullable(),
  designPackageId: z.string().nullable(),
  complianceChecklistItems: z.array(z.string()),
  hybridTopology: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).nullable(),
  hybridSimulationId: z.string().nullable(),
  hybridOptimisationId: z.string().nullable(),
  hybridSelectedDesign: z.unknown().nullable(),
  primaryConversationId: z.string().nullable(),
  pinnedArtifactIds: z.array(z.string()),
  versionLabel: z.string().nullable(),
  parentVersionId: z.string().nullable(),
  ventPorts: z.array(ventPortSchema),
  ventilationResult: z.unknown().nullable(),
  sectorPreset: z.string().max(40).nullable(),
  selectedCandidateIndex: z.number().int().min(0).nullable(),
  drawingSet: drawingSetSchema.nullable(),
  placementOverrides: placementOverridesSchema.nullable(),
  studioSelection: studioSelectionSchema.nullable(), // EBATT-541 (0077)
}).strict().partial();

export type ProjectContextPatchInput = z.infer<typeof ProjectContextPatchSchema>;

// ---------------------------------------------------------------------------
// EBATT-535: requirements write path (PRD D2, D8)
// ---------------------------------------------------------------------------

const EODV_BOUNDS = Object.values(EODV_INPUT_BOUNDS);

/** D8 sizing inputs. Bounds mirror the IEEE 485 calculator inputs they feed (SPEC §2.1). */
export const sizingInputsSchema = z.object({
  agingFactor: z.number().min(1).max(2).nullable(),
  // Any chemistry's admissible EODV; the per-chemistry bound stays in the calculator.
  endOfDischargeVpc: z.number()
    .min(Math.min(...EODV_BOUNDS.map((b) => b.min)))
    .max(Math.max(...EODV_BOUNDS.map((b) => b.max)))
    .nullable(),
  designMarginFactor: z.number().min(1).max(2).nullable(),
  designLifeYears: z.number().int().positive().max(MAX_DESIGN_LIFE_REQUIREMENT_YEARS).nullable(),
  sizingTemperatureC: z.number().min(-40).max(60).nullable(),
}).strict();

const REQUIREMENT_SOURCE_RE = /^(user|spec:[A-Za-z0-9_-]{1,64}|calculator:[a-z0-9][a-z0-9-]{0,39})$/;

/** `user` | `spec:<docId>` | `calculator:<module>`. Format only — ids are not looked up (D-5). */
export const requirementSourceSchema = z.custom<RequirementSource>(
  (v) => typeof v === 'string' && REQUIREMENT_SOURCE_RE.test(v),
  { message: 'source must be user, spec:<docId> or calculator:<module>' },
);

/**
 * The 13 requirement values, all optional, unknown keys rejected. The direct
 * fields are picked from ProjectContextPatchSchema so both write paths validate
 * a value identically (the currency rule depends on it).
 */
export const RequirementValuesSchema = ProjectContextPatchSchema.pick({
  application: true,
  systemVoltageV: true,
  backupTimeMinutes: true,
  temperatureRangeC: true,
  chemistryPreference: true,
  loadProfile: true,
  standards: true,
  redundancy: true,
}).extend(sizingInputsSchema.partial().shape).strict();

/** One requirements write: values, a default source, and optional per-field sources. */
export const RequirementsWriteSchema = z.object({
  values: RequirementValuesSchema,
  source: requirementSourceSchema,
  fieldSources: z.partialRecord(z.enum(REQUIREMENT_FIELDS), requirementSourceSchema).optional(),
}).strict().superRefine((body, ctx) => {
  const written = Object.keys(body.values);
  if (written.length === 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['values'], message: 'At least one value is required' });
  }
  for (const field of Object.keys(body.fieldSources ?? {})) {
    if (!written.includes(field)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fieldSources', field], message: 'No value written for this field' });
    }
  }
});

export type RequirementsWriteInput = z.infer<typeof RequirementsWriteSchema>;

// ---------------------------------------------------------------------------
// List query schema
// ---------------------------------------------------------------------------

export const ProjectContextListSchema = z.object({
  includeArchived: z.coerce.boolean().default(false),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).strict();

export type ProjectContextListInput = z.infer<typeof ProjectContextListSchema>;
