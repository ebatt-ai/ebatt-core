/**
 * EBATT-200: Internal D1 row → ProjectContext hydration.
 * Handles snake_case → camelCase mapping and JSON parsing.
 */
import type {
  ProjectContext,
  ProjectContextSummary,
  RequirementsProvenance,
  SizingInputs,
  WorkflowStage,
  StageStatus,
} from './types';
import { EMPTY_SIZING_INPUTS, currentProvenance } from './requirement-fields';
import { toDcOrigin } from './dc-origin';

// ---------------------------------------------------------------------------
// camelCase → snake_case column map
// ---------------------------------------------------------------------------

export const camelToColumn: Record<string, string> = {
  name: 'name',
  projectCode: 'project_code',
  archivedAt: 'archived_at',
  stage: 'stage',
  stageStatuses: 'stage_statuses_json',
  projectType: 'project_type',
  application: 'application',
  location: 'location_json',
  systemVoltageV: 'system_voltage_v',
  loadProfile: 'load_profile_json',
  backupTimeMinutes: 'backup_time_minutes',
  temperatureRangeC: 'temperature_range_json',
  redundancy: 'redundancy',
  standards: 'standards_json',
  chemistryPreference: 'chemistry_preference',
  seismicZone: 'seismic_zone',
  ieee485Result: 'ieee485_result_json',
  dcSystemResult: 'dc_system_result_json',
  h2VentResult: 'h2_vent_result_json',
  selectedBattery: 'selected_battery_json',
  shortlistBatteryIds: 'shortlist_battery_ids_json',
  riskAssessment: 'risk_assessment_json',
  escalationStatus: 'escalation_status',
  escalationId: 'escalation_id',
  rfqId: 'rfq_id',
  rfqStatus: 'rfq_status',
  manufacturersInvited: 'manufacturers_invited_json',
  normalisedQuoteIds: 'normalised_quote_ids_json',
  selectedQuoteId: 'selected_quote_id',
  roomDimensions: 'room_dimensions_json',
  cabinetPlacements: 'cabinet_placements_json',
  clearanceValidation: 'clearance_validation_json',
  h2ZoneResult: 'h2_zone_result_json',
  layoutArtifacts: 'layout_artifacts_json',
  ventPorts: 'vent_ports_json',
  ventilationResult: 'ventilation_result_json',
  sectorPreset: 'sector_preset',
  selectedCandidateIndex: 'selected_candidate_index',
  placementOverrides: 'placement_overrides_json',
  drawingSet: 'drawing_set_json',
  documentRegisterId: 'document_register_id',
  designPackageId: 'design_package_id',
  complianceChecklistItems: 'compliance_checklist_items_json',
  hybridTopology: 'hybrid_topology',
  hybridSimulationId: 'hybrid_simulation_id',
  hybridOptimisationId: 'hybrid_optimisation_id',
  hybridSelectedDesign: 'hybrid_selected_design_json',
  primaryConversationId: 'primary_conversation_id',
  pinnedArtifactIds: 'pinned_artifact_ids_json',
  versionLabel: 'version_label',
  parentVersionId: 'parent_version_id',
  sizingInputs: 'sizing_inputs_json',                     // EBATT-535 (0075)
  requirementsProvenance: 'requirements_provenance_json', // EBATT-535 (0075)
  studioSelection: 'studio_selection_json',               // EBATT-541 (0077)
};

const JSON_COLUMNS = new Set(
  Object.values(camelToColumn).filter((c) => c.endsWith('_json')),
);

export function isJsonColumn(column: string): boolean {
  return JSON_COLUMNS.has(column);
}

// ---------------------------------------------------------------------------
// D1 row type (snake_case, all TEXT columns for JSON)
// ---------------------------------------------------------------------------

export interface ProjectContextRow {
  id: string;
  user_id: string;
  name: string;
  project_code: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  stage: number;
  stage_statuses_json: string;
  project_type: string;
  application: string | null;
  location_json: string;
  system_voltage_v: number | null;
  load_profile_json: string;
  backup_time_minutes: number | null;
  temperature_range_json: string | null;
  redundancy: string | null;
  standards_json: string;
  chemistry_preference: string | null;
  seismic_zone: string | null;
  ieee485_result_json: string | null;
  dc_system_result_json: string | null;
  h2_vent_result_json: string | null;
  selected_battery_json: string;
  shortlist_battery_ids_json: string;
  risk_assessment_json: string | null;
  escalation_status: string | null;
  escalation_id: string | null;
  rfq_id: string | null;
  rfq_status: string | null;
  manufacturers_invited_json: string;
  normalised_quote_ids_json: string;
  selected_quote_id: string | null;
  room_dimensions_json: string;
  cabinet_placements_json: string;
  clearance_validation_json: string | null;
  h2_zone_result_json: string | null;
  layout_artifacts_json: string;
  vent_ports_json: string;
  ventilation_result_json: string | null;
  sector_preset: string | null;
  selected_candidate_index: number | null;
  placement_overrides_json: string | null;
  drawing_set_json: string | null;
  document_register_id: string | null;
  design_package_id: string | null;
  compliance_checklist_items_json: string;
  hybrid_topology: number | null;
  hybrid_simulation_id: string | null;
  hybrid_optimisation_id: string | null;
  hybrid_selected_design_json: string | null;
  primary_conversation_id: string | null;
  pinned_artifact_ids_json: string;
  version_label: string | null;
  parent_version_id: string | null;
  /** EBATT-535 (0075). Optional: absent from hand-built row fixtures (D-6). */
  sizing_inputs_json?: string | null;
  requirements_provenance_json?: string | null;
  /** EBATT-541 (0077). Optional: absent from hand-built row fixtures. */
  studio_selection_json?: string | null;
  /** EBATT-684 (0096). Optional: absent from hand-built row fixtures. */
  dc_origin_standard_system_id?: number | null;
  dc_origin_standard_system_version?: number | null;
}

// ---------------------------------------------------------------------------
// Summary row type (for list queries)
// ---------------------------------------------------------------------------

export interface ProjectContextSummaryRow {
  id: string;
  name: string;
  project_code: string | null;
  application: string | null;
  project_type: string;
  stage: number;
  updated_at: string;
  archived_at: string | null;
  /** Optional: absent from hand-built summary fixtures. */
  is_default?: number;
  /** Derived in the page SELECT: `is_default = 1 AND DRAFT_IS_EMPTY_SQL`. Optional: absent from fixtures. */
  is_draft?: number;
}

// ---------------------------------------------------------------------------
// hydrate helpers
// ---------------------------------------------------------------------------

function parseJson(value: string | null, fallback: unknown = null): unknown {
  if (value === null || value === undefined) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

/** A parsed JSON value as a plain object; `{}` for null, arrays and scalars. */
function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function hydrate(row: ProjectContextRow): ProjectContext {
  const project: ProjectContext = {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    projectCode: row.project_code,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
    stage: row.stage as WorkflowStage,
    stageStatuses: parseJson(row.stage_statuses_json, {}) as Record<WorkflowStage, StageStatus>,
    projectType: row.project_type as 'battery' | 'hybrid',
    application: row.application as ProjectContext['application'],
    location: parseJson(row.location_json, {
      country: null, region: null, lat: null, lng: null, altitudeM: null, seismicZone: null,
    }) as ProjectContext['location'],
    systemVoltageV: row.system_voltage_v,
    loadProfile: parseJson(row.load_profile_json, { presetId: null, steps: [] }) as ProjectContext['loadProfile'],
    backupTimeMinutes: row.backup_time_minutes,
    temperatureRangeC: parseJson(row.temperature_range_json) as ProjectContext['temperatureRangeC'],
    redundancy: row.redundancy as ProjectContext['redundancy'],
    standards: parseJson(row.standards_json, []) as ProjectContext['standards'],
    chemistryPreference: row.chemistry_preference,
    seismicZone: row.seismic_zone,
    ieee485Result: parseJson(row.ieee485_result_json),
    dcSystemResult: parseJson(row.dc_system_result_json),
    dcOrigin: toDcOrigin(row.dc_origin_standard_system_id, row.dc_origin_standard_system_version),
    h2VentResult: parseJson(row.h2_vent_result_json),
    selectedBattery: parseJson(row.selected_battery_json, {
      batteryId: null, userBatteryId: null, quantity: null, seriesGroups: null, parallelGroups: null, snapshot: null,
    }) as ProjectContext['selectedBattery'],
    shortlistBatteryIds: parseJson(row.shortlist_battery_ids_json, []) as string[],
    riskAssessment: parseJson(row.risk_assessment_json),
    escalationStatus: row.escalation_status as ProjectContext['escalationStatus'],
    escalationId: row.escalation_id,
    rfqId: row.rfq_id,
    rfqStatus: row.rfq_status,
    manufacturersInvited: parseJson(row.manufacturers_invited_json, []) as string[],
    normalisedQuoteIds: parseJson(row.normalised_quote_ids_json, []) as string[],
    selectedQuoteId: row.selected_quote_id,
    roomDimensions: parseJson(row.room_dimensions_json, {
      lengthM: null, widthM: null, heightM: null,
    }) as ProjectContext['roomDimensions'],
    cabinetPlacements: parseJson(row.cabinet_placements_json, []) as unknown[],
    clearanceValidation: parseJson(row.clearance_validation_json),
    h2ZoneResult: parseJson(row.h2_zone_result_json),
    layoutArtifacts: parseJson(row.layout_artifacts_json, {}) as ProjectContext['layoutArtifacts'],
    ventPorts: parseJson(row.vent_ports_json, []) as unknown[],
    ventilationResult: parseJson(row.ventilation_result_json),
    sectorPreset: row.sector_preset,
    selectedCandidateIndex: row.selected_candidate_index,
    placementOverrides: parseJson(row.placement_overrides_json),
    studioSelection: parseJson(row.studio_selection_json ?? null),
    drawingSet: parseJson(row.drawing_set_json) as ProjectContext['drawingSet'],
    documentRegisterId: row.document_register_id,
    designPackageId: row.design_package_id,
    complianceChecklistItems: parseJson(row.compliance_checklist_items_json, []) as string[],
    hybridTopology: row.hybrid_topology as ProjectContext['hybridTopology'],
    hybridSimulationId: row.hybrid_simulation_id,
    hybridOptimisationId: row.hybrid_optimisation_id,
    hybridSelectedDesign: parseJson(row.hybrid_selected_design_json),
    primaryConversationId: row.primary_conversation_id,
    pinnedArtifactIds: parseJson(row.pinned_artifact_ids_json, []) as string[],
    versionLabel: row.version_label,
    parentVersionId: row.parent_version_id,
    sizingInputs: {
      ...EMPTY_SIZING_INPUTS,
      ...(asRecord(parseJson(row.sizing_inputs_json ?? null, {})) as Partial<SizingInputs>),
    },
  };
  // Computed after `project` is built: the currency rule reads the hydrated values.
  project.requirementsProvenance = currentProvenance(
    asRecord(parseJson(row.requirements_provenance_json ?? null, {})) as RequirementsProvenance,
    project,
  );
  return project;
}

/** SQLite datetime('now') is UTC without a zone marker; make the instant unambiguous. */
const SQLITE_UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/;

export function normaliseSqliteUtc(value: string): string {
  return SQLITE_UTC_TIMESTAMP.test(value) ? `${value.replace(' ', 'T')}Z` : value;
}

export function hydrateSummary(row: ProjectContextSummaryRow): ProjectContextSummary {
  return {
    id: row.id,
    name: row.name,
    projectCode: row.project_code,
    application: row.application as ProjectContextSummary['application'],
    projectType: row.project_type as 'battery' | 'hybrid',
    stage: row.stage as WorkflowStage,
    updatedAt: normaliseSqliteUtc(row.updated_at),
    archivedAt: row.archived_at,
    isDefault: row.is_default === 1,
    isDraft: row.is_draft === 1,
  };
}
