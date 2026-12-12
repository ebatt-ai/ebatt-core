-- migrations/0065_placement-overrides.sql
-- EBATT-309 (Design Studio V2 P3, P03): manual drag-to-edit placement
-- overrides — JSON keyed by rackId, candidate-space metres, versioned
-- envelope. Additive nullable TEXT on project_contexts: no rebuild, no
-- backfill. NULL = never dragged / pre-existing rows; old code ignores the
-- column, new code tolerates NULL (mirrors 0060 selected_candidate_index).
ALTER TABLE project_contexts ADD COLUMN placement_overrides_json TEXT;
