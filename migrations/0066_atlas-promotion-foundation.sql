-- migrations/0066_atlas-promotion-foundation.sql
-- EBATT-315 Sprint 1: storage foundation for per-product Atlas->catalog promotion.
-- Additive only (CREATE TABLE + ADD COLUMN) - always safe on remote D1 (0043 lesson:
-- never rebuild tables with child FKs via the remote API; nothing here rebuilds).
-- Two conventions on purpose:
--   battery family  = STRICT + INTEGER epoch (matches 0003)
--   atlas overlays  = non-STRICT + TEXT ISO-8601 (matches 0049/0052)
-- NO FK REFERENCES on any atlas_* id (plain TEXT + index): FKs from earlier overlays
-- (0049/0052) already froze atlas_manufacturers against rebuilds - do not repeat (D-11).

ALTER TABLE batteries ADD COLUMN source_atlas_product_id TEXT;
ALTER TABLE batteries ADD COLUMN deactivated_at INTEGER;
CREATE INDEX idx_batteries_deactivated ON batteries(deactivated_at);
CREATE INDEX idx_batteries_source_atlas ON batteries(source_atlas_product_id);

ALTER TABLE atlas_products ADD COLUMN source_url TEXT;
ALTER TABLE atlas_products ADD COLUMN source_pdf_sha256 TEXT;

CREATE TABLE battery_documents (
  id TEXT PRIMARY KEY,
  manufacturer_id INTEGER NOT NULL,
  battery_id INTEGER,
  document_type TEXT NOT NULL CHECK (document_type IN ('datasheet','type_test_report','installation_manual','om_manual','msds','compliance_cert','warranty','brochure','other')),
  cert_standard TEXT,
  title TEXT,
  issuer TEXT,
  issued_date TEXT,
  expires_date TEXT,
  source_url TEXT NOT NULL,
  atlas_certificate_id TEXT,
  atlas_citation_id TEXT,
  r2_key TEXT,
  sha256 TEXT,
  size_bytes INTEGER,
  mime_type TEXT,
  tenant_id TEXT NOT NULL DEFAULT 'ebatt',
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (battery_id, sha256),
  UNIQUE (battery_id, source_url),
  FOREIGN KEY (manufacturer_id) REFERENCES manufacturers(id),
  FOREIGN KEY (battery_id) REFERENCES batteries(id) ON DELETE SET NULL
) STRICT;
CREATE INDEX idx_battdocs_battery ON battery_documents(battery_id);
CREATE INDEX idx_battdocs_manufacturer ON battery_documents(manufacturer_id);
CREATE INDEX idx_battdocs_type ON battery_documents(document_type);
-- SQLite UNIQUE treats NULLs as distinct, so manufacturer-level docs (battery_id IS
-- NULL) need partial unique indexes for INSERT OR IGNORE dedup to hold:
CREATE UNIQUE INDEX ux_battdocs_mfr_source_nullbatt ON battery_documents(manufacturer_id, source_url) WHERE battery_id IS NULL;
CREATE UNIQUE INDEX ux_battdocs_mfr_sha_nullbatt ON battery_documents(manufacturer_id, sha256) WHERE battery_id IS NULL AND sha256 IS NOT NULL;

CREATE TABLE atlas_product_curation (
  atlas_product_id TEXT PRIMARY KEY,
  cell_count INTEGER CHECK (cell_count IS NULL OR cell_count > 0),
  length_mm INTEGER CHECK (length_mm IS NULL OR length_mm > 0),
  width_mm INTEGER CHECK (width_mm IS NULL OR width_mm > 0),
  height_mm INTEGER CHECK (height_mm IS NULL OR height_mm > 0),
  weight_kg REAL CHECK (weight_kg IS NULL OR weight_kg > 0),
  design_life_years INTEGER CHECK (design_life_years IS NULL OR design_life_years > 0),
  product_range TEXT,
  corrected_nominal_voltage REAL CHECK (corrected_nominal_voltage IS NULL OR corrected_nominal_voltage > 0),
  corrected_capacity_ah REAL CHECK (corrected_capacity_ah IS NULL OR corrected_capacity_ah > 0),
  chemistry_mapped TEXT CHECK (chemistry_mapped IS NULL OR chemistry_mapped IN ('VRLA','LiFePO4','NiCd','VLA')),
  chemistry_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (chemistry_confirmed IN (0,1)),
  notes TEXT,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE atlas_product_discharge_rates (
  atlas_product_id TEXT NOT NULL,
  end_voltage_vpc REAL NOT NULL,
  duration_minutes INTEGER NOT NULL,
  amps REAL NOT NULL,
  entered_by TEXT NOT NULL,
  entered_at TEXT NOT NULL,
  PRIMARY KEY (atlas_product_id, end_voltage_vpc, duration_minutes)
);

CREATE TABLE atlas_promotions (
  id TEXT PRIMARY KEY,
  atlas_product_id TEXT NOT NULL,
  atlas_manufacturer_id TEXT NOT NULL,
  battery_id INTEGER,
  promoted_by TEXT NOT NULL,
  promoted_by_email TEXT NOT NULL,
  promoted_at TEXT NOT NULL,
  chemistry_mapped TEXT NOT NULL,
  discharge_rows_copied INTEGER NOT NULL DEFAULT 0,
  documents_mirrored INTEGER NOT NULL DEFAULT 0,
  documents_linked INTEGER NOT NULL DEFAULT 0,
  stage_flip_result TEXT,
  prior_values_json TEXT,
  notes TEXT
);
CREATE INDEX idx_atlas_promotions_product ON atlas_promotions(atlas_product_id);
CREATE INDEX idx_atlas_promotions_battery ON atlas_promotions(battery_id);
CREATE INDEX idx_atlas_promotions_mfr ON atlas_promotions(atlas_manufacturer_id);
