-- migrations/0043_battery-tenant-scoping.sql
-- EBATT-234 Sprint 1: add tenant_id to batteries table.
-- Default 'ebatt' preserves existing semantics; all existing rows backfilled.
--
-- AMENDED 2026-05-23 after attempt-13 found that D1's remote API does not
-- honor `PRAGMA foreign_keys = OFF`. The original spec called for rebuilding
-- the manufacturers table (table-recreate) to swap UNIQUE(name) → UNIQUE
-- (tenant_id, name). That DROP TABLE manufacturers step hard-fails on remote
-- D1 because the batteries.manufacturer_id → manufacturers.id FK is enforced
-- regardless of the PRAGMA.
--
-- Resolution: manufacturers stay GLOBAL reference data — no tenant_id column
-- added. Tenant isolation lives only on batteries.tenant_id. Cross-tenant
-- manufacturer sharing is acceptable because manufacturer rows are
-- low-volume reference data (e.g. "EnerSys", "Saft") — whichever tenant
-- created the row first owns it; subsequent tenants reuse the same ID by
-- name lookup. This is documented in EBATT-234 §2 Domain Knowledge.
--
-- This migration is pure ALTER-TABLE ADD COLUMN — no DROP TABLE, no PRAGMA,
-- no FK juggling. D1 remote API supports it cleanly.

ALTER TABLE batteries ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'ebatt';
CREATE INDEX idx_batteries_tenant_model ON batteries(tenant_id, model_name);
CREATE INDEX idx_batteries_tenant_mfr ON batteries(tenant_id, manufacturer_id);
