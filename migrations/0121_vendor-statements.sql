-- migrations/0121_vendor-statements.sql
-- EBATT-884 (programme commercial-rulings-2026-12, CM_S4). Additive only, no CHECK
-- (the 0081 house rule), no DROP, no rebuild and no backfill. No rate, invoice or
-- payment is recorded here: every fee is the constant zero (PRD §3 R3, rulings N3/N4).
CREATE TABLE statement_line_verdicts (
  id TEXT PRIMARY KEY,
  quote_kind TEXT NOT NULL,            -- 'generic' | 'legacy'
  quote_ref TEXT NOT NULL,             -- quotes.id or quote_requests.id
  vendor_kind TEXT NOT NULL,           -- 'org' | 'manufacturer'
  vendor_ref TEXT NOT NULL,            -- organisations.id, or manufacturers.id as text
  vendor_org_id TEXT,                  -- organisations.id when known; NULL for a manufacturer with none
  period TEXT NOT NULL,                -- UTC month, 'YYYY-MM'
  verdict TEXT NOT NULL,               -- 'confirmed' | 'challenged'
  reason TEXT,                         -- required for a challenge, at most 1000 characters in the app
  order_value_minor INTEGER,           -- the value the vendor saw; NULL when never recorded
  currency TEXT NOT NULL,
  fee_minor INTEGER NOT NULL DEFAULT 0, -- the only fee this table may hold
  decided_by TEXT NOT NULL,            -- 'mfr:<id>' for a portal user, or the main-app user id
  decided_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE UNIQUE INDEX idx_statement_verdicts_quote
  ON statement_line_verdicts(quote_kind, quote_ref);
CREATE INDEX idx_statement_verdicts_vendor
  ON statement_line_verdicts(vendor_kind, vendor_ref, period);

CREATE TABLE statement_notices (
  id TEXT PRIMARY KEY,
  vendor_kind TEXT NOT NULL,           -- 'org' | 'manufacturer'
  vendor_ref TEXT NOT NULL,
  vendor_org_id TEXT,
  period TEXT NOT NULL,                -- the month the notice is about
  claimed_at TEXT NOT NULL,            -- when this run claimed the one notice for the period
  sent_at TEXT,                        -- NULL until a send succeeded; never written before the send
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE UNIQUE INDEX idx_statement_notices_vendor_period
  ON statement_notices(vendor_kind, vendor_ref, period);
