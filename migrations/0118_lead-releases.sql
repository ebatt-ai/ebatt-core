-- migrations/0118_lead-releases.sql
-- EBATT-874 (programme buyer-identity-loi-2026-12, P05). Additive only, no CHECK (the 0081
-- house rule), no rebuild and no backfill.
-- lead_releases is the I16 row: one per quote and vendor, written only when the vendor agrees to
-- clause 7. quote_letters gains the buyer details copied into that row, the clause-7 end date and
-- the vendor notification state. Every added column is nullable or has a default, which is a valid
-- ADD COLUMN on the STRICT table created by 0117.
CREATE TABLE lead_releases (
  id TEXT PRIMARY KEY,
  quote_id TEXT NOT NULL,               -- quote_requests id (legacy) or q_ quotes id
  vendor_kind TEXT NOT NULL,            -- 'manufacturer' | 'org'
  vendor_ref TEXT NOT NULL,             -- manufacturers.id as text, or organisations.id
  vendor_org_id TEXT,                   -- organisations.id when known; NULL for a legacy vendor without one
  buyer_name TEXT NOT NULL,
  buyer_company TEXT NOT NULL,
  buyer_email TEXT NOT NULL,
  buyer_address TEXT,                   -- exactly the value the letter printed; NULL when blank
  buyer_phone TEXT,                     -- exactly the value the letter printed; NULL when blank
  consent_text_version TEXT NOT NULL,   -- 'loi-clause7@1'
  agreed_by_name TEXT NOT NULL,
  agreed_by_title TEXT NOT NULL,
  agreed_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE UNIQUE INDEX idx_lead_releases_quote_vendor
  ON lead_releases(quote_id, vendor_kind, vendor_ref);

ALTER TABLE quote_letters ADD COLUMN buyer_name TEXT;
ALTER TABLE quote_letters ADD COLUMN buyer_company TEXT;
ALTER TABLE quote_letters ADD COLUMN buyer_email TEXT;
ALTER TABLE quote_letters ADD COLUMN buyer_address TEXT;
ALTER TABLE quote_letters ADD COLUMN buyer_phone TEXT;
ALTER TABLE quote_letters ADD COLUMN end_date TEXT;
ALTER TABLE quote_letters ADD COLUMN vendor_agreed_at TEXT;
ALTER TABLE quote_letters ADD COLUMN vendor_email_sent_at TEXT;
ALTER TABLE quote_letters ADD COLUMN vendor_email_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE quote_letters ADD COLUMN vendor_email_last_attempt_at TEXT;
ALTER TABLE quote_letters ADD COLUMN vendor_email_last_error TEXT;
ALTER TABLE quote_letters ADD COLUMN vendor_reminder_claimed_at TEXT;
ALTER TABLE quote_letters ADD COLUMN vendor_reminder_sent_at TEXT;
ALTER TABLE quote_letters ADD COLUMN doc_register_id TEXT;
