-- Migration 0130: lithium module catalogue store (EBATT-940 Sprint 1, LFP_CAT_STORE / N5 store).
-- Additive only: 19 ADD COLUMNs on batteries, one CREATE TABLE battery_module_tables, one lookup
-- index and the batteries_lithium_module_lapse trigger. No DROP, no table rebuild, no row write:
-- every existing battery keeps NULL in all 19 columns, and no default is stored (FX-6, OD-55 a).
-- The 19 columns are deliberately NOT added to the ADR-062 descriptor (SPEC Decision 2.3.4):
-- extending it would recreate the 0103 lapse trigger, widen src/lib/datasheet-compare/fields.ts and
-- move the 15-column pin. Instead this dedicated trigger lapses a standing review exactly as 0103
-- does for its 15 attested columns, so a "verified" badge never silently covers a new lithium value.
-- A cycle-life figure is stored with its whole basis (cycles, rate, temperature, depth, end SoH) or
-- not at all (validator, Sprint 2); a printed "N/A" is an absent row, never zero.
-- migrations/ is a frozen path: the deploy gate parks; the operator takes a D1 Time Travel bookmark
-- before approving. Rollback by Time Travel; there is no down migration.
-- 0103's batteries_review_lapse and this trigger cannot fire each other: the lithium writer changes
-- only the 19 columns plus updated_at, and this trigger's inner update changes only review state.

-- The 19 nullable columns, in the SPEC §6 order Sprint 2's LITHIUM_MODULE_COLUMNS must copy.
ALTER TABLE batteries ADD COLUMN cells_in_series INTEGER;
ALTER TABLE batteries ADD COLUMN module_low_voltage_disconnect_v REAL;
ALTER TABLE batteries ADD COLUMN charge_voltage_v REAL;
ALTER TABLE batteries ADD COLUMN bms_discharge_cutoff_a REAL;
ALTER TABLE batteries ADD COLUMN short_time_peak_w REAL;
ALTER TABLE batteries ADD COLUMN short_time_peak_w_seconds INTEGER;
ALTER TABLE batteries ADD COLUMN short_time_peak_a REAL;
ALTER TABLE batteries ADD COLUMN short_time_peak_a_seconds INTEGER;
ALTER TABLE batteries ADD COLUMN charge_current_limit_a REAL;
ALTER TABLE batteries ADD COLUMN charge_temp_min_c REAL;
ALTER TABLE batteries ADD COLUMN charge_temp_max_c REAL;
ALTER TABLE batteries ADD COLUMN discharge_temp_min_c REAL;
ALTER TABLE batteries ADD COLUMN discharge_temp_max_c REAL;
ALTER TABLE batteries ADD COLUMN cycle_life_cycles INTEGER;
ALTER TABLE batteries ADD COLUMN cycle_life_rate_c REAL;
ALTER TABLE batteries ADD COLUMN cycle_life_temp_c REAL;
ALTER TABLE batteries ADD COLUMN cycle_life_depth_pct REAL;
ALTER TABLE batteries ADD COLUMN cycle_life_end_soh_pct REAL;
ALTER TABLE batteries ADD COLUMN calendar_life_years REAL;

-- The printed module tables. `value` is unit-by-kind (CC = A, CP = W, energy = Wh); nothing guesses
-- a unit from magnitude, and a printed "N/A" cell is an absent row. One printed series is the six
-- columns below; the FK cascade keeps a battery's rows tied to it.
CREATE TABLE battery_module_tables (
  battery_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('CC', 'CP', 'energy')),
  end_voltage_v REAL NOT NULL,
  duration_minutes INTEGER NOT NULL,
  value REAL NOT NULL,
  temperature_c REAL NOT NULL,
  life_basis TEXT NOT NULL CHECK (life_basis IN ('BOL', 'EOL')),
  PRIMARY KEY (battery_id, kind, end_voltage_v, duration_minutes, temperature_c, life_basis),
  FOREIGN KEY (battery_id) REFERENCES batteries(id) ON DELETE CASCADE,
  CHECK (duration_minutes > 0),
  CHECK (end_voltage_v > 0),
  CHECK (value > 0)
) STRICT;

CREATE INDEX idx_battery_module_tables_lookup
  ON battery_module_tables(battery_id, kind, temperature_c, life_basis);

-- DV-2 for the lithium store: a change to any of the 19 values on a row that is not unreviewed ->
-- lapse record, row and product back to unreviewed, last_review_id = the lapse record. The body is
-- 0103's (migrations/0103_battery-review-status.sql:48-69); 0102's insert guard accepts a lapse with
-- no reviewer. `updated_at` is deliberately absent from the column list: an idle touch must not lapse.
CREATE TRIGGER batteries_lithium_module_lapse
AFTER UPDATE OF cells_in_series, module_low_voltage_disconnect_v, charge_voltage_v,
  bms_discharge_cutoff_a, short_time_peak_w, short_time_peak_w_seconds,
  short_time_peak_a, short_time_peak_a_seconds, charge_current_limit_a,
  charge_temp_min_c, charge_temp_max_c, discharge_temp_min_c, discharge_temp_max_c,
  cycle_life_cycles, cycle_life_rate_c, cycle_life_temp_c, cycle_life_depth_pct,
  cycle_life_end_soh_pct, calendar_life_years
ON batteries
WHEN NEW.review_status IS NOT 'unreviewed' AND (
     NEW.cells_in_series IS NOT OLD.cells_in_series
  OR NEW.module_low_voltage_disconnect_v IS NOT OLD.module_low_voltage_disconnect_v
  OR NEW.charge_voltage_v IS NOT OLD.charge_voltage_v
  OR NEW.bms_discharge_cutoff_a IS NOT OLD.bms_discharge_cutoff_a
  OR NEW.short_time_peak_w IS NOT OLD.short_time_peak_w
  OR NEW.short_time_peak_w_seconds IS NOT OLD.short_time_peak_w_seconds
  OR NEW.short_time_peak_a IS NOT OLD.short_time_peak_a
  OR NEW.short_time_peak_a_seconds IS NOT OLD.short_time_peak_a_seconds
  OR NEW.charge_current_limit_a IS NOT OLD.charge_current_limit_a
  OR NEW.charge_temp_min_c IS NOT OLD.charge_temp_min_c
  OR NEW.charge_temp_max_c IS NOT OLD.charge_temp_max_c
  OR NEW.discharge_temp_min_c IS NOT OLD.discharge_temp_min_c
  OR NEW.discharge_temp_max_c IS NOT OLD.discharge_temp_max_c
  OR NEW.cycle_life_cycles IS NOT OLD.cycle_life_cycles
  OR NEW.cycle_life_rate_c IS NOT OLD.cycle_life_rate_c
  OR NEW.cycle_life_temp_c IS NOT OLD.cycle_life_temp_c
  OR NEW.cycle_life_depth_pct IS NOT OLD.cycle_life_depth_pct
  OR NEW.cycle_life_end_soh_pct IS NOT OLD.cycle_life_end_soh_pct
  OR NEW.calendar_life_years IS NOT OLD.calendar_life_years)
BEGIN
  INSERT INTO catalogue_reviews (spec_table, spec_id, action, status_before, status_after, note)
  VALUES ('batteries', CAST(NEW.id AS TEXT), 'lapse', NEW.review_status, 'unreviewed',
          'A lithium module datasheet value changed; the review lapsed (DV-2).');
  UPDATE batteries SET review_status = 'unreviewed',
    last_review_id = (SELECT MAX(r.id) FROM catalogue_reviews r
                      WHERE r.spec_table = 'batteries' AND r.spec_id = CAST(NEW.id AS TEXT))
  WHERE id = NEW.id;
  UPDATE products SET review_status = 'unreviewed', updated_at = datetime('now')
  WHERE spec_table = 'batteries' AND spec_id = CAST(NEW.id AS TEXT);
END;
