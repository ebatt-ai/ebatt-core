-- Migration 0050: AI chat history tables (EBATT-221 revival) — idempotent CREATE ... IF NOT EXISTS.
--
-- REVIVAL v2.1 (2026-06-02), spec §0 R2/R3 + §2.2 + §6.1:
-- The 3 ai_* tables and every index below ALREADY EXIST on live `ebatt-users-v4`
-- (verified 2026-06-02; the original May-era 0035 was applied to the DB but the
-- code went unmerged). This migration ships every statement as
-- `CREATE TABLE/INDEX IF NOT EXISTS` so it is a NO-OP on current prod v4 and
-- still reproduces the schema on a fresh DB. Additive, idempotent, zero-risk.
--
-- It makes NO `doc_register` change: 'CHAT_TRANSCRIPT' is ALREADY in the live v4
-- `doc_register.doc_type` CHECK (§0 R3). The old v2-era hardcoded doc_register
-- rebuild is intentionally NOT shipped here — its DocType list omitted v4's
-- QUOTE_RFQ/QUOTE_RESPONSE/VENDOR_CLARIFICATION/EXPERT_ADVICE/FLOOR3D/ELEVATION_2D
-- and applying it would DROP those values (a production regression). No 0050a.
--
-- Per-(user_id, project_context_id) chat persistence with summary compaction.
-- Isolated from the transmittal-era `threads`/`messages` tables (0020), which
-- reference the legacy `project_workflows` table and use a transmittal-shaped
-- vocabulary (§2.1).
--
-- Known cosmetic delta vs live v4: live `ai_threads` omits the
-- tenant_id -> tenants(id) FK (the column + tenant-scoped index are present, so
-- it is functionally equivalent). This file carries the canonical §2.2 schema
-- including that FK for fresh-DB reproducibility; do NOT "fix" live with a
-- rebuild (§0 R2).

-- =========================================================================
-- (1) ai_threads — one active chat thread per (user_id, project_context_id).
-- =========================================================================
CREATE TABLE IF NOT EXISTS ai_threads (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  project_context_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK(status IN ('active', 'archived', 'deleted')),
  total_turns INTEGER NOT NULL DEFAULT 0,
  last_compacted_at INTEGER,
  last_message_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  archived_at INTEGER,
  deleted_at INTEGER,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (project_context_id) REFERENCES project_contexts(id)
) STRICT;

-- FR-mem-6 invariant at the DB level: at most one active thread per
-- (user_id, project_context_id). Archived/deleted rows are unconstrained.
CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_threads_active_per_project
  ON ai_threads(user_id, project_context_id)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_ai_threads_tenant_user
  ON ai_threads(tenant_id, user_id);

CREATE INDEX IF NOT EXISTS idx_ai_threads_deleted_sweep
  ON ai_threads(deleted_at)
  WHERE status = 'deleted';

-- =========================================================================
-- (2) ai_messages — per-turn raw rows (user/assistant/tool/system).
-- =========================================================================
CREATE TABLE IF NOT EXISTS ai_messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  turn_index INTEGER NOT NULL,
  role TEXT NOT NULL
    CHECK(role IN ('user', 'assistant', 'tool', 'system')),
  content_json TEXT NOT NULL,
  tool_calls_json TEXT,
  tool_results_json TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (thread_id) REFERENCES ai_threads(id)
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_messages_thread_turn
  ON ai_messages(thread_id, turn_index);

CREATE INDEX IF NOT EXISTS idx_ai_messages_thread_created
  ON ai_messages(thread_id, created_at);

-- =========================================================================
-- (3) ai_thread_checkpoints — compacted summary rows past turn N.
-- =========================================================================
CREATE TABLE IF NOT EXISTS ai_thread_checkpoints (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  through_turn_index INTEGER NOT NULL,
  summary_text TEXT NOT NULL,
  decisions_json TEXT,
  source_turn_count INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (thread_id) REFERENCES ai_threads(id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_ai_thread_checkpoints_thread
  ON ai_thread_checkpoints(thread_id, through_turn_index DESC);
