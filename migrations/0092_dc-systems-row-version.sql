-- Migration 0092: dc_systems row fingerprint (EBATT-676, MT_C1_S2B).
-- Closes EBATT-671 drift 3 (src/lib/dc-systems/review-queue.ts): the review batch checks each
-- listed (id, row_version) pair inside the same D1 transaction as its UPDATE.
-- Additive only: one ADD COLUMN (backfill is the DEFAULT) and one trigger. No CHECK (0063 house rule).
ALTER TABLE dc_systems ADD COLUMN row_version INTEGER NOT NULL DEFAULT 1;

-- Bumps row_version once per UPDATE that changes any column other than id and row_version.
-- IS NOT compares NULL as a value: NULL -> x and x -> NULL bump, NULL -> NULL does not.
-- The row_version equality in WHEN stops the trigger's own UPDATE firing it again, with or
-- without recursive_triggers. A later ADD COLUMN on dc_systems must DROP and re-CREATE this
-- trigger with the new column in the list.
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
)
BEGIN
  UPDATE dc_systems SET row_version = OLD.row_version + 1 WHERE id = NEW.id;
END;
