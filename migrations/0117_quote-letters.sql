-- migrations/0117_quote-letters.sql
-- The versioned Letter of Intent record (EBATT-870, programme buyer-identity-loi-2026-12 P04).
-- One row per quote. quote_id is either a quote_requests id (legacy) or a q_ quotes id, so it is
-- NOT a foreign key: SQLite cannot reference two tables from one column. response_id is the
-- legacy quote_responses id; NULL on the q_ path. Additive only, no CHECK (migrations/0081 house rule).
CREATE TABLE quote_letters (
  id TEXT PRIMARY KEY,
  quote_id TEXT NOT NULL,
  response_id TEXT,
  template_version TEXT NOT NULL,
  body_text TEXT NOT NULL,
  body_sha256 TEXT NOT NULL,
  signatory_name TEXT NOT NULL,
  signatory_title TEXT NOT NULL,
  authority_confirmed INTEGER NOT NULL DEFAULT 0,
  consent_text_version TEXT NOT NULL,
  authorised_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE UNIQUE INDEX idx_quote_letters_quote ON quote_letters(quote_id);
CREATE INDEX idx_quote_letters_response
  ON quote_letters(response_id) WHERE response_id IS NOT NULL;
