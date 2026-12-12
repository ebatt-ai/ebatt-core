-- Migration 0105: rating basis columns on dc_systems; dc_systems joins the catalogue review guard
-- (EBATT-725, mt-dv MT_DV_S9). OD-39 (docs/multi-tenancy/06-OWNER-DECISIONS.md:116), DV-2, DV-3, DV-6.
-- Additive: four ADD COLUMNs, dc_systems_row_version dropped and re-created with the four new
-- columns (0092:9-11 requires it), three review triggers in the shape of 0102/0103. No row changes:
-- every existing row keeps NULL in the three basis columns (no source states the seed rows' basis,
-- docs/dc-systems/systems.csv:1) and no row is raised.
-- The products guards already compare a dc_systems product with dc_systems.review_status
-- (0102:178, re-created by 0103:78/:92); they are not re-created here.
-- dc_systems.id is INTEGER and catalogue_reviews.spec_id / products.spec_id are TEXT: every
-- comparison casts. dc_systems_review_lapse's column list is pinned to
-- src/lib/catalogue-review/descriptors/dc-systems.ts by descriptor-drift.test.ts (EBATT-725 sprint 4).
-- dc_systems then has two AFTER UPDATE triggers whose order SQLite does not define, so a lapsing
-- UPDATE raises row_version by one or by two.
-- migrations/ is a frozen path: the deploy gate parks; the operator runs the read-only counts of
-- SPEC §9 and takes a D1 Time Travel bookmark before approving. Rollback by Time Travel.

ALTER TABLE dc_systems ADD COLUMN capacity_rate_hours REAL;   -- hours of the Ah rating, e.g. 8, 10
ALTER TABLE dc_systems ADD COLUMN end_cell_voltage REAL;      -- V per cell the Ah figure is quoted to
ALTER TABLE dc_systems ADD COLUMN capacity_ref_temp_c REAL;   -- °C the Ah figure is quoted at
ALTER TABLE dc_systems ADD COLUMN last_review_id INTEGER;     -- newest catalogue_reviews id for the row

-- 0092's trigger with the four new columns appended (40 content columns: every column but id and
-- row_version). The row_version equality in WHEN still stops its own UPDATE re-firing it.
DROP TRIGGER dc_systems_row_version;
CREATE TRIGGER dc_systems_row_version AFTER UPDATE ON dc_systems
WHEN NEW.row_version = OLD.row_version AND (
     NEW.battery_voltage IS NOT OLD.battery_voltage
  OR NEW.charger_amps IS NOT OLD.charger_amps
  OR NEW.battery_capacity_amp_hours IS NOT OLD.battery_capacity_amp_hours
  OR NEW.charger_enclosure_height_mm IS NOT OLD.charger_enclosure_height_mm
  OR NEW.charger_enclosure_width_mm IS NOT OLD.charger_enclosure_width_mm
  OR NEW.charger_enclosure_depth_mm IS NOT OLD.charger_enclosure_depth_mm
  OR NEW.charger_enclosure_description IS NOT OLD.charger_enclosure_description
  OR NEW.battery_enclosure_height_mm IS NOT OLD.battery_enclosure_height_mm
  OR NEW.battery_enclosure_width_mm IS NOT OLD.battery_enclosure_width_mm
  OR NEW.battery_enclosure_depth_mm IS NOT OLD.battery_enclosure_depth_mm
  OR NEW.battery_enclosure_description IS NOT OLD.battery_enclosure_description
  OR NEW.charger_input_supply IS NOT OLD.charger_input_supply
  OR NEW.charger_input_mcb_poles_count IS NOT OLD.charger_input_mcb_poles_count
  OR NEW.charger_input_mcb_poles_rating IS NOT OLD.charger_input_mcb_poles_rating
  OR NEW.vendor_description IS NOT OLD.vendor_description
  OR NEW.country_of_origin IS NOT OLD.country_of_origin
  OR NEW.origin_lat_lng IS NOT OLD.origin_lat_lng
  OR NEW.total_price IS NOT OLD.total_price
  OR NEW.currency_type IS NOT OLD.currency_type
  OR NEW.review_status IS NOT OLD.review_status
  OR NEW.data_vintage IS NOT OLD.data_vintage
  OR NEW.created_at IS NOT OLD.created_at
  OR NEW.publisher_org_id IS NOT OLD.publisher_org_id
  OR NEW.manufacturer_id IS NOT OLD.manufacturer_id
  OR NEW.system_code IS NOT OLD.system_code
  OR NEW.version IS NOT OLD.version
  OR NEW.status IS NOT OLD.status
  OR NEW.published_at IS NOT OLD.published_at
  OR NEW.superseded_by IS NOT OLD.superseded_by
  OR NEW.weight_kg IS NOT OLD.weight_kg
  OR NEW.heat_output_w IS NOT OLD.heat_output_w
  OR NEW.battery_chemistry IS NOT OLD.battery_chemistry
  OR NEW.battery_model IS NOT OLD.battery_model
  OR NEW.charger_model IS NOT OLD.charger_model
  OR NEW.market_countries IS NOT OLD.market_countries
  OR NEW.price_minor IS NOT OLD.price_minor
  OR NEW.capacity_rate_hours IS NOT OLD.capacity_rate_hours
  OR NEW.end_cell_voltage IS NOT OLD.end_cell_voltage
  OR NEW.capacity_ref_temp_c IS NOT OLD.capacity_ref_temp_c
  OR NEW.last_review_id IS NOT OLD.last_review_id
)
BEGIN
  UPDATE dc_systems SET row_version = OLD.row_version + 1 WHERE id = NEW.id;
END;

-- (c) A status of verified or flagged is set, or its record changed, only together with this row's
-- newest record, which must be a review with that status_after. An old record cannot be replayed.
CREATE TRIGGER dc_systems_review_raise_guard
BEFORE UPDATE OF review_status, last_review_id ON dc_systems
WHEN NEW.review_status IN ('verified', 'flagged')
  AND (NEW.review_status IS NOT OLD.review_status OR NEW.last_review_id IS NOT OLD.last_review_id)
  AND NOT (NEW.last_review_id IS NOT OLD.last_review_id
    AND NEW.last_review_id IS NOT NULL
    AND NEW.last_review_id IS (SELECT MAX(r.id) FROM catalogue_reviews r
                               WHERE r.spec_table = 'dc_systems' AND r.spec_id = CAST(NEW.id AS TEXT))
    AND EXISTS (SELECT 1 FROM catalogue_reviews r WHERE r.id = NEW.last_review_id
                AND r.spec_table = 'dc_systems' AND r.spec_id = CAST(NEW.id AS TEXT)
                AND r.action = 'review' AND r.status_after = NEW.review_status))
BEGIN
  SELECT RAISE(ABORT, 'catalogue review: a raised review_status needs a fresh review record');
END;

-- (d) A new row enters unreviewed with no record. The custodian and publisher INSERTs bind
-- 'unreviewed' (custodian-queries.ts:69, publisher-queries.ts:97) and never name last_review_id.
CREATE TRIGGER dc_systems_review_insert_guard BEFORE INSERT ON dc_systems
WHEN NEW.review_status IS NOT 'unreviewed' OR NEW.last_review_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'catalogue review: a new catalogue row enters unreviewed');
END;

-- (e) DV-2: an attested value changes on a row that is not unreviewed -> lapse record, row and
-- product back to unreviewed, last_review_id = the lapse record. Not attested: vendor_description,
-- country_of_origin, origin_lat_lng, total_price, currency_type, price_minor, market_countries,
-- data_vintage, publisher_org_id, system_code, version, status, published_at, superseded_by,
-- created_at, row_version, review_status, last_review_id.
CREATE TRIGGER dc_systems_review_lapse AFTER UPDATE ON dc_systems
WHEN NEW.review_status IS NOT 'unreviewed' AND (
     NEW.manufacturer_id IS NOT OLD.manufacturer_id OR NEW.battery_voltage IS NOT OLD.battery_voltage
  OR NEW.charger_amps IS NOT OLD.charger_amps
  OR NEW.battery_capacity_amp_hours IS NOT OLD.battery_capacity_amp_hours
  OR NEW.charger_enclosure_height_mm IS NOT OLD.charger_enclosure_height_mm
  OR NEW.charger_enclosure_width_mm IS NOT OLD.charger_enclosure_width_mm
  OR NEW.charger_enclosure_depth_mm IS NOT OLD.charger_enclosure_depth_mm
  OR NEW.charger_enclosure_description IS NOT OLD.charger_enclosure_description
  OR NEW.battery_enclosure_height_mm IS NOT OLD.battery_enclosure_height_mm
  OR NEW.battery_enclosure_width_mm IS NOT OLD.battery_enclosure_width_mm
  OR NEW.battery_enclosure_depth_mm IS NOT OLD.battery_enclosure_depth_mm
  OR NEW.battery_enclosure_description IS NOT OLD.battery_enclosure_description
  OR NEW.charger_input_supply IS NOT OLD.charger_input_supply
  OR NEW.charger_input_mcb_poles_count IS NOT OLD.charger_input_mcb_poles_count
  OR NEW.charger_input_mcb_poles_rating IS NOT OLD.charger_input_mcb_poles_rating
  OR NEW.weight_kg IS NOT OLD.weight_kg OR NEW.heat_output_w IS NOT OLD.heat_output_w
  OR NEW.battery_chemistry IS NOT OLD.battery_chemistry OR NEW.battery_model IS NOT OLD.battery_model
  OR NEW.charger_model IS NOT OLD.charger_model
  OR NEW.capacity_rate_hours IS NOT OLD.capacity_rate_hours
  OR NEW.end_cell_voltage IS NOT OLD.end_cell_voltage
  OR NEW.capacity_ref_temp_c IS NOT OLD.capacity_ref_temp_c)
BEGIN
  INSERT INTO catalogue_reviews (spec_table, spec_id, action, status_before, status_after, note)
  VALUES ('dc_systems', CAST(NEW.id AS TEXT), 'lapse', NEW.review_status, 'unreviewed',
          'An attested value changed; the review lapsed (DV-2).');
  UPDATE dc_systems SET review_status = 'unreviewed',
    last_review_id = (SELECT MAX(r.id) FROM catalogue_reviews r
                      WHERE r.spec_table = 'dc_systems' AND r.spec_id = CAST(NEW.id AS TEXT))
  WHERE id = NEW.id;
  UPDATE products SET review_status = 'unreviewed', updated_at = datetime('now')
  WHERE spec_table = 'dc_systems' AND spec_id = CAST(NEW.id AS TEXT);
END;
