-- Migration 0018: Cabinet data submission pipeline
-- EBATT-058 Sprint 4: Manufacturer CSV upload → admin approval → live catalog

CREATE TABLE pending_cabinets (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('telecom', 'substation', 'outdoor', 'rack_mount')),
  width_mm INTEGER NOT NULL,
  height_mm INTEGER NOT NULL,
  depth_mm INTEGER NOT NULL,
  wall_thickness_mm INTEGER NOT NULL DEFAULT 3,
  door_type TEXT NOT NULL DEFAULT 'single' CHECK (door_type IN ('single', 'double', 'front_access')),
  nema_rating TEXT,
  description TEXT,
  compartments INTEGER NOT NULL DEFAULT 1,
  divider_thickness_mm INTEGER NOT NULL DEFAULT 0,
  ip_rating TEXT,
  weight_capacity_per_shelf_kg REAL,
  max_total_load_kg REAL,
  mounting_type TEXT NOT NULL DEFAULT 'floor_standing',
  plinth_height_mm INTEGER NOT NULL DEFAULT 0,
  top_vent_height_mm INTEGER NOT NULL DEFAULT 0,
  electronics_height_mm INTEGER NOT NULL DEFAULT 0,
  door_config TEXT NOT NULL DEFAULT 'single_front',
  -- Manufacturer reference (profile ID from manufacturer_profiles)
  manufacturer_id INTEGER,
  -- Submission metadata
  submitted_by TEXT NOT NULL,
  submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
  status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval', 'approved', 'rejected')),
  reviewed_by TEXT,
  reviewed_at TEXT,
  rejection_reason TEXT
);

CREATE INDEX idx_pending_cabinets_status ON pending_cabinets(status);
CREATE INDEX idx_pending_cabinets_submitted_by ON pending_cabinets(submitted_by);
