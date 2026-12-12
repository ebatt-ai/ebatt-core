-- Migration 0079: power_components catalogue (EBATT-570 Sprint 1, DSC-P1-S1).
-- ADR-022: separate flat-column table (no cabinets extension, no EAV). PRD v2
-- §4.1 as amended by §0.4 A6: NetBox devicetype-library names u_height (0.5 U
-- steps), is_full_depth (0/1), airflow, weight + weight_unit.
-- mm dimensions are REAL: the committed CSV carries 41.5 / 44.4 / 482.5 and a
-- STRICT INTEGER column rejects them (spec D2).
-- No CHECKs (0063 house pattern): src/lib/components/schemas.ts enforces the
-- vocabularies and per-class rules at every write boundary.
-- tenant_id NULL = global. UNIQUE treats NULLs as distinct, so the partial
-- index dedupes global rows (spec D7; 0066 precedent). Additive only.
CREATE TABLE power_components (
  id TEXT PRIMARY KEY,
  component_type TEXT NOT NULL,
  sector TEXT NOT NULL DEFAULT 'dc_power',
  tenant_id TEXT,
  manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
  model_number TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  series TEXT,
  u_height REAL, is_full_depth INTEGER, airflow TEXT,
  slot_width_units INTEGER,
  height_mm REAL, width_mm REAL, depth_mm REAL,
  weight REAL, weight_unit TEXT,
  heat_load_w REAL,
  voltage_dc REAL, current_a REAL, power_w REAL,
  input_phase INTEGER,
  efficiency_pct REAL,
  module_slots INTEGER,
  accepts_module_series TEXT,
  indicative_price REAL, currency TEXT,
  source_citation TEXT NOT NULL,
  review_status TEXT NOT NULL DEFAULT 'unreviewed',
  data_vintage TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (manufacturer_id, model_number, tenant_id)
) STRICT;
CREATE UNIQUE INDEX ux_power_components_global_model ON power_components(manufacturer_id, model_number) WHERE tenant_id IS NULL;
CREATE INDEX idx_power_components_type ON power_components(component_type);
CREATE INDEX idx_power_components_sector ON power_components(sector);
CREATE INDEX idx_power_components_tenant ON power_components(tenant_id);
