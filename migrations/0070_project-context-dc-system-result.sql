-- migrations/0070_project-context-dc-system-result.sql
-- EBATT-330 Sprint 1: DC System Configurator (DCSC) persistence column.
-- Additive nullable TEXT, no default; hydrate() parses NULL -> null. Mirrors the
-- sibling *_result_json columns (ieee485_result_json 0027, ventilation_result_json
-- 0054). No rebuild, no backfill, forward-compatible: older code ignores the
-- column, new code tolerates NULL (pre-existing rows / never-saved DCSC).
ALTER TABLE project_contexts ADD COLUMN dc_system_result_json TEXT;
