-- Migration 0037: Vendor-clarification thread support (EBATT-224 Sprint 1).
--
-- Part B only: extend `threads.thread_type` CHECK with `VENDOR_CLARIFICATION`
-- and add nullable `settled_at`/`settled_by` columns + the
-- `idx_threads_settled` partial index.
--
-- Part A (the `doc_register.doc_type` CHECK extension that adds
-- `QUOTE_RFQ`, `QUOTE_RESPONSE`, `VENDOR_CLARIFICATION`) is intentionally
-- omitted here: per the EBATT-224 §6 amendment dated 2026-05-04, that CHECK
-- is already pre-baked into the live `ebatt-users-v3` D1 (id
-- `c916f190-8802-4c72-bf47-509f43516b32`, swapped in commit 41caf0c8).
-- Re-applying it via wrangler would no-op at best and trip the same opaque
-- D1 7500 error at worst, so we ship only the threads rebuild here.
--
-- The threads rebuild has FK children (`messages.thread_id`,
-- `rfis.thread_id`). Wrangler applies migrations with foreign-key
-- enforcement off, so the DROP/RENAME pair completes cleanly; we still
-- guard with `PRAGMA defer_foreign_keys=TRUE` for any operator running
-- this against a session with FKs enabled.
--
-- Rollback recipe (if mid-rebuild failure):
--   DROP TABLE IF EXISTS threads_new;
-- then re-run this migration.

PRAGMA defer_foreign_keys = TRUE;

CREATE TABLE threads_new (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  thread_type TEXT NOT NULL
    CHECK(thread_type IN (
      'GENERAL',
      'RFI',
      'TQ',
      'TRANSMITTAL_DISCUSSION',
      'VENDOR_CLARIFICATION'
    )),
  subject TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  created_by TEXT NOT NULL,
  settled_at INTEGER,
  settled_by TEXT,
  FOREIGN KEY (project_id) REFERENCES project_workflows(id)
) STRICT;

INSERT INTO threads_new
  (id, project_id, thread_type, subject, created_at, created_by, settled_at, settled_by)
SELECT
   id, project_id, thread_type, subject, created_at, created_by, NULL, NULL
  FROM threads;

DROP TABLE threads;
ALTER TABLE threads_new RENAME TO threads;

-- Recreate the pre-existing project index from migration 0020.
CREATE INDEX idx_threads_project ON threads(project_id);

-- New partial index for the auto-settle cron's stale-thread scan
-- (EBATT-224 Sprint 3 — `auto-settle-stale-clarifications`).
CREATE INDEX idx_threads_settled
  ON threads(thread_type, settled_at)
  WHERE thread_type = 'VENDOR_CLARIFICATION';
