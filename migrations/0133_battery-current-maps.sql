-- Migration 0133: current limit by temperature and state of charge (EBATT-965 Sprint 1, CURMAP_GRID / F6).
-- Additive only: one STRICT table with a FK cascade. No DROP, no rebuild, no row write, no default.
-- One row is one printed cell of a module's current map; a cell the datasheet does not print is an
-- absent row, never zero (OD-55 a / FX-6). The short-time pair is stored whole or not at all.
-- migrations/ is a frozen path: the deploy gate parks; the operator takes a D1 Time Travel bookmark
-- before approving. Rollback by Time Travel; there is no down migration.
CREATE TABLE battery_current_maps (
  battery_id INTEGER NOT NULL,
  temperature_c REAL NOT NULL,
  state_of_charge_pct REAL NOT NULL,
  continuous_a REAL NOT NULL,
  short_time_a REAL,
  short_time_seconds INTEGER,
  PRIMARY KEY (battery_id, temperature_c, state_of_charge_pct),
  FOREIGN KEY (battery_id) REFERENCES batteries(id) ON DELETE CASCADE,
  CHECK (temperature_c BETWEEN -60 AND 100),
  CHECK (state_of_charge_pct BETWEEN 0 AND 100),
  CHECK (continuous_a > 0),
  CHECK (short_time_a IS NULL OR short_time_a > 0),
  CHECK (short_time_seconds IS NULL OR short_time_seconds > 0),
  CHECK ((short_time_a IS NULL) = (short_time_seconds IS NULL))
) STRICT;
