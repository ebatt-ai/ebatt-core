-- migrations/0120_usage-events.sql
-- EBATT-883 (programme commercial-rulings-2026-12, CM_S3). Additive only, no CHECK
-- (the 0081 house rule), no DROP, no rebuild and no backfill. No fee, rate or
-- amount is recorded here: these are usage counts, not billing.
CREATE TABLE usage_events (
  id TEXT PRIMARY KEY,
  occurred_at TEXT NOT NULL DEFAULT (datetime('now')),
  kind TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  org_id TEXT,
  user_id TEXT,
  anon_id TEXT,
  segment TEXT NOT NULL,
  synthetic INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE INDEX idx_usage_events_occurred_kind
  ON usage_events(occurred_at, kind);
