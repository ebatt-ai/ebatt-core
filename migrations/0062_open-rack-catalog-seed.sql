-- Migration 0062: Open-rack catalog seed (EBATT-297 Sprint 3)
-- 12 open-frame rack rows, sort_order 43-54, from C&D Technologies, EnerSys,
-- BAE, and Storage Battery Systems public rack lines. Data-only: no column
-- changes. All values series-typical (indicative), NOT datasheet-verified;
-- machine-marked review_status='unreviewed' (PRD §5 gate, spec §2 posture).
-- Plain INSERT (not OR IGNORE): deterministic slug ids no other writer
-- produces; loud failure beats silent row loss (EBATT-295 §2 rationale).
-- Rows are invisible to all default surfaces: Sprint 2's enclosed-only
-- filter (is_open_frame = 0 default) deployed before this migration.

-- C&D Technologies (3 rows, sort 43-45)
INSERT INTO cabinets (
  id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm,
  door_type, nema_rating, description, sort_order, compartments,
  divider_thickness_mm, ip_rating, weight_capacity_per_shelf_kg,
  max_total_load_kg, plinth_height_mm, top_vent_height_mm,
  electronics_height_mm, door_config, mounting_type,
  is_open_frame, tier_count, tier_spacing_mm, tier_depth_positions,
  seismic_rating, max_load_per_tier_kg, frame_material, frame_weight_kg,
  review_status
) VALUES
('cab-sub-cd-rack-2t1r', 'C&D 2-Tier 1-Row Battery Rack', 'substation', 1830, 1070, 560, 0,
 'front_access', NULL, 'Open-frame 2-tier single-row battery rack for substation and switchgear DC systems. Indicative — from C&D Technologies public rack datasheet family; verify against current datasheet before procurement.', 43, 1, 0, NULL, NULL,
 1800, 0, 0, 0, 'front_access', 'floor_standing',
 1, 2, 460, '[1,1]', 'UBC Zone 2', 900, 'powder_coated_steel', 68, 'unreviewed'),
('cab-sub-cd-rack-3t1r', 'C&D 3-Tier 1-Row Battery Rack', 'substation', 1830, 1550, 560, 0,
 'front_access', NULL, 'Open-frame 3-tier single-row battery rack for substation and switchgear DC systems. Indicative — from C&D Technologies public rack datasheet family; verify against current datasheet before procurement.', 44, 1, 0, NULL, NULL,
 2700, 0, 0, 0, 'front_access', 'floor_standing',
 1, 3, 460, '[1,1,1]', 'UBC Zone 2', 900, 'powder_coated_steel', 95, 'unreviewed'),
('cab-sub-cd-rack-2t2r-seismic', 'C&D 2-Tier 2-Row Seismic Battery Rack', 'substation', 1830, 1120, 920, 0,
 'front_access', NULL, 'Open-frame 2-tier two-row seismic battery rack for substation and switchgear DC systems. Indicative — from C&D Technologies public rack datasheet family; verify against current datasheet before procurement.', 45, 1, 0, NULL, NULL,
 5600, 0, 0, 0, 'front_access', 'floor_standing',
 1, 2, 480, '[2,2]', 'UBC Zone 4', 1400, 'powder_coated_steel', 132, 'unreviewed');

-- EnerSys (3 rows, sort 46-48)
INSERT INTO cabinets (
  id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm,
  door_type, nema_rating, description, sort_order, compartments,
  divider_thickness_mm, ip_rating, weight_capacity_per_shelf_kg,
  max_total_load_kg, plinth_height_mm, top_vent_height_mm,
  electronics_height_mm, door_config, mounting_type,
  is_open_frame, tier_count, tier_spacing_mm, tier_depth_positions,
  seismic_rating, max_load_per_tier_kg, frame_material, frame_weight_kg,
  review_status
) VALUES
('cab-sub-enersys-rack-2t1r', 'EnerSys 2-Tier 1-Row Battery Rack', 'substation', 2440, 1040, 510, 0,
 'front_access', NULL, 'Open-frame 2-tier single-row battery rack for substation and switchgear DC systems. Indicative — from EnerSys public rack datasheet family; verify against current datasheet before procurement.', 46, 1, 0, NULL, NULL,
 1640, 0, 0, 0, 'front_access', 'floor_standing',
 1, 2, 430, '[1,1]', 'UBC Zone 1', 820, 'powder_coated_steel', 74, 'unreviewed'),
('cab-sub-enersys-rack-4t1r', 'EnerSys 4-Tier 1-Row Battery Rack', 'substation', 2440, 1930, 510, 0,
 'front_access', NULL, 'Open-frame 4-tier single-row battery rack for substation and switchgear DC systems. Indicative — from EnerSys public rack datasheet family; verify against current datasheet before procurement.', 47, 1, 0, NULL, NULL,
 3280, 0, 0, 0, 'front_access', 'floor_standing',
 1, 4, 430, '[1,1,1,1]', 'UBC Zone 1', 820, 'powder_coated_steel', 141, 'unreviewed'),
('cab-sub-enersys-rack-3t2r-seismic', 'EnerSys 3-Tier 2-Row Seismic Battery Rack', 'substation', 2440, 1600, 860, 0,
 'front_access', NULL, 'Open-frame 3-tier two-row seismic battery rack for substation and switchgear DC systems. Indicative — from EnerSys public rack datasheet family; verify against current datasheet before procurement.', 48, 1, 0, NULL, NULL,
 7500, 0, 0, 0, 'front_access', 'floor_standing',
 1, 3, 470, '[2,2,2]', 'IEEE 693 Moderate', 1250, 'powder_coated_steel', 178, 'unreviewed');

-- BAE (3 rows, sort 49-51)
INSERT INTO cabinets (
  id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm,
  door_type, nema_rating, description, sort_order, compartments,
  divider_thickness_mm, ip_rating, weight_capacity_per_shelf_kg,
  max_total_load_kg, plinth_height_mm, top_vent_height_mm,
  electronics_height_mm, door_config, mounting_type,
  is_open_frame, tier_count, tier_spacing_mm, tier_depth_positions,
  seismic_rating, max_load_per_tier_kg, frame_material, frame_weight_kg,
  review_status
) VALUES
('cab-sub-bae-rack-2t1r', 'BAE 2-Tier 1-Row Battery Stand', 'substation', 1980, 1100, 580, 0,
 'front_access', NULL, 'Open-frame 2-tier single-row battery stand for substation and switchgear DC systems. Indicative — from BAE public rack datasheet family; verify against current datasheet before procurement.', 49, 1, 0, NULL, NULL,
 1900, 0, 0, 0, 'front_access', 'floor_standing',
 1, 2, 450, '[1,1]', 'IEEE 693 Low', 950, 'powder_coated_steel', 82, 'unreviewed'),
('cab-sub-bae-rack-3t1r', 'BAE 3-Tier 1-Row Battery Stand', 'substation', 1980, 1580, 580, 0,
 'front_access', NULL, 'Open-frame 3-tier single-row battery stand for substation and switchgear DC systems. Indicative — from BAE public rack datasheet family; verify against current datasheet before procurement.', 50, 1, 0, NULL, NULL,
 2850, 0, 0, 0, 'front_access', 'floor_standing',
 1, 3, 450, '[1,1,1]', 'IEEE 693 Low', 950, 'powder_coated_steel', 110, 'unreviewed'),
('cab-sub-bae-rack-2t2r', 'BAE 2-Tier 2-Row Battery Stand', 'substation', 1980, 1150, 940, 0,
 'front_access', NULL, 'Open-frame 2-tier two-row battery stand for substation and switchgear DC systems. Indicative — from BAE public rack datasheet family; verify against current datasheet before procurement.', 51, 1, 0, NULL, NULL,
 6000, 0, 0, 0, 'front_access', 'floor_standing',
 1, 2, 470, '[2,2]', 'IEEE 693 Low', 1500, 'powder_coated_steel', 145, 'unreviewed');

-- Storage Battery Systems (3 rows, sort 52-54)
INSERT INTO cabinets (
  id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm,
  door_type, nema_rating, description, sort_order, compartments,
  divider_thickness_mm, ip_rating, weight_capacity_per_shelf_kg,
  max_total_load_kg, plinth_height_mm, top_vent_height_mm,
  electronics_height_mm, door_config, mounting_type,
  is_open_frame, tier_count, tier_spacing_mm, tier_depth_positions,
  seismic_rating, max_load_per_tier_kg, frame_material, frame_weight_kg,
  review_status
) VALUES
('cab-sub-sbs-rack-2t-seismic', 'SBS 2-Tier Seismic Battery Rack', 'substation', 2130, 1090, 560, 0,
 'front_access', NULL, 'Open-frame 2-tier single-row seismic battery rack for substation and switchgear DC systems. Indicative — from Storage Battery Systems public rack datasheet family; verify against current datasheet before procurement.', 52, 1, 0, NULL, NULL,
 2000, 0, 0, 0, 'front_access', 'floor_standing',
 1, 2, 460, '[1,1]', 'UBC Zone 4', 1000, 'powder_coated_steel', 120, 'unreviewed'),
('cab-sub-sbs-rack-3t-seismic', 'SBS 3-Tier Seismic Battery Rack', 'substation', 2130, 1590, 560, 0,
 'front_access', NULL, 'Open-frame 3-tier single-row seismic battery rack for substation and switchgear DC systems. Indicative — from Storage Battery Systems public rack datasheet family; verify against current datasheet before procurement.', 53, 1, 0, NULL, NULL,
 3000, 0, 0, 0, 'front_access', 'floor_standing',
 1, 3, 460, '[1,1,1]', 'UBC Zone 4', 1000, 'powder_coated_steel', 150, 'unreviewed'),
('cab-sub-sbs-rack-4t-seismic', 'SBS 4-Tier Seismic Battery Rack', 'substation', 2130, 2020, 560, 0,
 'front_access', NULL, 'Open-frame 4-tier single-row seismic battery rack for substation and switchgear DC systems. Indicative — from Storage Battery Systems public rack datasheet family; verify against current datasheet before procurement.', 54, 1, 0, NULL, NULL,
 4000, 0, 0, 0, 'front_access', 'floor_standing',
 1, 4, 460, '[1,1,1,1]', 'UBC Zone 4', 1000, 'powder_coated_steel', 185, 'unreviewed');
