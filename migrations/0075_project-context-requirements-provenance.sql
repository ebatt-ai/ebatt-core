-- migrations/0075_project-context-requirements-provenance.sql
-- EBATT-535 Sprint 1 (programme zero-reentry-2026-09, item P02; PRD decisions D2, D8).
-- Two additive nullable TEXT columns, no default; hydrate() maps NULL to the empty
-- value. Mirrors 0070 (dc_system_result_json). No rebuild, no backfill: older code
-- ignores both columns, new code tolerates NULL on every existing row.
--   sizing_inputs_json            D8 sizing inputs {agingFactor, endOfDischargeVpc,
--                                 designMarginFactor, designLifeYears, sizingTemperatureC}
--   requirements_provenance_json  per-field {source, at, value}; written only by
--                                 POST /api/v1/projects/{id}/requirements
ALTER TABLE project_contexts ADD COLUMN sizing_inputs_json TEXT;
ALTER TABLE project_contexts ADD COLUMN requirements_provenance_json TEXT;
