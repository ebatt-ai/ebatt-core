-- 0027_project-contexts.sql
-- EBATT-200: ProjectContext Core — canonical project state record

CREATE TABLE IF NOT EXISTS project_contexts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at TEXT,

  -- Workflow stage (1..10 per TARGET-UX-SPEC §2)
  stage INTEGER NOT NULL DEFAULT 1,
  stage_statuses_json TEXT NOT NULL DEFAULT '{}',

  -- Project type
  project_type TEXT NOT NULL DEFAULT 'battery',

  -- Stage 1: Initiation
  application TEXT,
  location_json TEXT NOT NULL DEFAULT '{"country":null,"region":null,"lat":null,"lng":null,"altitudeM":null,"seismicZone":null}',

  -- Stage 2: Requirements
  system_voltage_v REAL,
  load_profile_json TEXT NOT NULL DEFAULT '{"presetId":null,"steps":[]}',
  backup_time_minutes INTEGER,
  temperature_range_json TEXT,
  redundancy TEXT,

  -- Stage 3: Technical Spec
  standards_json TEXT NOT NULL DEFAULT '[]',
  chemistry_preference TEXT,
  seismic_zone TEXT,

  -- Stage 4: IEEE 485
  ieee485_result_json TEXT,

  -- Stage 4b: H2 Venting
  h2_vent_result_json TEXT,

  -- Stage 5: Battery selection
  selected_battery_json TEXT NOT NULL DEFAULT '{"batteryId":null,"userBatteryId":null,"quantity":null,"seriesGroups":null,"parallelGroups":null}',
  shortlist_battery_ids_json TEXT NOT NULL DEFAULT '[]',

  -- Stage 6: Risk
  risk_assessment_json TEXT,
  escalation_status TEXT,
  escalation_id TEXT,

  -- Stage 7: Vendor quotation
  rfq_id TEXT,
  rfq_status TEXT,
  manufacturers_invited_json TEXT NOT NULL DEFAULT '[]',

  -- Stage 8: Quote evaluation
  normalised_quote_ids_json TEXT NOT NULL DEFAULT '[]',
  selected_quote_id TEXT,

  -- Stage 9: Layout
  room_dimensions_json TEXT NOT NULL DEFAULT '{"lengthM":null,"widthM":null,"heightM":null}',
  cabinet_placements_json TEXT NOT NULL DEFAULT '[]',
  clearance_validation_json TEXT,
  h2_zone_result_json TEXT,
  layout_artifacts_json TEXT NOT NULL DEFAULT '{}',

  -- Stage 10: Documentation
  document_register_id TEXT,
  design_package_id TEXT,

  -- Compliance (Phase D reserved)
  compliance_checklist_items_json TEXT NOT NULL DEFAULT '[]',

  -- Hybrid extensions
  hybrid_topology INTEGER,
  hybrid_simulation_id TEXT,
  hybrid_optimisation_id TEXT,
  hybrid_selected_design_json TEXT,

  -- Conversation linkage
  primary_conversation_id TEXT,
  pinned_artifact_ids_json TEXT NOT NULL DEFAULT '[]',

  -- Versioning hook (MVP writes null)
  version_label TEXT,
  parent_version_id TEXT,

  -- Constraints
  CHECK (project_type IN ('battery', 'hybrid')),
  CHECK (stage BETWEEN 1 AND 10),
  CHECK (redundancy IS NULL OR redundancy IN ('N', 'N+1', '2N'))
);

CREATE INDEX IF NOT EXISTS idx_project_contexts_user_updated
  ON project_contexts(user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_project_contexts_user_active
  ON project_contexts(user_id) WHERE archived_at IS NULL;
