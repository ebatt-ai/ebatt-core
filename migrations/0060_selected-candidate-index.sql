-- migrations/0060_selected-candidate-index.sql
-- EBATT-296 (Design Studio V2 P04): which ranked optimizer candidate the user
-- chose (0-based). Additive nullable INTEGER on project_contexts — no rebuild,
-- no backfill. NULL = never chosen / pre-existing rows; old code ignores the
-- column, new code tolerates NULL (mirrors the sectorPreset chain, 0054).
ALTER TABLE project_contexts ADD COLUMN selected_candidate_index INTEGER;
