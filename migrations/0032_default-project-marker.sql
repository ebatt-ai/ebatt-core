-- Migration 0032: default-project marker on project_contexts.
-- Additive column + partial unique index. Race-safe bootstrap for EBATT-216 Sprint 6.
--
-- Partial-index precedent on this table: migration 0030 already uses
-- `CREATE UNIQUE INDEX ... WHERE project_code != ''` on project_contexts,
-- so D1's SQLite build accepts `WHERE is_default = 1`.
-- Fallback F3-alt (trigger variant) available if remote apply fails.

ALTER TABLE project_contexts
  ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0;

-- Partial unique index: at most one default project per (user_id, tenant_id) pair.
-- Rows with is_default=0 are excluded from uniqueness.
CREATE UNIQUE INDEX IF NOT EXISTS idx_project_contexts_default
  ON project_contexts (user_id, tenant_id)
  WHERE is_default = 1;
