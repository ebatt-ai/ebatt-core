-- EBATT-885 Sprint 1. Additive only: one table and one unique index, no CHECK (0081
-- house rule), no ALTER/DROP/rebuild/backfill. The opt-out is per vendor identity,
-- not per notice: a vendor that has stopped the monthly email stays stopped.
CREATE TABLE statement_notice_optouts (
  id TEXT PRIMARY KEY,
  vendor_kind TEXT NOT NULL,            -- 'org' | 'manufacturer'
  vendor_ref TEXT NOT NULL,
  source_notice_id TEXT NOT NULL,       -- the statement_notices.id whose link was used
  opted_out_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE UNIQUE INDEX idx_statement_notice_optouts_vendor
  ON statement_notice_optouts(vendor_kind, vendor_ref);
