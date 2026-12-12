-- Migration 0116: the buyer's public identity on an RFQ (EBATT-866, programme
-- buyer-identity-loi-2026-12, item P01). SPEC §4.1/§6.
--
-- WHY. A manufacturer may see who is asking (name + company) from the first enquiry, but never the
-- buyer's email, phone, address or user id (PRD §4 B1, OD-5). The snapshot is written once at submit
-- so a later profile edit cannot change what a vendor was shown.
--
-- ADDITIVE ONLY. Two nullable TEXT columns, no rebuild, no backfill, no CHECK, no DEFAULT
-- (migrations/0081:4 house rule). A row written before 0116 reads NULL; the read path renders
-- "Name not given" and never falls back to users.email or the personal organisation name.
-- quote_requests is STRICT (0009/0072); a nullable TEXT column with no default is a valid ADD COLUMN.
--
-- APPLIED BY THE OPERATOR at the deploy gate (migrations/ is a frozen path): confirm that
-- PRAGMA table_info(quote_requests) shows buyer_name and buyer_company before the worker deploys.

ALTER TABLE quote_requests ADD COLUMN buyer_name TEXT;
ALTER TABLE quote_requests ADD COLUMN buyer_company TEXT;
