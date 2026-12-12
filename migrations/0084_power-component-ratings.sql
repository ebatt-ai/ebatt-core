-- Migration 0084: switching-device rating columns on power_components (EBATT-625 Sprint 2;
-- programme dsc-studio-next3 plan rev 2, item DISTSWDATA). Owner approval: the programme plan
-- (owner-approved 2026-10-06; Revision 4 owner-approved 2026-10-07) assigns the programme's one
-- additive migration to this item. migrations/ is a frozen path: the deploy gate parks and the
-- operator approves under that ruling (0083 precedent).
-- Three nullable columns, entered by hand from a vendor datasheet and served as entered: a design
-- aid the user verifies against the vendor and the applicable standard, never a computed rating.
--   breaking_capacity_ka REAL    rated breaking capacity, kA
--   poles INTEGER                number of poles
--   trip_characteristic TEXT     trip curve or fuse class as printed by the vendor
-- No CHECK (0063/0079 house pattern): componentCreateSchema (src/lib/components/schemas.ts) bounds
-- them at every writer, including the DP1 leading-character rule on trip_characteristic. Not in
-- POWER_COMPONENT_COLUMNS (the 0079 DDL fence), so 0080 and its generator are unchanged.
-- No row is updated or seeded (owner decision: phase 1 is hand entry; a seed row needs a cited
-- public datasheet). STRICT table: REAL, INTEGER and TEXT are permitted column types.
ALTER TABLE power_components ADD COLUMN breaking_capacity_ka REAL;
ALTER TABLE power_components ADD COLUMN poles INTEGER;
ALTER TABLE power_components ADD COLUMN trip_characteristic TEXT;
