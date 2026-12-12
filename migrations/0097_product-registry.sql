-- Migration 0097: brands, product registry, product documents (EBATT-687, MT-P2-S1).
-- ADR-046 decisions 1, 2, 5; OD-21 (registry over the typed spec tables, no EAV); OD-22 (operator
-- custodian; existing rows are T1 with review_status verbatim); plan mt-p2 rev 1 D3, D4, D5.
-- Additive only: three CREATE TABLEs, indexes, INSERT ... SELECT backfills. No DROP, no ALTER of an
-- existing table, no rebuild (0043 lesson), no CHECK (0081:4): src/lib/products/types.ts owns
-- PRODUCT_CATEGORIES, PRODUCT_VISIBILITIES, TRUST_TIERS, BRAND_STATUSES and SPEC_TABLES.
-- REFERENCES columns default NULL (0090:5-6 precedent).

CREATE TABLE brands (
  id TEXT PRIMARY KEY,                                  -- 'brd_' || manufacturers.id when backfilled
  name TEXT NOT NULL,
  manufacturer_id INTEGER UNIQUE REFERENCES manufacturers(id),
  publisher_org_id TEXT REFERENCES organisations(id),   -- NULL = operator custodian until claimed (OD-22)
  status TEXT NOT NULL DEFAULT 'custodian',             -- BRAND_STATUSES: custodian | claimed
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- D4: one product per typed row. brand_id, model_number and the spec pointer are nullable on
-- purpose (cabinets have no brand or model; MT-P2-S3 pending products have no typed row).
-- UNIQUE treats NULLs as distinct, so two pointer-less products coexist.
CREATE TABLE products (
  id TEXT PRIMARY KEY,
  brand_id TEXT REFERENCES brands(id),
  model_number TEXT,
  model_number_norm TEXT,                               -- src/lib/products/registry-writer.ts normalisedSql
  category TEXT NOT NULL,                               -- PRODUCT_CATEGORIES
  name TEXT NOT NULL,
  spec_table TEXT,                                      -- SPEC_TABLES
  spec_id TEXT,                                         -- CAST(id AS TEXT) for INTEGER-keyed tables
  visibility TEXT NOT NULL,                             -- PRODUCT_VISIBILITIES: public | org_private
  owner_org_id TEXT REFERENCES organisations(id),       -- set for org_private; NULL when the owner is unknown
  trust_tier TEXT NOT NULL,                             -- TRUST_TIERS; rises only by a named action (02 I8)
  review_status TEXT,                                   -- verbatim from the source; NULL where it has none (D3)
  data_vintage TEXT,                                    -- verbatim; NULL where the source has none (D3)
  source_citation TEXT,                                 -- verbatim; NULL where the source has none
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (spec_table, spec_id)
);
CREATE INDEX idx_products_brand_model ON products(brand_id, model_number_norm);
CREATE INDEX idx_products_category_visibility ON products(category, visibility);
CREATE INDEX idx_products_owner ON products(owner_org_id);

CREATE TABLE product_documents (
  id TEXT PRIMARY KEY,
  product_id TEXT REFERENCES products(id),              -- NULL = brand-level document
  brand_id TEXT REFERENCES brands(id),
  document_type TEXT NOT NULL,
  cert_standard TEXT, title TEXT, issuer TEXT, issued_date TEXT, expires_date TEXT,
  source_url TEXT NOT NULL,
  atlas_certificate_id TEXT, atlas_citation_id TEXT,
  r2_key TEXT, sha256 TEXT, size_bytes INTEGER, mime_type TEXT,
  visibility TEXT NOT NULL,
  owner_org_id TEXT REFERENCES organisations(id),
  source_table TEXT,                                    -- 'battery_documents' for mirrored rows
  source_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (source_table, source_id)
);
CREATE INDEX idx_product_documents_product ON product_documents(product_id);

-- BEGIN product-registry-backfill (replayed by scripts/verify-product-registry.ts after seeding;
-- src/lib/products/registry-writer.ts builds the same statements with a narrower WHERE, pinned by
-- src/__tests__/products/registry-writer.test.ts). Order matters: brands, then products, then documents.
INSERT INTO brands (id, name, manufacturer_id)
SELECT 'brd_' || m.id, m.name, m.id FROM manufacturers m WHERE true
ON CONFLICT DO NOTHING;

INSERT INTO products (id, brand_id, model_number, model_number_norm, category, name, spec_table, spec_id, visibility, owner_org_id, trust_tier, review_status, data_vintage, source_citation)
SELECT 'prd_bat_' || b.id, 'brd_' || b.manufacturer_id, b.model_name,
  lower(replace(replace(replace(replace(replace(trim(b.model_name), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')),
  'battery', b.model_name, 'batteries', CAST(b.id AS TEXT),
  CASE WHEN b.tenant_id = 'ebatt' THEN 'public' ELSE 'org_private' END,
  CASE WHEN b.tenant_id = 'ebatt' THEN NULL ELSE t.owner_org_id END,
  'T1', NULL, NULL, NULL
FROM batteries b LEFT JOIN tenants t ON t.id = b.tenant_id
WHERE true
ON CONFLICT (spec_table, spec_id) DO UPDATE SET brand_id = excluded.brand_id, model_number = excluded.model_number, model_number_norm = excluded.model_number_norm, category = excluded.category, name = excluded.name, visibility = excluded.visibility, owner_org_id = excluded.owner_org_id, review_status = excluded.review_status, data_vintage = excluded.data_vintage, source_citation = excluded.source_citation, updated_at = datetime('now');

INSERT INTO products (id, brand_id, model_number, model_number_norm, category, name, spec_table, spec_id, visibility, owner_org_id, trust_tier, review_status, data_vintage, source_citation)
SELECT 'prd_pc_' || pc.id, 'brd_' || pc.manufacturer_id, pc.model_number,
  lower(replace(replace(replace(replace(replace(trim(pc.model_number), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')),
  pc.component_type, pc.name, 'power_components', pc.id,
  CASE WHEN pc.tenant_id IS NULL THEN 'public' ELSE 'org_private' END,
  CASE WHEN pc.tenant_id IS NULL THEN NULL ELSE t.owner_org_id END,
  'T1', pc.review_status, pc.data_vintage, pc.source_citation
FROM power_components pc LEFT JOIN tenants t ON t.id = pc.tenant_id
WHERE true
ON CONFLICT (spec_table, spec_id) DO UPDATE SET brand_id = excluded.brand_id, model_number = excluded.model_number, model_number_norm = excluded.model_number_norm, category = excluded.category, name = excluded.name, visibility = excluded.visibility, owner_org_id = excluded.owner_org_id, review_status = excluded.review_status, data_vintage = excluded.data_vintage, source_citation = excluded.source_citation, updated_at = datetime('now');

INSERT INTO products (id, brand_id, model_number, model_number_norm, category, name, spec_table, spec_id, visibility, owner_org_id, trust_tier, review_status, data_vintage, source_citation)
SELECT 'prd_cab_' || c.id, NULL, NULL, NULL, 'cabinet', c.name, 'cabinets', c.id,
  'public', NULL, 'T1', c.review_status, NULL, NULL
FROM cabinets c
WHERE true
ON CONFLICT (spec_table, spec_id) DO UPDATE SET brand_id = excluded.brand_id, model_number = excluded.model_number, model_number_norm = excluded.model_number_norm, category = excluded.category, name = excluded.name, visibility = excluded.visibility, owner_org_id = excluded.owner_org_id, review_status = excluded.review_status, data_vintage = excluded.data_vintage, source_citation = excluded.source_citation, updated_at = datetime('now');

-- dc_systems: 'brd_' || NULL is NULL, so an unbranded row gets brand_id NULL. No runtime writer
-- builds this statement in EBATT-687 (§5 Known gaps).
INSERT INTO products (id, brand_id, model_number, model_number_norm, category, name, spec_table, spec_id, visibility, owner_org_id, trust_tier, review_status, data_vintage, source_citation)
SELECT 'prd_dcs_' || d.id, 'brd_' || d.manufacturer_id, d.system_code,
  lower(replace(replace(replace(replace(replace(trim(d.system_code), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')),
  'standard_system',
  d.vendor_description || ' ' || d.battery_voltage || ' V ' || d.charger_amps || ' A ' || d.battery_capacity_amp_hours || ' Ah',
  'dc_systems', CAST(d.id AS TEXT),
  CASE WHEN d.status = 'published' THEN 'public' ELSE 'org_private' END,
  CASE WHEN d.status = 'published' THEN NULL ELSE d.publisher_org_id END,
  'T1', d.review_status, d.data_vintage, NULL
FROM dc_systems d
WHERE true
ON CONFLICT (spec_table, spec_id) DO UPDATE SET brand_id = excluded.brand_id, model_number = excluded.model_number, model_number_norm = excluded.model_number_norm, category = excluded.category, name = excluded.name, visibility = excluded.visibility, owner_org_id = excluded.owner_org_id, review_status = excluded.review_status, data_vintage = excluded.data_vintage, source_citation = excluded.source_citation, updated_at = datetime('now');

INSERT INTO product_documents (id, product_id, brand_id, document_type, cert_standard, title, issuer, issued_date, expires_date, source_url, atlas_certificate_id, atlas_citation_id, r2_key, sha256, size_bytes, mime_type, visibility, owner_org_id, source_table, source_id)
SELECT 'pdoc_bd_' || bd.id, p.id, 'brd_' || bd.manufacturer_id, bd.document_type, bd.cert_standard, bd.title,
  bd.issuer, bd.issued_date, bd.expires_date, bd.source_url, bd.atlas_certificate_id, bd.atlas_citation_id,
  bd.r2_key, bd.sha256, bd.size_bytes, bd.mime_type,
  CASE WHEN p.id IS NOT NULL THEN p.visibility WHEN bd.tenant_id = 'ebatt' THEN 'public' ELSE 'org_private' END,
  CASE WHEN p.id IS NOT NULL THEN p.owner_org_id WHEN bd.tenant_id = 'ebatt' THEN NULL ELSE t.owner_org_id END,
  'battery_documents', bd.id
FROM battery_documents bd
LEFT JOIN products p ON p.spec_table = 'batteries' AND p.spec_id = CAST(bd.battery_id AS TEXT)
LEFT JOIN tenants t ON t.id = bd.tenant_id
WHERE true
ON CONFLICT (source_table, source_id) DO UPDATE SET product_id = excluded.product_id, visibility = excluded.visibility, owner_org_id = excluded.owner_org_id;
-- END product-registry-backfill
