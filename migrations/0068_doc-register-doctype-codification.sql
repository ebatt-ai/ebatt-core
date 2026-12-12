-- Migration 0068: doc_register doc_type-CHECK codification (EBATT-324 / P13).
--
-- Removes the doc_type CHECK from doc_register. Prior specs (EBATT-224/0037,
-- EBATT-225/0038, EBATT-221/0050) pre-baked extra doc_type values straight into
-- prod (ebatt-users-v3, later -v4) and skipped the committed CHECK rebuild, so a
-- fresh DB rebuilt from migrations rejected them. Rather than chase prod with an
-- ever-growing superset CHECK (0050 warns a stale rebuild would DROP live
-- values), we drop the CHECK and enforce the vocabulary in the app layer
-- (z.enum(DOC_TYPES_V2) at every insert path: doc-register/save/route.ts,
-- save-deliverable-tool.ts, UploadDocumentModal.tsx). After this, adding a
-- DocType is an enum edit — no migration.
--
-- The rebuilt table reproduces migration 0030's doc_register (0030…:61-96)
-- verbatim EXCEPT the doc_type CHECK is removed: same 12 columns, the
-- originator + current_status CHECKs, both FKs (project_contexts, users),
-- UNIQUE(project_id, doc_number), STRICT, and idx_doc_register_tenant_project.
-- No post-0030 migration adds a doc_register column (verified), so the 12-column
-- INSERT..SELECT copy loses nothing.
--
-- doc_register has SIX committed FK CHILDREN surviving to HEAD (verified via
-- `grep 'REFERENCES doc_register' migrations/`); defer_foreign_keys lets the
-- DROP/RENAME complete under an FK-enabled session:
--   1. doc_versions.doc_id                                  (0030…:120)
--   2. revision_events.doc_id                               (0030…:159)
--   3. expert_requests.doc_register_id                      (0038…:92)
--   4. project_document_uploads.superseded_by_doc_register_id (0051…:17, ON DELETE SET NULL)
--   5. design_package_items.doc_id                          (0023…:32)
--   6. project_knowledge.source_doc_id                      (0023…:47)
-- (0019's doc_versions/revision_events references are superseded by 0030's
-- rebuilds of those tables and do not survive to HEAD.)
--
-- Rollback (mid-rebuild failure): DROP TABLE IF EXISTS doc_register_new; re-run.
-- The old doc_register is untouched until the DROP..;RENAME pair, so a failed
-- rebuild leaves live data intact.

PRAGMA defer_foreign_keys = TRUE;

CREATE TABLE doc_register_new (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'ebatt',
  project_id TEXT NOT NULL,
  doc_number TEXT NOT NULL,
  title TEXT NOT NULL,
  doc_type TEXT NOT NULL,                    -- CHECK removed; app-layer enforced (z.enum(DOC_TYPES_V2))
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

INSERT INTO doc_register_new
  (id, tenant_id, project_id, doc_number, title, doc_type, originator,
   current_rev, current_status, user_id, created_at, updated_at)
SELECT
   id, tenant_id, project_id, doc_number, title, doc_type, originator,
   current_rev, current_status, user_id, created_at, updated_at
  FROM doc_register;

DROP TABLE doc_register;
ALTER TABLE doc_register_new RENAME TO doc_register;

-- Recreate the only committed index that lived on doc_register (0030…:95).
CREATE INDEX IF NOT EXISTS idx_doc_register_tenant_project
  ON doc_register(tenant_id, project_id);
