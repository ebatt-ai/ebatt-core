-- Migration 0096: project DC selection origin (EBATT-684, MT-T1-S1; 08 §5 Escalate (DC), ADR-055 decision 2).
-- Additive only: two nullable INTEGER columns, no DROP, no rebuild, no CHECK (house rule, 0081/0087/0094).
-- No REFERENCES dc_systems(id), for the reason 0094 records: the operator import deletes custodian rows.
-- Written only by POST /api/v1/projects/{id}/design/from-standard-system after a server-side read of the
-- published row at that version; cleared by any PATCH of dcSystemResult (a new DCSC selection).
-- NULL pair = the DC selection did not come from an escalation (every existing row).
ALTER TABLE project_contexts ADD COLUMN dc_origin_standard_system_id INTEGER;
ALTER TABLE project_contexts ADD COLUMN dc_origin_standard_system_version INTEGER;
