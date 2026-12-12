/**
 * EBATT-200: ProjectContext Core Types
 *
 * Canonical project state record. Complex subsystem results (ieee485Result,
 * riskAssessment, cabinetPlacements, etc.) are typed as `unknown` because the
 * actual types live in subsystem modules and coupling them here would create
 * circular dependencies. Downstream specs (EBATT-203+) cast as needed.
 */
import type { DcStandardSystemOrigin } from '@/lib/dc-systems/escalation';

// ---------------------------------------------------------------------------
// Workflow stage (TARGET-UX-SPEC §2 — 10-stage engineering workflow)
// NOT the same as WorkflowPhase from src/lib/workflow/types.ts (6-phase)
// ---------------------------------------------------------------------------

export type WorkflowStage = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

export type StageStatus = 'not-started' | 'touched' | 'complete' | 'stale';

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export type ApplicationCategory =
  | 'telecom'
  | 'substation'
  | 'data_center'
  | 'off_grid'
  | 'ups'
  | 'hybrid'
  | 'other';

export type StandardCode =
  | 'IEEE-485'
  | 'IEEE-1184'
  | 'IEEE-1375'
  | 'EN-50272-2'
  | 'NEC-480';

// ---------------------------------------------------------------------------
// Child interfaces
// ---------------------------------------------------------------------------

export interface ProjectLocation {
  country: string | null;
  region: string | null;
  lat: number | null;
  lng: number | null;
  altitudeM: number | null;
  seismicZone: string | null;
}

export interface LoadStep {
  durationMinutes: number;
  loadKw: number;
  label: string;
}

export interface LoadProfile {
  presetId: string | null;
  steps: LoadStep[];
}

export interface TemperatureRange {
  min: number;
  max: number;
}

/** Frozen battery facts captured at selection time (catalog drift guard, EBATT-248). */
export interface BatterySnapshot {
  batteryId: string;
  model: string;
  manufacturer: string;
  chemistry: string;
  blockVoltageV: number;
  /** Cells per block (batteries.cell_count). */
  cellCount: number;
  capacityAh: number;
  dimensionsMm: { lengthMm: number; widthMm: number; heightMm: number };
  weightKg: number | null;
  /** ISO string supplied by caller (no Date.now in lib). */
  capturedAt: string;
}

export interface SelectedBattery {
  batteryId: string | null;
  userBatteryId: string | null;
  quantity: number | null;
  seriesGroups: number | null;
  parallelGroups: number | null;
  /** Optional for back-compat: absent on rows persisted before EBATT-248. */
  snapshot?: BatterySnapshot | null;
}

export interface RoomDimensions {
  lengthM: number | null;
  widthM: number | null;
  heightM: number | null;
}

export interface LayoutArtifacts {
  glbUrl?: string;
  pngUrl?: string;
}

/** Reference to the three registered Design Studio drawing documents (EBATT-245 P07). */
export interface DrawingSetRef {
  floorDocId: string | null;
  elevationDocId: string | null;
  floor3dDocId: string | null;
  generatedAt: string;
  inputsHash: string;
}

// ---------------------------------------------------------------------------
// Requirements provenance (EBATT-535, PRD D2 + D8)
// ---------------------------------------------------------------------------

/** D8 spec-level sizing inputs (EBATT-535). Stored in `sizing_inputs_json`; each key null when unset. */
export interface SizingInputs {
  /** IEEE 485 aging factor, multiplier (e.g. 1.25). */
  agingFactor: number | null;
  /** End-of-discharge voltage, volts per cell (e.g. 1.85). */
  endOfDischargeVpc: number | null;
  /** Design margin as the calculator's multiplier (1.15 = 15 %). */
  designMarginFactor: number | null;
  /** Required design life, whole years. */
  designLifeYears: number | null;
  /** Temperature-correction basis for sizing, °C (e.g. 15 for a 15–30 °C site). */
  sizingTemperatureC: number | null;
}

/** Requirement fields held in their own project_contexts columns. */
export type DirectRequirementField =
  | 'application'
  | 'systemVoltageV'
  | 'backupTimeMinutes'
  | 'temperatureRangeC'
  | 'chemistryPreference'
  | 'loadProfile'
  | 'standards'
  | 'redundancy';

/** Every field POST /api/v1/projects/{id}/requirements writes. */
export type RequirementField = DirectRequirementField | keyof SizingInputs;

/** Where a requirement value came from (PRD P02). Ids after the colon are opaque. */
export type RequirementSource = 'user' | `spec:${string}` | `calculator:${string}`;

/** One provenance entry. `value` is the value it vouches for (currency rule, requirement-fields.ts). */
export interface FieldProvenance {
  source: RequirementSource;
  /** ISO timestamp supplied by the server at write time. */
  at: string;
  value: unknown;
}

/** Per-field provenance; hydrate() keeps only entries that are still current. */
export type RequirementsProvenance = Partial<Record<RequirementField, FieldProvenance>>;

// ---------------------------------------------------------------------------
// ProjectContext — the main interface
// ---------------------------------------------------------------------------

export interface ProjectContext {
  // Identity
  id: string;
  userId: string;
  name: string;
  projectCode: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;

  // Workflow stage
  stage: WorkflowStage;
  stageStatuses: Record<WorkflowStage, StageStatus>;

  // Project type
  projectType: 'battery' | 'hybrid';

  // Stage 1: Initiation
  application: ApplicationCategory | null;
  location: ProjectLocation;

  // Stage 2: Requirements
  systemVoltageV: number | null;
  loadProfile: LoadProfile;
  backupTimeMinutes: number | null;
  temperatureRangeC: TemperatureRange | null;
  redundancy: 'N' | 'N+1' | '2N' | null;

  // Stage 3: Technical Spec
  standards: StandardCode[];
  chemistryPreference: string | null;
  seismicZone: string | null;

  // D8 sizing inputs + per-field requirements provenance (EBATT-535). Optional in the
  // type only so hand-built ProjectContext fixtures still compile; hydrate() always
  // sets both. Written only by POST /api/v1/projects/{id}/requirements (D2) — the
  // PATCH route rejects both keys.
  sizingInputs?: SizingInputs;
  requirementsProvenance?: RequirementsProvenance;

  // Stage 4: IEEE 485
  ieee485Result: unknown | null;

  // Stage 3 (E2 Electrical): DC System Configurator persisted result (EBATT-330)
  dcSystemResult: unknown | null;

  // Stage 4b: H2 Venting
  h2VentResult: unknown | null;

  // Stage 5: Battery selection
  selectedBattery: SelectedBattery;
  shortlistBatteryIds: string[];

  // Stage 6: Risk
  riskAssessment: unknown | null;
  escalationStatus: 'none' | 'requested' | 'under-review' | 'resolved' | null;
  escalationId: string | null;

  // Stage 7: Vendor quotation
  rfqId: string | null;
  rfqStatus: string | null;
  manufacturersInvited: string[];

  // Stage 8: Quote evaluation
  normalisedQuoteIds: string[];
  selectedQuoteId: string | null;

  // Stage 9: Layout
  roomDimensions: RoomDimensions;
  cabinetPlacements: unknown[];
  clearanceValidation: unknown | null;
  h2ZoneResult: unknown | null;
  layoutArtifacts: LayoutArtifacts;

  // Stage 9: Design Studio (EBATT-245)
  ventPorts: unknown[];            // VentilationPort[] — validated at the Zod boundary
  ventilationResult: unknown | null;
  sectorPreset: string | null;
  selectedCandidateIndex: number | null; // EBATT-296: chosen ranked optimizer candidate (0-based)
  placementOverrides: unknown | null; // EBATT-309: PlacementOverridesJson — validated at the Zod boundary
  // EBATT-541 (0077): StudioSelection (schemas.ts), validated at the Zod boundary.
  // Optional only so hand-built ProjectContext fixtures still compile (the
  // EBATT-535 precedent at :197-202); hydrate() always sets it.
  studioSelection?: unknown | null;
  /** EBATT-684 (0096): the standard system this design was escalated from; null when not escalated. */
  dcOrigin?: DcStandardSystemOrigin | null;
  drawingSet: DrawingSetRef | null;

  // Stage 10: Documentation
  documentRegisterId: string | null;
  designPackageId: string | null;

  // Compliance (Phase D reserved)
  complianceChecklistItems: string[];

  // Hybrid extensions
  hybridTopology: 1 | 2 | 3 | 4 | null;
  hybridSimulationId: string | null;
  hybridOptimisationId: string | null;
  hybridSelectedDesign: unknown | null;

  // Conversation linkage
  primaryConversationId: string | null;
  pinnedArtifactIds: string[];

  // Versioning hook (MVP writes null)
  versionLabel: string | null;
  parentVersionId: string | null;
}

// ---------------------------------------------------------------------------
// Patch type — partial update, identity fields excluded
// ---------------------------------------------------------------------------

export type ProjectContextPatch = Partial<
  Omit<ProjectContext, 'id' | 'userId' | 'createdAt' | 'updatedAt'>
>;

// ---------------------------------------------------------------------------
// Summary type — for list views
// ---------------------------------------------------------------------------

export interface ProjectContextSummary {
  id: string;
  name: string;
  projectCode: string | null;
  application: ApplicationCategory | null;
  projectType: 'battery' | 'hybrid';
  stage: WorkflowStage;
  updatedAt: string;
  archivedAt: string | null;
  /** The default project ensureDefaultProject maintains. No longer the Draft badge. */
  isDefault?: boolean;
  /** True only while this default project still holds no content (DRAFT_IS_EMPTY_SQL). */
  isDraft?: boolean;
}
