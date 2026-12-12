-- Migration 0074: ai_message_feedback — per-(message, user) thumbs signal for
-- assistant answers (EBATT-471 / program assistant-feedback-capture P01).
--
-- OFFLINE-ONLY (PRD §0 decision 1, Atlas PRD §6.10(d)). Nothing reads this
-- table to rank, prompt, or score. It feeds admin review and offline eval
-- curation only. No atlas_* table is touched by this migration or the program.
--
-- STRICT, matching the three ai_* tables in 0050 and anon_calc_quota in 0073.
--
-- ON DELETE CASCADE on BOTH parents is load-bearing, not decoration: the daily
-- retention cron (src/lib/cron/sweep-deleted-threads.ts) hard-deletes
-- ai_messages then ai_threads in ONE atomic db.batch. Without the cascade the
-- first vote on a later-deleted thread would fail that batch on the FK and stop
-- the retention sweep for EVERY tenant, 30 days after the fact, silently.
-- EBATT-471 Sprint 3 additionally deletes from this table explicitly in that
-- batch, so the sweep is correct whether or not D1 enforces FKs in a given
-- execution context. Both halves are intentional; do not remove either.
--
-- qualifier is nullable BY DESIGN: a thumbs-up with no reason stores NULL, and
-- a CHECK constraint admits NULL (NULL IN (...) is NULL, not FALSE). Do not add
-- `OR qualifier IS NULL` and do not make the column NOT NULL.
--
-- model_id and surfaced_manufacturers_json are denormalised SNAPSHOTS of the
-- answer as it was voted on. They are written by the P02 route, not derived by
-- a join at read time, because the joined truth can change (a message can be
-- swept) while the feedback row must stay interpretable for eval curation.

CREATE TABLE ai_message_feedback (
  id                          TEXT    PRIMARY KEY,
  tenant_id                   TEXT    NOT NULL,
  user_id                     TEXT    NOT NULL,
  thread_id                   TEXT    NOT NULL,
  message_id                  TEXT    NOT NULL,
  vote                        INTEGER NOT NULL CHECK (vote IN (-1, 1)),
  qualifier                   TEXT    CHECK (qualifier IN
                                        ('wrong_numbers','wrong_source','unhelpful',
                                         'too_long','unsafe','great','other')),
  comment                     TEXT,
  model_id                    TEXT,
  surfaced_manufacturers_json TEXT,
  created_at                  INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at                  INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (message_id, user_id),
  FOREIGN KEY (thread_id)  REFERENCES ai_threads(id)  ON DELETE CASCADE,
  FOREIGN KEY (message_id) REFERENCES ai_messages(id) ON DELETE CASCADE
) STRICT;

-- P05 admin list/aggregate: tenant-scoped, newest first.
CREATE INDEX idx_ai_message_feedback_tenant_created
  ON ai_message_feedback(tenant_id, created_at);

-- P02 GET /api/v1/ai/threads/[id]/feedback rehydration.
CREATE INDEX idx_ai_message_feedback_thread
  ON ai_message_feedback(thread_id);

-- Model attribution on assistant turns. selectModel() (src/lib/ai/model-router.ts)
-- already chooses the model per turn and the chat route logs it; nothing stored it.
-- Nullable with NO default: every pre-0074 row is honestly unknown, and back-filling
-- a guess would make the P05 by-model aggregate silently wrong for historical rows.
ALTER TABLE ai_messages ADD COLUMN model_id TEXT;
