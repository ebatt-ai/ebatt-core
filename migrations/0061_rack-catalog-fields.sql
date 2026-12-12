-- Migration 0061: Rack catalog fields (EBATT-297 Sprint 1)
-- Additive nullable columns, 0017 pattern; program design-studio-v2-p2 plan
-- rev 1 Decision 1(a). No CHECKs (0017 precedent — Zod boundary enforces
-- vocabularies). review_status backfills ALL rows to 'unreviewed' (PRD §5).
ALTER TABLE cabinets ADD COLUMN is_open_frame INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cabinets ADD COLUMN tier_count INTEGER;
ALTER TABLE cabinets ADD COLUMN tier_spacing_mm INTEGER;
ALTER TABLE cabinets ADD COLUMN tier_depth_positions TEXT;
ALTER TABLE cabinets ADD COLUMN seismic_rating TEXT;
ALTER TABLE cabinets ADD COLUMN max_load_per_tier_kg REAL;
ALTER TABLE cabinets ADD COLUMN frame_material TEXT;
ALTER TABLE cabinets ADD COLUMN frame_weight_kg REAL;
ALTER TABLE cabinets ADD COLUMN review_status TEXT NOT NULL DEFAULT 'unreviewed';
CREATE INDEX idx_cabinets_open_frame ON cabinets(is_open_frame);
