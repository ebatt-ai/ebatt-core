-- migrations/0054_design-studio-context.sql
-- EBATT-245 (Design Studio P02): additive ProjectContext columns for the
-- consolidated 3D Design Studio. No rebuild, no backfill — SQLite applies the
-- constant DEFAULT to existing rows, including the NOT NULL vent_ports_json.
ALTER TABLE project_contexts ADD COLUMN vent_ports_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE project_contexts ADD COLUMN ventilation_result_json TEXT;
ALTER TABLE project_contexts ADD COLUMN sector_preset TEXT;
ALTER TABLE project_contexts ADD COLUMN drawing_set_json TEXT;
