-- EBATT-541 (programme zero-reentry-2026-09, item P09; #1131).
-- One additive nullable TEXT column, no default. No rebuild, no backfill:
-- NULL = no studio selection saved (every existing row), and the studio keeps
-- its defaults. Older code ignores the column. Mirrors 0065
-- (placement_overrides_json).
--   studio_selection_json  {designMode, cabinetMode, cabinetId, clearancePreset,
--                           clearancesMm, customCabinetMm, includeCharger,
--                           rackFrameId, seismicRequirement}
ALTER TABLE project_contexts ADD COLUMN studio_selection_json TEXT;
