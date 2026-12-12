-- Migration 0031: Package-upgrade columns + doc_versions.is_pro flag
-- EBATT-215 Sprint 2.
--
-- Adds the minimum D1 surface for the flat 3-credit package-upgrade flow:
--
--  (A) package_purchases.project_id — nullable TEXT FK → project_contexts(id).
--      Attaches a purchase to its project (separate from the legacy
--      workflow_id column which continues to carry EBATT-053 design-package
--      purchases). Regeneration-window lookups key off (project_id, user_id).
--
--  (B) package_purchases.regeneration_expires_at — TEXT timestamp written as
--      datetime('now','+30 days') at insert time. Drives the 30-day free
--      regeneration window per FR-price-6.
--
--  (C) Partial composite index on (project_id, user_id) WHERE project_id IS
--      NOT NULL — supports fast "find newest covering purchase row" queries
--      from isWithinRegenerationWindow.
--
--  (D) doc_versions.is_pro — INTEGER boolean (0/1). Marks Pro-upgrade revisions
--      for later UI filtering and analytics. Pre-flight 2026-04-21 (docs seq 8)
--      confirmed ABSENT on prod D1; this migration adds it unconditionally.

-- (A) package_purchases.project_id ---------------------------------------------
ALTER TABLE package_purchases ADD COLUMN project_id TEXT REFERENCES project_contexts(id);

-- (B) package_purchases.regeneration_expires_at --------------------------------
ALTER TABLE package_purchases ADD COLUMN regeneration_expires_at TEXT;

-- (C) Partial composite index for regen-window lookups -------------------------
CREATE INDEX IF NOT EXISTS idx_package_purchases_project_user
  ON package_purchases(project_id, user_id)
  WHERE project_id IS NOT NULL;

-- (D) doc_versions.is_pro (Pro-upgrade provenance) -----------------------------
ALTER TABLE doc_versions ADD COLUMN is_pro INTEGER NOT NULL DEFAULT 0;
