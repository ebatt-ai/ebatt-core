-- Migration 0008: Cabinet catalog table
-- EBATT-010 Sprint 5: D1-backed cabinet sizes for 3D visualization

CREATE TABLE cabinets (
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
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_cabinets_category ON cabinets(category);

-- Seed 15 cabinets across 4 categories
-- Dimensions from Vertiv/ELTEK/IEEE 484 standards

-- Telecom (5)
INSERT INTO cabinets (id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm, door_type, nema_rating, description, sort_order)
VALUES ('cab-telecom-compact', 'Compact Wall-Mount', 'telecom', 600, 600, 400, 3, 'single', '3R', 'Small wall-mount for edge telecom sites', 1);

INSERT INTO cabinets (id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm, door_type, nema_rating, description, sort_order)
VALUES ('cab-telecom-small', 'Small Outdoor', 'telecom', 800, 800, 500, 3, 'single', '3R', 'Small outdoor telecom cabinet', 2);

INSERT INTO cabinets (id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm, door_type, nema_rating, description, sort_order)
VALUES ('cab-telecom-medium', 'Medium Outdoor 20U', 'telecom', 800, 2000, 600, 3, 'single', '3R', 'Medium outdoor telecom rack', 3);

INSERT INTO cabinets (id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm, door_type, nema_rating, description, sort_order)
VALUES ('cab-telecom-large', 'Large Outdoor 35U', 'telecom', 900, 2200, 650, 3, 'double', '3R', 'Large outdoor telecom rack', 4);

INSERT INTO cabinets (id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm, door_type, nema_rating, description, sort_order)
VALUES ('cab-telecom-xl', 'XL Outdoor 44U', 'telecom', 1000, 2400, 700, 3, 'double', '4', 'Extra-large outdoor telecom rack', 5);

-- Substation (3)
INSERT INTO cabinets (id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm, door_type, nema_rating, description, sort_order)
VALUES ('cab-sub-standard', 'Standard Utility', 'substation', 800, 2000, 600, 3, 'double', NULL, 'Standard IEEE 484 substation rack', 6);

INSERT INTO cabinets (id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm, door_type, nema_rating, description, sort_order)
VALUES ('cab-sub-large', 'Large Utility', 'substation', 1000, 2200, 800, 3, 'double', NULL, 'Large substation battery rack', 7);

INSERT INTO cabinets (id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm, door_type, nema_rating, description, sort_order)
VALUES ('cab-sub-xl', 'XL Utility', 'substation', 1200, 2600, 900, 4, 'double', NULL, 'Extra-large substation battery rack', 8);

-- Outdoor (3)
INSERT INTO cabinets (id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm, door_type, nema_rating, description, sort_order)
VALUES ('cab-outdoor-small', 'NEMA 3R Small', 'outdoor', 600, 1500, 400, 3, 'single', '3R', 'Small outdoor NEMA 3R enclosure', 9);

INSERT INTO cabinets (id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm, door_type, nema_rating, description, sort_order)
VALUES ('cab-outdoor-medium', 'NEMA 4 Medium', 'outdoor', 800, 2150, 800, 3, 'single', '4', 'Medium outdoor NEMA 4 enclosure', 10);

INSERT INTO cabinets (id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm, door_type, nema_rating, description, sort_order)
VALUES ('cab-outdoor-large', 'NEMA 4X Large', 'outdoor', 1000, 2400, 900, 4, 'double', '4X', 'Large outdoor NEMA 4X enclosure', 11);

-- Rack-Mount (4)
INSERT INTO cabinets (id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm, door_type, nema_rating, description, sort_order)
VALUES ('cab-rack-19-42u', '19" Rack 42U', 'rack_mount', 600, 2000, 600, 2, 'single', NULL, 'Standard 19-inch 42U server rack', 12);

INSERT INTO cabinets (id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm, door_type, nema_rating, description, sort_order)
VALUES ('cab-rack-19-deep', '19" Rack 42U Deep', 'rack_mount', 600, 2000, 900, 2, 'single', NULL, 'Deep 19-inch 42U server rack', 13);

INSERT INTO cabinets (id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm, door_type, nema_rating, description, sort_order)
VALUES ('cab-rack-23-42u', '23" Rack 42U', 'rack_mount', 700, 2000, 600, 2, 'single', NULL, 'Standard 23-inch 42U rack', 14);

INSERT INTO cabinets (id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm, door_type, nema_rating, description, sort_order)
VALUES ('cab-rack-23-deep', '23" Rack 42U Deep', 'rack_mount', 700, 2000, 900, 2, 'single', NULL, 'Deep 23-inch 42U rack', 15);
