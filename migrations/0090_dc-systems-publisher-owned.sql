-- Migration 0090: publisher-owned, versioned DC standard systems (EBATT-670, MT-C1-S1).
-- 08-STANDARD-SYSTEM-CATALOGUES §3.1, ADR-054 rules 2-4, OD-15, OD-22.
-- Additive only: 14 ADD COLUMNs, one INSERT OR IGNORE, one UPDATE, two indexes.
-- No DROP, no table rebuild (0043 lesson), no CHECK (0063:4 house rule; vocabularies
-- live in src/lib/dc-systems/types.ts DC_SYSTEM_STATUSES). REFERENCES columns default
-- NULL (SQLite refuses a non-NULL default on an FK column; precedent 0086:46-47).
ALTER TABLE dc_systems ADD COLUMN publisher_org_id TEXT REFERENCES organisations(id);
ALTER TABLE dc_systems ADD COLUMN manufacturer_id INTEGER REFERENCES manufacturers(id);
ALTER TABLE dc_systems ADD COLUMN system_code TEXT;          -- publisher SKU; NULL on custodian rows
ALTER TABLE dc_systems ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE dc_systems ADD COLUMN status TEXT NOT NULL DEFAULT 'draft';
ALTER TABLE dc_systems ADD COLUMN published_at TEXT;
ALTER TABLE dc_systems ADD COLUMN superseded_by INTEGER REFERENCES dc_systems(id);
ALTER TABLE dc_systems ADD COLUMN weight_kg REAL;
ALTER TABLE dc_systems ADD COLUMN heat_output_w REAL;           -- vendor-stated, rated load
ALTER TABLE dc_systems ADD COLUMN battery_chemistry TEXT;
ALTER TABLE dc_systems ADD COLUMN battery_model TEXT;
ALTER TABLE dc_systems ADD COLUMN charger_model TEXT;
ALTER TABLE dc_systems ADD COLUMN market_countries TEXT;        -- JSON array of ISO alpha-2; NULL = not stated
-- price_minor is in currency_type's minor units (08 §3.1's "currency" = currency_type).
ALTER TABLE dc_systems ADD COLUMN price_minor INTEGER;          -- minor units of currency_type (ADR-052)

-- Eaton brand: no earlier migration inserts it. name is UNIQUE (0003:10), so this is a
-- no-op when production already holds an Eaton row (that row's vendor_type is left as is).
INSERT OR IGNORE INTO manufacturers (name, vendor_type) VALUES ('Eaton', 'dc_system');

-- BEGIN custodian-backfill (also replayed by scripts/verify-dsc-c1-owned-rows.ts after 0064)
-- Every un-owned row becomes a published v1 operator-custodian row. review_status and
-- data_vintage are not touched (OD-15, OD-22). Brand = exact vendor_description match.
UPDATE dc_systems SET
  publisher_org_id = 'org_ebatt',
  status = 'published',
  version = 1,
  published_at = created_at,
  manufacturer_id = (SELECT m.id FROM manufacturers m WHERE m.name = dc_systems.vendor_description),
  price_minor = CAST(ROUND(total_price * 100) AS INTEGER)
WHERE publisher_org_id IS NULL;
-- END custodian-backfill

-- Recommend reads (status, battery_voltage); S2's upsert key, one row per version.
CREATE INDEX idx_dc_systems_status_voltage ON dc_systems(status, battery_voltage);
CREATE UNIQUE INDEX idx_dc_systems_publisher_code_version
  ON dc_systems(publisher_org_id, system_code, version) WHERE system_code IS NOT NULL;
