-- migrations/0045_atlas-kb-manufacturers-products.sql
-- EBATT-236 Sprint 1: Atlas KB foundation tables (FK tier 0-1).
--
-- atlas_manufacturers (PRD §6.2, §6.10a) and atlas_products (PRD §6.10c).
-- Columns/types/PK/constraints mirror docs/atlas/SCHEMA-d1.md §2 exactly;
-- table names gain the atlas_ prefix (spec §2 rationale: a bare
-- `manufacturers` table already exists from 0003_battery-tables.sql — a
-- different entity — so the KB registry uses the atlas_ prefix).
--
-- Booleans are INTEGER NOT NULL DEFAULT 0 CHECK (col IN (0,1)).
-- atlas_products declares its FK -> atlas_manufacturers at CREATE TABLE time
-- (parent created first in this same migration). No foreign-key pragma
-- toggling (D1 remote API ignores it; FK is enforced by D1 default at apply).

CREATE TABLE atlas_manufacturers (
  manufacturer_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  country TEXT,
  region TEXT,
  web_url TEXT,
  crm_doctype_name TEXT,
  crm_stage TEXT NOT NULL,
  atlas_stage TEXT NOT NULL,
  source_balance_satisfied INTEGER NOT NULL DEFAULT 0 CHECK (source_balance_satisfied IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_atlas_manufacturers_stage ON atlas_manufacturers(crm_stage, atlas_stage);
CREATE INDEX idx_atlas_manufacturers_region ON atlas_manufacturers(region);
CREATE INDEX idx_atlas_manufacturers_name ON atlas_manufacturers(name);

CREATE TABLE atlas_products (
  product_id TEXT PRIMARY KEY,
  manufacturer_id TEXT NOT NULL REFERENCES atlas_manufacturers(manufacturer_id),
  chemistry TEXT NOT NULL CHECK (chemistry IN ('lead_acid','vrla','lifepo4','nmc','lto','sodium_ion','nickel_cadmium','flow_vanadium','flow_iron','other')),
  application_type TEXT NOT NULL CHECK (application_type IN ('telecom_dc','data_centre_ups','substation_backup','off_grid','solar_storage_hybrid','building_backup')),
  model_number TEXT NOT NULL,
  voltage_nominal REAL,
  capacity_ah REAL,
  form_factor TEXT CHECK (form_factor IN ('cell','block','module','cabinet','rack')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_atlas_products_manufacturer ON atlas_products(manufacturer_id);
CREATE INDEX idx_atlas_products_chem_app ON atlas_products(chemistry, application_type);
CREATE INDEX idx_atlas_products_model ON atlas_products(model_number);
