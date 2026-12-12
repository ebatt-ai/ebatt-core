-- Migration 0013: User Battery Data Upload (EBATT-048 Sprint 1)
-- 3 STRICT tables for user-scoped battery data from PDF datasheet extraction.

CREATE TABLE user_batteries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  source_extraction_id TEXT,
  manufacturer TEXT,
  model_name TEXT NOT NULL,
  product_range TEXT,
  chemistry TEXT NOT NULL,
  nominal_voltage REAL NOT NULL,
  cell_count INTEGER,
  nominal_capacity_ah REAL NOT NULL,
  weight_kg REAL,
  length_mm REAL,
  width_mm REAL,
  height_mm REAL,
  design_life_years INTEGER,
  datasheet_r2_key TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (user_id) REFERENCES users(id)
) STRICT;

CREATE INDEX idx_user_batteries_user ON user_batteries(user_id);

CREATE TABLE user_discharge_rates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_battery_id TEXT NOT NULL,
  end_voltage_vpc REAL NOT NULL,
  duration_minutes INTEGER NOT NULL,
  amps REAL NOT NULL,
  FOREIGN KEY (user_battery_id) REFERENCES user_batteries(id) ON DELETE CASCADE
) STRICT;

CREATE INDEX idx_user_discharge_rates_battery ON user_discharge_rates(user_battery_id);

CREATE TABLE user_datasheet_extractions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  r2_key TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending', 'extracting', 'review', 'confirmed', 'rejected', 'error')),
  extracted_data TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (user_id) REFERENCES users(id)
) STRICT;

CREATE INDEX idx_user_extractions_user ON user_datasheet_extractions(user_id);
CREATE INDEX idx_user_extractions_status ON user_datasheet_extractions(status);
