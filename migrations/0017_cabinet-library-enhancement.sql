-- Migration 0017: Cabinet library enhancement
-- EBATT-058 Sprint 1: Multi-compartment, weight constraints, charger properties

ALTER TABLE cabinets ADD COLUMN compartments INTEGER NOT NULL DEFAULT 1;
ALTER TABLE cabinets ADD COLUMN divider_thickness_mm INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cabinets ADD COLUMN manufacturer_id TEXT;
ALTER TABLE cabinets ADD COLUMN ip_rating TEXT;
ALTER TABLE cabinets ADD COLUMN weight_capacity_per_shelf_kg REAL;
ALTER TABLE cabinets ADD COLUMN max_total_load_kg REAL;
ALTER TABLE cabinets ADD COLUMN internal_width_mm INTEGER;
ALTER TABLE cabinets ADD COLUMN internal_depth_mm INTEGER;
ALTER TABLE cabinets ADD COLUMN internal_height_mm INTEGER;
ALTER TABLE cabinets ADD COLUMN plinth_height_mm INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cabinets ADD COLUMN top_vent_height_mm INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cabinets ADD COLUMN electronics_height_mm INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cabinets ADD COLUMN door_config TEXT NOT NULL DEFAULT 'single_front';
ALTER TABLE cabinets ADD COLUMN mounting_type TEXT NOT NULL DEFAULT 'floor_standing';

-- Set mounting_type for existing small cabinets
UPDATE cabinets SET mounting_type = 'wall_mount' WHERE id = 'cab-telecom-compact';
UPDATE cabinets SET mounting_type = 'rack_mount' WHERE id IN (
  'cab-rack-19-42u', 'cab-rack-19-deep', 'cab-rack-23-42u', 'cab-rack-23-deep'
);

-- Set door_config for double-door cabinets
UPDATE cabinets SET door_config = 'double_front' WHERE door_type = 'double';
UPDATE cabinets SET door_config = 'front_access' WHERE door_type = 'front_access';

CREATE INDEX idx_cabinets_manufacturer ON cabinets(manufacturer_id);
CREATE INDEX idx_cabinets_mounting ON cabinets(mounting_type);
