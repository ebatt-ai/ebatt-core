-- migrations/0048_atlas-kb-audit-log.sql
-- EBATT-236 Sprint 2: Atlas KB audit log (FK tier 3).
--
-- atlas_audit_log (PRD §6.10f, §7#6). Columns/types/PK/constraints mirror
-- docs/atlas/SCHEMA-d1.md §2 exactly; table name gains the atlas_ prefix
-- (spec §2 rationale). entity_type and action are CHECK-constrained enums;
-- citation_id declares an FK -> atlas_citations (created in Sprint 1, 0044).
-- No foreign-key pragma toggling (D1 remote API ignores it; FK is enforced
-- by D1 default at apply).

CREATE TABLE atlas_audit_log (
  log_id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('manufacturer','product','certificate','reference_project','incident','confidence_score','prompt_version','eval_run')),
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('create','update','delete','approve','reject','decay_recompute')),
  actor TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  citation_id CHAR(64) REFERENCES atlas_citations(citation_id),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_atlas_audit_log_entity ON atlas_audit_log(entity_type, entity_id, created_at);
CREATE INDEX idx_atlas_audit_log_actor ON atlas_audit_log(actor, created_at);
CREATE INDEX idx_atlas_audit_log_action ON atlas_audit_log(action, created_at);
