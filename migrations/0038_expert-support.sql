-- Migration 0038: Expert Support Surface (EBATT-225 Sprint 1).
--
-- Scope (Parts B + C only):
--   Part B  threads.thread_type CHECK extended with 'EXPERT_CONSULT'.
--   Part C  expert_requests table (the per-request lifecycle row).
--
-- Part A  users.role CHECK extended with 'expert' is shipped as a separate
-- file: migrations/0038a_users-role-expert-rebuild.sql, applied out-of-band
-- via scripts/apply-0038a-via-api.sh because the users-table rebuild has
-- 13 FK-referencing children and wrangler --file= cannot keep
-- PRAGMA defer_foreign_keys=TRUE state across the multi-statement body.
-- (Same pattern as EBATT-217's 0033/0033a split.)
--
-- Part D  doc_register.doc_type CHECK extended with 'EXPERT_ADVICE' is
-- INTENTIONALLY OMITTED. Per EBATT-225 spec §6 amendment (2026-05-04), the
-- prod D1 was swapped to ebatt-users-v3 (id c916f190-8802-4c72-bf47-509f43516b32,
-- worker version 3ec41639-ecb0-47f8-931c-f7c9f1eee4e6, wrangler.jsonc swap in
-- commit 41caf0c8) which pre-bakes EXPERT_ADVICE into the doc_register CHECK.
-- Reapplying that table-rebuild via wrangler would either no-op or trip the
-- same opaque D1 7500 error encountered during the original rebuild attempt.
--
-- Dependency: this migration extends the threads schema introduced by
-- EBATT-224's 0037_quote-clarification-doctypes.sql (which adds the
-- 'VENDOR_CLARIFICATION' value plus settled_at / settled_by columns).
-- 0037 must apply first.

PRAGMA defer_foreign_keys = TRUE;

-- =============================================================================
-- Part B: threads rebuild — append 'EXPERT_CONSULT' to thread_type CHECK.
-- =============================================================================
CREATE TABLE threads_new (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  thread_type TEXT NOT NULL
    CHECK(thread_type IN (
      'GENERAL',
      'RFI',
      'TQ',
      'TRANSMITTAL_DISCUSSION',
      'VENDOR_CLARIFICATION',
      'EXPERT_CONSULT'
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
   id, project_id, thread_type, subject, created_at, created_by, settled_at, settled_by
  FROM threads;

DROP TABLE threads;
ALTER TABLE threads_new RENAME TO threads;

-- Recreate indexes that lived on the rebuilt threads table (per 0020 + 0037).
CREATE INDEX idx_threads_project ON threads(project_id);
CREATE INDEX idx_threads_settled
  ON threads(thread_type, settled_at)
  WHERE thread_type = 'VENDOR_CLARIFICATION';

-- =============================================================================
-- Part C: expert_requests — per-request lifecycle row (FR-exp-1).
-- =============================================================================
CREATE TABLE expert_requests (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  project_context_id TEXT NOT NULL,
  thread_id TEXT,
  doc_register_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending', 'in-progress', 'answered', 'cancelled', 'refunded')),
  question_body TEXT NOT NULL,
  include_chat_transcript INTEGER NOT NULL DEFAULT 0
    CHECK(include_chat_transcript IN (0, 1)),
  credits_charged INTEGER NOT NULL DEFAULT 5,
  expert_user_id TEXT,
  submitted_at INTEGER NOT NULL DEFAULT (unixepoch()),
  claimed_at INTEGER,
  answered_at INTEGER,
  cancelled_at INTEGER,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (project_context_id) REFERENCES project_contexts(id),
  FOREIGN KEY (thread_id) REFERENCES threads(id),
  FOREIGN KEY (doc_register_id) REFERENCES doc_register(id),
  FOREIGN KEY (expert_user_id) REFERENCES users(id)
) STRICT;

CREATE INDEX idx_expert_requests_status
  ON expert_requests(status, submitted_at);
CREATE INDEX idx_expert_requests_user
  ON expert_requests(tenant_id, user_id);
CREATE INDEX idx_expert_requests_expert
  ON expert_requests(expert_user_id, status)
  WHERE expert_user_id IS NOT NULL;
