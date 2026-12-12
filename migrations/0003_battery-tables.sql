-- Battery Tables schema for EBATT-022
-- 3 STRICT tables: manufacturers, batteries, discharge_rates
-- Normalized design (3-model consensus: Claude + Gemini 3 Pro + GPT-5.1 Codex)
-- Data source: 98 battery models from EverExceed xlsx

PRAGMA foreign_keys = ON;

CREATE TABLE manufacturers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    country TEXT,
    website_url TEXT,
    created_at INTEGER DEFAULT (unixepoch())
) STRICT;

CREATE TABLE batteries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    manufacturer_id INTEGER NOT NULL,
    model_name TEXT NOT NULL,
    product_range TEXT,
    chemistry TEXT NOT NULL CHECK (chemistry IN ('VRLA', 'LiFePO4', 'NiCd', 'VLA')),
    nominal_voltage REAL NOT NULL,
    cell_count INTEGER NOT NULL,
    nominal_capacity_ah REAL NOT NULL,
    weight_kg REAL,
    length_mm INTEGER NOT NULL,
    width_mm INTEGER NOT NULL,
    height_mm INTEGER NOT NULL,
    design_life_years INTEGER,
    created_at INTEGER DEFAULT (unixepoch()),
    updated_at INTEGER DEFAULT (unixepoch()),
    UNIQUE (manufacturer_id, model_name),
    FOREIGN KEY (manufacturer_id) REFERENCES manufacturers(id)
) STRICT;

CREATE TABLE discharge_rates (
    battery_id INTEGER NOT NULL,
    end_voltage_vpc REAL NOT NULL,
    duration_minutes INTEGER NOT NULL,
    amps REAL NOT NULL,
    PRIMARY KEY (battery_id, end_voltage_vpc, duration_minutes),
    FOREIGN KEY (battery_id) REFERENCES batteries(id) ON DELETE CASCADE
) STRICT;

CREATE INDEX idx_batteries_chem_volt ON batteries(chemistry, nominal_voltage);
CREATE INDEX idx_batteries_capacity ON batteries(nominal_capacity_ah);
CREATE INDEX idx_batteries_dims ON batteries(length_mm, width_mm, height_mm);
CREATE INDEX idx_discharge_lookup ON discharge_rates(end_voltage_vpc, duration_minutes, battery_id);
