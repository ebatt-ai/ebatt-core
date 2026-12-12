-- Migration 0104: stable dc_systems ids (EBATT-717, MT_DV_S7; DV-11; issue #1969).
-- Every operator-custodian row gets a system_code, so the custodian import can diff on it
-- (ADR-054 rule 2 as amended by EBATT-717) instead of deleting and re-inserting. Additive only:
-- one UPDATE and the replayed product statements. No DROP, no rebuild, no CHECK (0063:4 house
-- rule) and no AUTOINCREMENT (it needs a table rebuild; superseded_by is a self-reference, 0090:13).
-- The code embeds the id, so it is unique under idx_dc_systems_publisher_code_version (0090:42-43).
-- review_status, data_vintage, status and version are untouched. The UPDATE fires
-- dc_systems_row_version (0092): every backfilled row's row_version rises by one.
UPDATE dc_systems SET system_code = 'EBATT-DCSC-' || id
WHERE publisher_org_id = 'org_ebatt' AND system_code IS NULL;

-- BEGIN dc-systems-product-registry (0097's brand and dc_systems product statements, verbatim.
-- src/__tests__/products/registry-writer.test.ts pins brandsFromManufacturersSql("true") and
-- productsFromDcSystemsSql("true") to this text.) On every existing dc_systems product it sets
-- model_number and model_number_norm from NULL to the row's code and refreshes updated_at; no
-- other column changes. A row with no product (none expected in production) gains one; the brand
-- statement is a no-op unless a manufacturer was added after 0103.
INSERT INTO brands (id, name, manufacturer_id)
SELECT 'brd_' || m.id, m.name, m.id FROM manufacturers m WHERE true
ON CONFLICT DO NOTHING;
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
-- END dc-systems-product-registry
