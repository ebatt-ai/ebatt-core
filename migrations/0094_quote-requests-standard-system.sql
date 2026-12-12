-- Migration 0094: quote_requests standard-system reference (EBATT-679, MT-C1-S4B; 08 §3.3, ADR-055 rule 1).
-- Additive only: two nullable columns, no DROP, no rebuild, no CHECK (house rule, 0081/0087).
-- No REFERENCES dc_systems(id), deliberately: the operator import deletes custodian rows
-- (src/lib/dc-systems/queries.ts replaceCustodianDcSystems), and an FK would make that import fail once
-- any RFQ names a custodian row. The pair is a stored snapshot: dc_systems ids are per version.
-- Written only by POST /api/v1/quotes after a server-side read of a published row.
ALTER TABLE quote_requests ADD COLUMN standard_system_id INTEGER;
ALTER TABLE quote_requests ADD COLUMN standard_system_version INTEGER;
