-- Migration 0055: drop the obsolete project_id -> project_workflows(id) foreign
-- keys on the comms tables `threads` and `messages` (EBATT-269 §8.A follow-up,
-- GitHub #333 root cause).
--
-- WHY. `threads.project_id` and `messages.project_id` are POLYMORPHIC project
-- references, but their FKs only ever pointed at the legacy `project_workflows`
-- table:
--   * the RFI / TQ / clarification surface (src/lib/comms/*) writes
--     project_workflows ids (rfis/route.ts gates on project_workflows.user_id),
--     whereas
--   * the phase-C expert-consult surface (EBATT-225) writes project_contexts ids
--     (expert-queue/[id]/reply/route.ts binds row.project_context_id into BOTH
--     the threads and the messages INSERT).
-- A single-table FK cannot reference both. The expert path therefore violates
-- the FK on every real submit:
--   D1_ERROR: FOREIGN KEY constraint failed (the §8.A happy-path 500, #333) —
-- first on the threads INSERT, then (once threads is fixed) on the messages
-- INSERT. The route author flagged this ("a future migration will realign
-- threads; tests mock the FK away") but the realign never shipped because the
-- column is genuinely polymorphic. Prod evidence at authoring time:
-- project_workflows = 1 row (vestigial), project_contexts = 91, 0 id overlap,
-- threads = 0, messages = 0, expert_requests = 0 — so the bug is latent
-- (feature unused) but certain (the first real expert reply 500s).
--
-- FIX. Drop the project_workflows FK on both tables so project_id is an
-- unconstrained polymorphic project reference. This unblocks BOTH comms
-- sub-surfaces and breaks neither (dropping a constraint cannot fail an insert
-- that previously passed). Everything else — STRICT, every CHECK, columns,
-- defaults, the messages.thread_id -> threads(id) FK, and all indexes — is
-- preserved verbatim from the post-0038 shape.
--
-- SAFETY. SQLite cannot ALTER a FK, so we table-rebuild (scratch + INSERT..SELECT
-- copy + drop + rename + recreate indexes) with FKs deferred — the exact pattern
-- migrations 0037 / 0038 used. With 0 existing rows in either table the copies
-- move nothing; children that FK threads.id / messages.id re-validate at COMMIT
-- under defer_foreign_keys. threads is rebuilt before messages so the
-- messages.thread_id -> threads(id) FK re-resolves to the renamed table.
-- Reversible: re-add each FK by rebuilding with the original
-- `FOREIGN KEY (project_id) REFERENCES project_workflows(id)` line.

PRAGMA defer_foreign_keys = TRUE;

-- ---------------------------------------------------------------------------
-- threads — drop project_id -> project_workflows(id) FK (keep thread_type CHECK).
-- ---------------------------------------------------------------------------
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
  settled_by TEXT
  -- project_workflows FK (0020/0037/0038) intentionally dropped (polymorphic).
) STRICT;

INSERT INTO threads_new
  (id, project_id, thread_type, subject, created_at, created_by, settled_at, settled_by)
SELECT
   id, project_id, thread_type, subject, created_at, created_by, settled_at, settled_by
  FROM threads;

DROP TABLE threads;
ALTER TABLE threads_new RENAME TO threads;

CREATE INDEX idx_threads_project ON threads(project_id);
CREATE INDEX idx_threads_settled
  ON threads(thread_type, settled_at)
  WHERE thread_type = 'VENDOR_CLARIFICATION';

-- ---------------------------------------------------------------------------
-- messages — drop project_id -> project_workflows(id) FK (keep thread_id FK).
-- ---------------------------------------------------------------------------
CREATE TABLE messages_new (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  direction TEXT NOT NULL
    CHECK(direction IN ('INBOUND','OUTBOUND','INTERNAL')),
  channel TEXT NOT NULL
    CHECK(channel IN ('PORTAL','EMAIL','SYSTEM')),
  from_party_id TEXT NOT NULL,
  body TEXT NOT NULL,
  sent_at INTEGER NOT NULL DEFAULT (unixepoch()),
  created_by TEXT NOT NULL,
  in_reply_to_message_id TEXT,
  FOREIGN KEY (thread_id) REFERENCES threads(id)
  -- project_workflows FK (0020) intentionally dropped (polymorphic).
) STRICT;

INSERT INTO messages_new
  (id, thread_id, project_id, direction, channel, from_party_id, body,
   sent_at, created_by, in_reply_to_message_id)
SELECT
   id, thread_id, project_id, direction, channel, from_party_id, body,
   sent_at, created_by, in_reply_to_message_id
  FROM messages;

DROP TABLE messages;
ALTER TABLE messages_new RENAME TO messages;

CREATE INDEX idx_messages_thread ON messages(thread_id);
CREATE INDEX idx_messages_project ON messages(project_id);
