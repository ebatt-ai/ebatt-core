-- Migration 0063: dc_systems vendor catalog (EBATT-304 Sprint 1)
-- Mirrors Django battery_calculator System (models.py L23-47) + FR-402
-- data-quality gate columns (PRD §6/§9/§10; 0061 review_status precedent).
-- No CHECKs (0017/0061 pattern - Zod boundary enforces vocabularies).
-- origin_lat_lng stays a combined TEXT field (Django CharField(40) parity;
-- parsed to numbers at the row->engine boundary, dc-system-types.ts L55-58).
CREATE TABLE dc_systems (
  id INTEGER PRIMARY KEY,
  battery_voltage INTEGER NOT NULL,
  charger_amps INTEGER NOT NULL,
  battery_capacity_amp_hours INTEGER NOT NULL,
  charger_enclosure_height_mm INTEGER NOT NULL,
  charger_enclosure_width_mm INTEGER NOT NULL,
  charger_enclosure_depth_mm INTEGER NOT NULL,
  charger_enclosure_description TEXT NOT NULL,
  battery_enclosure_height_mm INTEGER NOT NULL,
  battery_enclosure_width_mm INTEGER NOT NULL,
  battery_enclosure_depth_mm INTEGER NOT NULL,
  battery_enclosure_description TEXT NOT NULL,
  charger_input_supply INTEGER NOT NULL,
  charger_input_mcb_poles_count INTEGER NOT NULL,
  charger_input_mcb_poles_rating INTEGER NOT NULL,
  vendor_description TEXT NOT NULL,
  country_of_origin TEXT NOT NULL,
  origin_lat_lng TEXT NOT NULL,
  total_price REAL NOT NULL,
  currency_type TEXT NOT NULL,
  review_status TEXT NOT NULL DEFAULT 'unreviewed',
  data_vintage TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_dc_systems_voltage ON dc_systems(battery_voltage);
