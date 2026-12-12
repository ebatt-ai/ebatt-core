-- migrations/0047_atlas-kb-confidence.sql
-- EBATT-236 Sprint 2: Atlas KB confidence tables (FK tier 2-3).
--
-- atlas_confidence_scores (§6.3) and atlas_confidence_components (§6.3).
-- Columns/types/PK/constraints mirror docs/atlas/SCHEMA-d1.md §2 exactly;
-- table names gain the atlas_ prefix (spec §2 rationale).
--
-- atlas_confidence_scores carries BOTH the score_value 0-100 CHECK and the
-- exactly-one-of ((manufacturer_id IS NULL) <> (product_id IS NULL)) CHECK
-- (a score targets a manufacturer OR a product, never both/neither).
-- atlas_confidence_components.component_name CHECK uses the PRD §6.3 /
-- AI-SPEC §4b canonical 6-name vocabulary the ATLAS-009 engine emits, NOT
-- the stale SCHEMA-d1.md §2 set (spec §2 rationale documents the divergence).
-- atlas_confidence_components declares its FK ->
-- atlas_confidence_scores (parent created first in this same migration).
-- No foreign-key pragma toggling.

CREATE TABLE atlas_confidence_scores (
  score_id TEXT PRIMARY KEY,
  manufacturer_id TEXT REFERENCES atlas_manufacturers(manufacturer_id),
  product_id TEXT REFERENCES atlas_products(product_id),
  score_value REAL NOT NULL CHECK (score_value >= 0 AND score_value <= 100),
  chemistry TEXT NOT NULL,
  computed_at TEXT NOT NULL,
  next_decay_check TEXT NOT NULL,
  CHECK ((manufacturer_id IS NULL) <> (product_id IS NULL))
);
CREATE INDEX idx_atlas_confidence_scores_mfr ON atlas_confidence_scores(manufacturer_id, computed_at);
CREATE INDEX idx_atlas_confidence_scores_product ON atlas_confidence_scores(product_id, computed_at);
CREATE INDEX idx_atlas_confidence_scores_decay ON atlas_confidence_scores(next_decay_check);

CREATE TABLE atlas_confidence_components (
  component_id TEXT PRIMARY KEY,
  score_id TEXT NOT NULL REFERENCES atlas_confidence_scores(score_id),
  component_name TEXT NOT NULL CHECK (component_name IN ('reference_projects','compliance_certificates','manufacturer_tier','field_failure_record','data_freshness','verified_user_evidence')),
  weight REAL NOT NULL,
  contribution REAL NOT NULL,
  evidence_count INTEGER NOT NULL
);
CREATE INDEX idx_atlas_confidence_components_score ON atlas_confidence_components(score_id);
