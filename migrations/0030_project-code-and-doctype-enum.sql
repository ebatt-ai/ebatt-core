-- Migration 0030: Project-code foundation + doc_type enum replacement +
-- FK chain rebuild from project_workflows(id) → project_contexts(id).
-- EBATT-214 Sprint 2.
--
-- FOUR DDL steps (A0 prepended per planner pre-flight 2026-04-20 —
-- project_contexts had no tenant_id column; Sprint 2 acceptance test #5
-- requires per-tenant project_code uniqueness):
--
-- (A0) Add tenant_id to project_contexts and backfill from users.
--      Matches the pattern used in 0029 for doc_register.
-- (A)  Add project_code to project_contexts, backfill every existing row,
--      create CHECK + UNIQUE INDEX (per-tenant).
-- (B)  Table-rebuild doc_register with the new 15-item doc_type CHECK
--      and FK → project_contexts(id). Gated on empty table
--      (pre-flight 2026-04-20 confirmed 0 rows).
-- (C)  Table-rebuild doc_versions (FK chain) and revision_events
--      (FK project_id → project_contexts(id)).

-- =========================================================================
-- (A0) project_contexts.tenant_id
-- =========================================================================
ALTER TABLE project_contexts ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'ebatt';

-- Backfill from users.tenant_id via user_id. All 5 rows as of 2026-04-20
-- have a matching users row; DEFAULT 'ebatt' covers any orphans.
UPDATE project_contexts
   SET tenant_id = (SELECT u.tenant_id FROM users u WHERE u.id = project_contexts.user_id)
 WHERE EXISTS (SELECT 1 FROM users u WHERE u.id = project_contexts.user_id);

CREATE INDEX IF NOT EXISTS idx_project_contexts_tenant_user
  ON project_contexts(tenant_id, user_id);

-- =========================================================================
-- (A) project_contexts.project_code
-- =========================================================================
ALTER TABLE project_contexts ADD COLUMN project_code TEXT NOT NULL DEFAULT '';

-- Backfill every existing row with a PRJ-XXXXXX slug (6 hex chars uppercase).
UPDATE project_contexts
   SET project_code = 'PRJ-' || upper(substr(hex(randomblob(3)), 1, 6))
 WHERE project_code = '';

-- Per-tenant uniqueness (filtered: zero-length rows excluded as a belt-and-
-- braces protection against a legacy empty default re-appearing).
CREATE UNIQUE INDEX IF NOT EXISTS idx_project_contexts_tenant_code
  ON project_contexts(tenant_id, project_code)
  WHERE project_code != '';

-- Note: CHECK constraint `CHECK(project_code = '' OR project_code GLOB
-- '*[A-Z0-9-]*')` cannot be added to an existing SQLite table via ALTER —
-- would require table rebuild of project_contexts. Permissive validation
-- is enforced at the application/Zod layer (`^[A-Z0-9-]{2,20}$`) instead.

-- =========================================================================
-- (B) doc_register table-rebuild — new 15-item doc_type CHECK +
--     FK project_id → project_contexts(id).
-- =========================================================================
-- Pre-gate: doc_register has 0 rows (pre-flight verified 2026-04-20).
-- If any rows exist at migration time, STOP per Fallback F2 in the plan.

CREATE TABLE doc_register_v2 (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'ebatt',
  project_id TEXT NOT NULL,
  doc_number TEXT NOT NULL,
  title TEXT NOT NULL,
  doc_type TEXT NOT NULL CHECK(doc_type IN (
    'IEEE485','H2VENT','HYBRID','FLOOR','SLD',
    'CERT485','CERT50272','INSTALL','MAINT',
    'CONTAINER','LOGISTICS','PO','SDS','SHIP','HAZMAT'
  )),
  originator TEXT NOT NULL DEFAULT 'USER' CHECK(originator IN ('USER','SUPPLIER','STAFF','SYSTEM')),
  current_rev INTEGER NOT NULL DEFAULT 1,
  current_status TEXT NOT NULL DEFAULT 'S0' CHECK(current_status IN ('S0','S1','S2','S3','S4','S5')),
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (project_id) REFERENCES project_contexts(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  UNIQUE(project_id, doc_number)
) STRICT;

INSERT INTO doc_register_v2
  (id, tenant_id, project_id, doc_number, title, doc_type, originator,
   current_rev, current_status, user_id, created_at, updated_at)
SELECT
   id, tenant_id, project_id, doc_number, title, doc_type, originator,
   current_rev, current_status, user_id, created_at, updated_at
  FROM doc_register;

DROP TABLE doc_register;
ALTER TABLE doc_register_v2 RENAME TO doc_register;

-- Re-create the Sprint-1 tenant composite index (dropped with the table).
CREATE INDEX IF NOT EXISTS idx_doc_register_tenant_project
  ON doc_register(tenant_id, project_id);

-- =========================================================================
-- (C.1) doc_versions table-rebuild — FK chain re-validated.
-- =========================================================================

CREATE TABLE doc_versions_v2 (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'ebatt',
  doc_id TEXT NOT NULL,
  rev_number INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'S0' CHECK(status IN ('S0','S1','S2','S3','S4','S5')),
  sha256 TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL,
  filename TEXT NOT NULL,
  file_type TEXT NOT NULL,
  change_reason TEXT,
  change_category TEXT CHECK(change_category IS NULL OR change_category IN ('DESIGN_CHANGE','REVIEWER_COMMENT','SUPPLIER_CLARIFICATION','ERROR_CORRECTION','SCOPE_CHANGE','REGULATORY_UPDATE')),
  user_id TEXT NOT NULL,
  approved_by TEXT,
  approved_at INTEGER,
  upload_id TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (doc_id) REFERENCES doc_register(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (upload_id) REFERENCES project_document_uploads(id),
  UNIQUE(doc_id, rev_number)
) STRICT;

INSERT INTO doc_versions_v2
  (id, tenant_id, doc_id, rev_number, status, sha256, r2_key,
   file_size_bytes, filename, file_type, change_reason, change_category,
   user_id, approved_by, approved_at, upload_id, created_at)
SELECT
   id, tenant_id, doc_id, rev_number, status, sha256, r2_key,
   file_size_bytes, filename, file_type, change_reason, change_category,
   user_id, approved_by, approved_at, upload_id, created_at
  FROM doc_versions;

DROP TABLE doc_versions;
ALTER TABLE doc_versions_v2 RENAME TO doc_versions;

CREATE INDEX IF NOT EXISTS idx_doc_versions_doc ON doc_versions(doc_id);
CREATE INDEX IF NOT EXISTS idx_doc_versions_tenant ON doc_versions(tenant_id);

-- =========================================================================
-- (C.2) revision_events table-rebuild — FK project_id → project_contexts.
-- =========================================================================

CREATE TABLE revision_events_v2 (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'ebatt',
  project_id TEXT NOT NULL,
  doc_id TEXT,
  version_id TEXT,
  event_type TEXT NOT NULL CHECK(event_type IN ('DOC_CREATED','VERSION_CREATED','STATUS_CHANGED','DOC_APPROVED','DOC_SUPERSEDED')),
  payload TEXT NOT NULL DEFAULT '{}',
  actor_id TEXT NOT NULL,
  event_hash TEXT NOT NULL,
  prev_event_hash TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (project_id) REFERENCES project_contexts(id),
  FOREIGN KEY (doc_id) REFERENCES doc_register(id),
  FOREIGN KEY (version_id) REFERENCES doc_versions(id)
) STRICT;

INSERT INTO revision_events_v2
  (id, tenant_id, project_id, doc_id, version_id, event_type, payload,
   actor_id, event_hash, prev_event_hash, created_at)
SELECT
   id, tenant_id, project_id, doc_id, version_id, event_type, payload,
   actor_id, event_hash, prev_event_hash, created_at
  FROM revision_events;

DROP TABLE revision_events;
ALTER TABLE revision_events_v2 RENAME TO revision_events;

CREATE INDEX IF NOT EXISTS idx_revision_events_project ON revision_events(project_id);
CREATE INDEX IF NOT EXISTS idx_revision_events_doc ON revision_events(doc_id);
CREATE INDEX IF NOT EXISTS idx_revision_events_tenant ON revision_events(tenant_id);
