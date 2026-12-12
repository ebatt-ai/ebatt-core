-- Migration 0103: batteries join the catalogue review guard (EBATT-715, mt-dv MT_DV_S6).
-- OD-36, 02 I8, DV-2 (a review lapses when an attested value changes), DV-3 (stated rating basis),
-- DV-6 (no rise without a fresh operator review record). ADR-062 describes the mechanism.
-- Additive: five ADD COLUMNs, three new triggers, the two products guards dropped and re-created
-- with a batteries branch, and the battery product statement replayed so every battery product
-- states its row's new value ('unreviewed'). No row is raised; no rating basis is invented.
-- batteries.id is INTEGER and catalogue_reviews.spec_id / products.spec_id are TEXT: every
-- comparison casts. batteries_review_lapse's column list is pinned to
-- src/lib/catalogue-review/descriptors/batteries.ts by descriptor-drift.test.ts.
-- The discharge table is attested as a set; its writers lapse through
-- src/lib/catalogue-review/lapse.ts (a trigger cannot compare a whole table).
-- migrations/ is a frozen path: the deploy gate parks; the operator runs the read-only counts of
-- SPEC §9 and takes a D1 Time Travel bookmark before approving. Rollback by Time Travel.
-- The worker that copies b.review_status into battery products deploys with this migration.

ALTER TABLE batteries ADD COLUMN review_status TEXT NOT NULL DEFAULT 'unreviewed';
ALTER TABLE batteries ADD COLUMN last_review_id INTEGER;
ALTER TABLE batteries ADD COLUMN capacity_rate_hours REAL;
ALTER TABLE batteries ADD COLUMN end_cell_voltage REAL;
ALTER TABLE batteries ADD COLUMN capacity_ref_temp_c REAL;

-- (c) A status of verified or flagged is set, or its record changed, only together with this row's
-- newest record, which must be a review with that status_after. An old record cannot be replayed.
CREATE TRIGGER batteries_review_raise_guard
BEFORE UPDATE OF review_status, last_review_id ON batteries
WHEN NEW.review_status IN ('verified', 'flagged')
  AND (NEW.review_status IS NOT OLD.review_status OR NEW.last_review_id IS NOT OLD.last_review_id)
  AND NOT (NEW.last_review_id IS NOT OLD.last_review_id
    AND NEW.last_review_id IS NOT NULL
    AND NEW.last_review_id IS (SELECT MAX(r.id) FROM catalogue_reviews r
                               WHERE r.spec_table = 'batteries' AND r.spec_id = CAST(NEW.id AS TEXT))
    AND EXISTS (SELECT 1 FROM catalogue_reviews r WHERE r.id = NEW.last_review_id
                AND r.spec_table = 'batteries' AND r.spec_id = CAST(NEW.id AS TEXT)
                AND r.action = 'review' AND r.status_after = NEW.review_status))
BEGIN
  SELECT RAISE(ABORT, 'catalogue review: a raised review_status needs a fresh review record');
END;

-- (d) A new battery enters unreviewed with no record (every writer's INSERT takes the defaults).
CREATE TRIGGER batteries_review_insert_guard BEFORE INSERT ON batteries
WHEN NEW.review_status IS NOT 'unreviewed' OR NEW.last_review_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'catalogue review: a new catalogue row enters unreviewed');
END;

-- (e) DV-2: an attested nameplate or rating-basis value changes on a row that is not unreviewed ->
-- lapse record, row and product back to unreviewed, last_review_id = the lapse record.
CREATE TRIGGER batteries_review_lapse AFTER UPDATE ON batteries
WHEN NEW.review_status IS NOT 'unreviewed' AND (
     NEW.manufacturer_id IS NOT OLD.manufacturer_id OR NEW.model_name IS NOT OLD.model_name
  OR NEW.product_range IS NOT OLD.product_range OR NEW.chemistry IS NOT OLD.chemistry
  OR NEW.nominal_voltage IS NOT OLD.nominal_voltage OR NEW.cell_count IS NOT OLD.cell_count
  OR NEW.nominal_capacity_ah IS NOT OLD.nominal_capacity_ah OR NEW.weight_kg IS NOT OLD.weight_kg
  OR NEW.length_mm IS NOT OLD.length_mm OR NEW.width_mm IS NOT OLD.width_mm
  OR NEW.height_mm IS NOT OLD.height_mm OR NEW.design_life_years IS NOT OLD.design_life_years
  OR NEW.capacity_rate_hours IS NOT OLD.capacity_rate_hours
  OR NEW.end_cell_voltage IS NOT OLD.end_cell_voltage
  OR NEW.capacity_ref_temp_c IS NOT OLD.capacity_ref_temp_c)
BEGIN
  INSERT INTO catalogue_reviews (spec_table, spec_id, action, status_before, status_after, note)
  VALUES ('batteries', CAST(NEW.id AS TEXT), 'lapse', NEW.review_status, 'unreviewed',
          'An attested value changed; the review lapsed (DV-2).');
  UPDATE batteries SET review_status = 'unreviewed',
    last_review_id = (SELECT MAX(r.id) FROM catalogue_reviews r
                      WHERE r.spec_table = 'batteries' AND r.spec_id = CAST(NEW.id AS TEXT))
  WHERE id = NEW.id;
  UPDATE products SET review_status = 'unreviewed', updated_at = datetime('now')
  WHERE spec_table = 'batteries' AND spec_id = CAST(NEW.id AS TEXT);
END;

-- (f) re-created: a product holds exactly its source row's review_status, batteries included.
-- spec_table NULL (pending offer product) and any other value -> only NULL is allowed.
DROP TRIGGER products_review_status_insert_guard;
CREATE TRIGGER products_review_status_insert_guard BEFORE INSERT ON products
WHEN NEW.review_status IS NOT (CASE NEW.spec_table
  WHEN 'power_components' THEN (SELECT pc.review_status FROM power_components pc WHERE pc.id = NEW.spec_id)
  WHEN 'cabinets' THEN (SELECT c.review_status FROM cabinets c WHERE c.id = NEW.spec_id)
  WHEN 'dc_systems' THEN (SELECT d.review_status FROM dc_systems d WHERE d.id = CAST(NEW.spec_id AS INTEGER))
  WHEN 'batteries' THEN (SELECT b.review_status FROM batteries b WHERE b.id = CAST(NEW.spec_id AS INTEGER))
  END)
BEGIN
  SELECT RAISE(ABORT, 'catalogue review: a product review_status must equal its source row');
END;
DROP TRIGGER products_review_status_update_guard;
CREATE TRIGGER products_review_status_update_guard
BEFORE UPDATE OF review_status, spec_table, spec_id ON products
WHEN (NEW.review_status IS NOT OLD.review_status OR NEW.spec_table IS NOT OLD.spec_table
      OR NEW.spec_id IS NOT OLD.spec_id)
  AND NEW.review_status IS NOT (CASE NEW.spec_table
  WHEN 'power_components' THEN (SELECT pc.review_status FROM power_components pc WHERE pc.id = NEW.spec_id)
  WHEN 'cabinets' THEN (SELECT c.review_status FROM cabinets c WHERE c.id = NEW.spec_id)
  WHEN 'dc_systems' THEN (SELECT d.review_status FROM dc_systems d WHERE d.id = CAST(NEW.spec_id AS INTEGER))
  WHEN 'batteries' THEN (SELECT b.review_status FROM batteries b WHERE b.id = CAST(NEW.spec_id AS INTEGER))
  END)
BEGIN
  SELECT RAISE(ABORT, 'catalogue review: a product review_status must equal its source row');
END;

-- BEGIN battery-product-review-status (0097's brand and battery product statements with
-- review_status copied from the row. Replayed by scripts/verify-product-registry.ts in place of
-- 0097's battery statement; src/__tests__/products/registry-writer.test.ts pins
-- brandsFromManufacturersSql("true") and productsFromBatteriesSql("true") to this text.)
-- Every battery product goes NULL -> 'unreviewed', stating the new column's value (not a raise
-- under I8); a battery written since 0097 by an unwired writer gains its brand and product.
INSERT INTO brands (id, name, manufacturer_id)
SELECT 'brd_' || m.id, m.name, m.id FROM manufacturers m WHERE true
ON CONFLICT DO NOTHING;

INSERT INTO products (id, brand_id, model_number, model_number_norm, category, name, spec_table, spec_id, visibility, owner_org_id, trust_tier, review_status, data_vintage, source_citation)
SELECT 'prd_bat_' || b.id, 'brd_' || b.manufacturer_id, b.model_name,
  lower(replace(replace(replace(replace(replace(trim(b.model_name), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')),
  'battery', b.model_name, 'batteries', CAST(b.id AS TEXT),
  CASE WHEN b.tenant_id = 'ebatt' THEN 'public' ELSE 'org_private' END,
  CASE WHEN b.tenant_id = 'ebatt' THEN NULL ELSE t.owner_org_id END,
  'T1', b.review_status, NULL, NULL
FROM batteries b LEFT JOIN tenants t ON t.id = b.tenant_id
WHERE true
ON CONFLICT (spec_table, spec_id) DO UPDATE SET brand_id = excluded.brand_id, model_number = excluded.model_number, model_number_norm = excluded.model_number_norm, category = excluded.category, name = excluded.name, visibility = excluded.visibility, owner_org_id = excluded.owner_org_id, review_status = excluded.review_status, data_vintage = excluded.data_vintage, source_citation = excluded.source_citation, updated_at = datetime('now');
-- END battery-product-review-status
