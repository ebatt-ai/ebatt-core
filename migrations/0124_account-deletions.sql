-- migrations/0124_account-deletions.sql
-- EBATT-889 (programme account-deletion-2026-12, AD_S1). Additive only, no CHECK
-- (the 0081 house rule), no DROP, no ALTER and no backfill. Neither table holds an
-- email or a name: the deletion log records opaque ids, codes and counts only (D-9).
CREATE TABLE account_deletions (
  id TEXT PRIMARY KEY,                 -- 'ad_' || uuid
  subject_kind TEXT NOT NULL,          -- 'user' | 'manufacturer_user'
  subject_id TEXT NOT NULL,
  operator_user_id TEXT NOT NULL,
  status TEXT NOT NULL,                -- previewed | refused | d1_done | complete
  refusal_codes TEXT,                  -- JSON array of codes, no free text
  token_hash TEXT,
  token_expires_at TEXT,
  preview_digest TEXT,
  counts_json TEXT NOT NULL,
  r2_counts_json TEXT,
  override_open_order INTEGER NOT NULL DEFAULT 0,
  override_unspent_credits INTEGER NOT NULL DEFAULT 0,
  previewed_at TEXT NOT NULL,
  executed_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;
CREATE INDEX idx_account_deletions_subject ON account_deletions(subject_kind, subject_id);

CREATE TABLE account_deletion_r2_pending (
  id TEXT PRIMARY KEY,
  deletion_id TEXT NOT NULL,
  bucket TEXT NOT NULL,                -- binding name
  r2_key TEXT NOT NULL,
  kind TEXT NOT NULL,                  -- key | prefix | content
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;
CREATE UNIQUE INDEX idx_account_deletion_r2_pending_key
  ON account_deletion_r2_pending(deletion_id, bucket, r2_key);
