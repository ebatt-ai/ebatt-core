-- migrations/0123_statement-verdict-history.sql
-- EBATT-888 (programme tidy-ups-2026-12, TU_S2). Additive only, no CHECK (the 0081 house
-- rule), no DROP and no backfill. History is stored, never returned to an operator here.
CREATE TABLE statement_line_verdict_history (
  id TEXT PRIMARY KEY,
  verdict_id TEXT NOT NULL,            -- statement_line_verdicts.id of the answer
  quote_kind TEXT NOT NULL,            -- 'generic' | 'legacy'
  quote_ref TEXT NOT NULL,             -- quotes.id or quote_requests.id
  vendor_kind TEXT NOT NULL,           -- 'org' | 'manufacturer'
  vendor_ref TEXT NOT NULL,            -- organisations.id, or manufacturers.id as text
  period TEXT NOT NULL,                -- UTC month, 'YYYY-MM'
  verdict TEXT NOT NULL,               -- 'confirmed' | 'challenged'
  reason TEXT,                         -- the trimmed challenge reason, NULL for a confirmation
  order_value_minor INTEGER,           -- the value the vendor saw; NULL when never recorded
  currency TEXT NOT NULL,              -- matches statement_line_verdicts.currency
  fee_minor INTEGER NOT NULL DEFAULT 0, -- the only fee this table may hold
  decided_by TEXT NOT NULL,            -- 'mfr:<id>' for a portal user, or the main-app user id
  decided_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE INDEX idx_statement_verdict_history_quote
  ON statement_line_verdict_history(quote_kind, quote_ref, decided_at);
