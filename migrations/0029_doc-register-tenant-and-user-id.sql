-- Migration 0029: Tenant isolation + created_by → user_id rename for
-- doc_register / doc_versions / revision_events (EBATT-214 Sprint 1).
--
-- Two concerns in one migration (both schema-hardening for the same
-- doc-register surface):
--
-- (A) tenant_id addition.
--     `ALTER TABLE … ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'ebatt'`
--     on each of the three tables. Backfill is a no-op in production —
--     diagnostics 2026-04-20 confirmed all three tables hold 0 rows. The
--     `'ebatt'` DEFAULT keeps INSERTs that don't yet specify `tenant_id`
--     (e.g. `event-ledger.ts:appendEvent`) working during the deprecation
--     window; queries gain explicit `WHERE tenant_id = ?` scoping in the
--     same sprint.
--
-- (B) created_by → user_id rename (owner decision 2026-04-21, spec §11
--     item 3 Option B). Renames the column on doc_register and doc_versions.
--     `revision_events.actor_id` is NOT renamed — it is a distinct
--     audit-log concept, not a doc authorship field.
--
-- Indexes added: composite (tenant_id, project_id) on doc_register, plus
-- single-column tenant_id indexes on doc_versions and revision_events.

-- (A) Add tenant_id columns
ALTER TABLE doc_register   ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'ebatt';
ALTER TABLE doc_versions   ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'ebatt';
ALTER TABLE revision_events ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'ebatt';

-- (B) Rename created_by → user_id (D1 supports SQLite 3.45+ RENAME COLUMN)
ALTER TABLE doc_register RENAME COLUMN created_by TO user_id;
ALTER TABLE doc_versions RENAME COLUMN created_by TO user_id;
-- revision_events.actor_id intentionally NOT renamed (distinct audit field).

-- Indexes for tenant scoping
CREATE INDEX IF NOT EXISTS idx_doc_register_tenant_project
  ON doc_register(tenant_id, project_id);
CREATE INDEX IF NOT EXISTS idx_doc_versions_tenant
  ON doc_versions(tenant_id);
CREATE INDEX IF NOT EXISTS idx_revision_events_tenant
  ON revision_events(tenant_id);
