-- Migration 0059: Cabinet catalog expansion (EBATT-295 Sprint 1)
-- 27 manufacturer-attributed rows, sort_order 16-42. Data-only: no column
-- changes. Dims are series-typical (indicative); citation carried per-row
-- in description per program design-studio-v2-p1 plan rev 1, decision 2(a).

-- Telecom (7 rows, sort 16-22)
INSERT INTO cabinets (
  id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm,
  door_type, nema_rating, description, sort_order, compartments,
  divider_thickness_mm, ip_rating, weight_capacity_per_shelf_kg,
  max_total_load_kg, plinth_height_mm, top_vent_height_mm,
  electronics_height_mm, door_config, mounting_type
) VALUES
('cab-telecom-vertiv-xte-401', 'Vertiv XTE 401 Series', 'telecom', 650, 1400, 650, 2,
 'single', '3R', 'Outdoor telecom enclosure with integrated power shelf zone. Indicative — from Vertiv public datasheet family; verify against current datasheet before procurement.', 16, 1, 0, 'IP55', 150, 600, 100, 100, 300, 'single_front', 'floor_standing'),
('cab-telecom-vertiv-xte-601', 'Vertiv XTE 601 Series', 'telecom', 760, 1830, 760, 2,
 'single', '4', 'Large outdoor telecom enclosure. Indicative — from Vertiv public datasheet family; verify against current datasheet before procurement.', 17, 1, 0, 'IP66', 200, 800, 100, 100, 350, 'single_front', 'floor_standing'),
('cab-telecom-vertiv-netsure-5100', 'Vertiv NetSure 5100 Power Cabinet', 'telecom', 600, 2000, 600, 2,
 'single', NULL, 'Indoor telecom power cabinet for rectifier and battery shelves. Indicative — from Vertiv public datasheet family; verify against current datasheet before procurement.', 18, 1, 0, 'IP20', 250, 1000, 0, 0, 450, 'single_front', 'floor_standing'),
('cab-telecom-eltek-fp2-outdoor', 'Eltek Flatpack2 Outdoor Cabinet', 'telecom', 650, 1600, 650, 2,
 'single', '3R', 'Outdoor power system cabinet with rectifier shelf and battery zone. Indicative — from Eltek public datasheet family; verify against current datasheet before procurement.', 19, 1, 0, 'IP55', 200, 700, 120, 100, 350, 'single_front', 'floor_standing'),
('cab-telecom-eltek-compact', 'Eltek Compact Site Cabinet', 'telecom', 600, 1200, 600, 2,
 'single', '3R', 'Compact outdoor site cabinet for small telecom power systems. Indicative — from Eltek public datasheet family; verify against current datasheet before procurement.', 20, 1, 0, 'IP55', 150, 450, 100, 80, 250, 'single_front', 'floor_standing'),
('cab-telecom-huawei-apm30h', 'Huawei APM30H Power Cabinet', 'telecom', 700, 1500, 700, 2,
 'single', '3R', 'Outdoor power cabinet with rectifier and battery compartment zones. Indicative — from Huawei public datasheet family; verify against current datasheet before procurement.', 21, 1, 0, 'IP55', 200, 700, 100, 100, 300, 'single_front', 'floor_standing'),
('cab-telecom-zte-zxdu68', 'ZTE ZXDU68 Power Cabinet', 'telecom', 600, 1600, 600, 2,
 'single', '3R', 'Outdoor DC power cabinet for access network sites. Indicative — from ZTE public datasheet family; verify against current datasheet before procurement.', 22, 1, 0, 'IP55', 200, 650, 100, 100, 300, 'single_front', 'floor_standing');

-- Substation (5 rows, sort 23-27)
INSERT INTO cabinets (
  id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm,
  door_type, nema_rating, description, sort_order, compartments,
  divider_thickness_mm, ip_rating, weight_capacity_per_shelf_kg,
  max_total_load_kg, plinth_height_mm, top_vent_height_mm,
  electronics_height_mm, door_config, mounting_type
) VALUES
('cab-sub-enersys-powersafe', 'EnerSys PowerSafe Battery Cabinet', 'substation', 800, 2000, 600, 3,
 'double', NULL, 'Indoor battery cabinet for utility and switchgear DC systems. Indicative — from EnerSys public datasheet family; verify against current datasheet before procurement.', 23, 1, 0, 'IP20', 400, 1600, 100, 0, 0, 'double_front', 'floor_standing'),
('cab-sub-cd-tech-battery', 'C&D Technologies Battery Cabinet', 'substation', 850, 2100, 650, 3,
 'double', NULL, 'Indoor battery cabinet for stationary standby applications. Indicative — from C&D Technologies public datasheet family; verify against current datasheet before procurement.', 24, 1, 0, 'IP20', 450, 1800, 100, 0, 0, 'double_front', 'floor_standing'),
('cab-sub-abb-dc-aux', 'ABB DC Auxiliary Battery Cabinet', 'substation', 800, 2100, 600, 3,
 'double', NULL, 'Substation DC auxiliary supply battery cabinet. Indicative — from ABB public datasheet family; verify against current datasheet before procurement.', 25, 1, 0, 'IP21', 400, 1600, 100, 0, 200, 'double_front', 'floor_standing'),
('cab-sub-schneider-dc', 'Schneider Electric DC System Cabinet', 'substation', 800, 2200, 800, 3,
 'double', NULL, 'Substation DC system cabinet for chargers and batteries. Indicative — from Schneider Electric public datasheet family; verify against current datasheet before procurement.', 26, 1, 0, 'IP21', 400, 1800, 100, 0, 250, 'double_front', 'floor_standing'),
('cab-sub-vertiv-battery', 'Vertiv Utility Battery Cabinet', 'substation', 900, 2100, 800, 3,
 'double', NULL, 'Utility grade battery cabinet for substation DC systems. Indicative — from Vertiv public datasheet family; verify against current datasheet before procurement.', 27, 1, 0, 'IP20', 450, 2000, 100, 0, 0, 'double_front', 'floor_standing');

-- Outdoor (7 rows, sort 28-34)
INSERT INTO cabinets (
  id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm,
  door_type, nema_rating, description, sort_order, compartments,
  divider_thickness_mm, ip_rating, weight_capacity_per_shelf_kg,
  max_total_load_kg, plinth_height_mm, top_vent_height_mm,
  electronics_height_mm, door_config, mounting_type
) VALUES
('cab-outdoor-rittal-toptec-600', 'Rittal Toptec CS 600', 'outdoor', 600, 1200, 500, 2,
 'single', '3R', 'Compact outdoor enclosure for equipment and small battery strings. Indicative — from Rittal public datasheet family; verify against current datasheet before procurement.', 28, 1, 0, 'IP55', 150, 400, 100, 80, 0, 'single_front', 'floor_standing'),
('cab-outdoor-rittal-toptec-800', 'Rittal Toptec CS 800', 'outdoor', 800, 1800, 600, 2,
 'double', '3R', 'Outdoor enclosure with double doors for larger equipment builds. Indicative — from Rittal public datasheet family; verify against current datasheet before procurement.', 29, 1, 0, 'IP55', 200, 700, 100, 100, 0, 'double_front', 'floor_standing'),
('cab-outdoor-hoffman-3r', 'nVent Hoffman Type 3R Enclosure', 'outdoor', 760, 1830, 640, 2,
 'single', '3R', 'General purpose Type 3R outdoor enclosure. Indicative — from nVent Hoffman public datasheet family; verify against current datasheet before procurement.', 30, 1, 0, NULL, 200, 700, 0, 0, 0, 'single_front', 'floor_standing'),
('cab-outdoor-hoffman-4x', 'nVent Hoffman Type 4X Enclosure', 'outdoor', 610, 1520, 610, 2,
 'single', '4X', 'Corrosion resistant Type 4X outdoor enclosure. Indicative — from nVent Hoffman public datasheet family; verify against current datasheet before procurement.', 31, 1, 0, 'IP66', 150, 500, 0, 0, 0, 'single_front', 'floor_standing'),
('cab-outdoor-schneider-spacial', 'Schneider Spacial Outdoor Enclosure', 'outdoor', 800, 1600, 500, 2,
 'single', '3R', 'Outdoor enclosure for electrical distribution equipment. Indicative — from Schneider Electric public datasheet family; verify against current datasheet before procurement.', 32, 1, 0, 'IP55', 200, 600, 100, 0, 0, 'single_front', 'floor_standing'),
('cab-outdoor-vertiv-osp', 'Vertiv Outdoor OSP Enclosure', 'outdoor', 660, 1520, 660, 2,
 'single', '3R', 'Outdoor OSP enclosure with thermal management zone. Indicative — from Vertiv public datasheet family; verify against current datasheet before procurement.', 33, 1, 0, 'IP55', 150, 500, 100, 100, 250, 'single_front', 'floor_standing'),
('cab-outdoor-eaton-3r', 'Eaton B-Line Outdoor Enclosure', 'outdoor', 760, 1830, 610, 2,
 'single', '3R', 'Type 3R outdoor enclosure for electrical equipment. Indicative — from Eaton public datasheet family; verify against current datasheet before procurement.', 34, 1, 0, NULL, 200, 650, 0, 0, 0, 'single_front', 'floor_standing');

-- Rack-Mount (8 rows, sort 35-42)
INSERT INTO cabinets (
  id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm,
  door_type, nema_rating, description, sort_order, compartments,
  divider_thickness_mm, ip_rating, weight_capacity_per_shelf_kg,
  max_total_load_kg, plinth_height_mm, top_vent_height_mm,
  electronics_height_mm, door_config, mounting_type
) VALUES
('cab-rack-rittal-vx25', 'Rittal VX25 800 Enclosure', 'rack_mount', 800, 2000, 600, 2,
 'single', NULL, 'Modular baying enclosure system 800 mm wide. Indicative — from Rittal public datasheet family; verify against current datasheet before procurement.', 35, 1, 0, 'IP55', 100, 1400, 100, 0, 0, 'front_rear', 'rack_mount'),
('cab-rack-rittal-ts8-600', 'Rittal TS 8 600 Enclosure', 'rack_mount', 600, 2000, 600, 2,
 'single', NULL, 'Modular enclosure 600 mm wide from the TS 8 series. Indicative — from Rittal public datasheet family; verify against current datasheet before procurement.', 36, 1, 0, 'IP55', 100, 1200, 100, 0, 0, 'single_front', 'rack_mount'),
('cab-rack-apc-netshelter-42u', 'Schneider APC NetShelter SX 42U', 'rack_mount', 600, 1990, 1070, 2,
 'single', NULL, '42U IT rack with front and rear access. Indicative — from Schneider Electric public datasheet family; verify against current datasheet before procurement.', 37, 1, 0, 'IP20', 90, 1360, 0, 0, 0, 'front_rear', 'rack_mount'),
('cab-rack-apc-netshelter-48u', 'Schneider APC NetShelter SX 48U', 'rack_mount', 600, 2260, 1070, 2,
 'single', NULL, '48U IT rack with front and rear access. Indicative — from Schneider Electric public datasheet family; verify against current datasheet before procurement.', 38, 1, 0, 'IP20', 90, 1360, 0, 0, 0, 'front_rear', 'rack_mount'),
('cab-rack-vertiv-vr3100', 'Vertiv VR3100 42U Rack', 'rack_mount', 600, 2000, 1100, 2,
 'single', NULL, '42U 600 mm wide IT rack. Indicative — from Vertiv public datasheet family; verify against current datasheet before procurement.', 39, 1, 0, 'IP20', 90, 1360, 0, 0, 0, 'front_rear', 'rack_mount'),
('cab-rack-vertiv-vr3300', 'Vertiv VR3300 42U Rack', 'rack_mount', 800, 2000, 1100, 2,
 'single', NULL, '42U 800 mm wide IT rack. Indicative — from Vertiv public datasheet family; verify against current datasheet before procurement.', 40, 1, 0, 'IP20', 90, 1360, 0, 0, 0, 'front_rear', 'rack_mount'),
('cab-rack-hoffman-proline-g2', 'nVent Hoffman ProLine G2 Frame', 'rack_mount', 800, 2000, 800, 2,
 'double', NULL, 'Modular frame enclosure for IT and industrial builds. Indicative — from nVent Hoffman public datasheet family; verify against current datasheet before procurement.', 41, 1, 0, 'IP55', 150, 1100, 100, 0, 0, 'double_front', 'rack_mount'),
('cab-rack-abb-is2', 'ABB IS2 Enclosure', 'rack_mount', 800, 2000, 600, 2,
 'single', NULL, 'Modular enclosure system for industrial applications. Indicative — from ABB public datasheet family; verify against current datasheet before procurement.', 42, 1, 0, 'IP55', 150, 1000, 100, 0, 0, 'single_front', 'rack_mount');
