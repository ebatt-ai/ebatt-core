-- Migration 0108: incoterm and origin country on quote replies and offers (EBATT-805, K2.1, OD-6).
--
-- WHY. A manufacturer states the commercial term (Incoterms 2020) and the country of origin of the
-- goods; a later landed-cost step (K2.2) derives the goods value from them instead of assuming it.
-- Four additive, nullable TEXT columns: two on quote_responses (a reply) and two on offers.
--
-- NO DEFAULT, NO CHECK, NO NOT NULL, NO BACKFILL (owner decision OD-6). A legacy row keeps NULL,
-- which means "the vendor stated no term"; the UI renders that as "FOB (assumed)" / "unknown". A
-- DEFAULT 'FOB' would store a term no vendor stated (Claim <-> Effect). Do not add one.
--
-- ADDITIVE AND SAFE ON POPULATED TABLES. quote_responses is STRICT (0009); a nullable TEXT column
-- with no default is supported by ALTER TABLE ADD COLUMN. offers (0099) is not STRICT. Older code
-- ignores the columns, so applying this before the deploy is safe.
--
-- APPLIED BY THE OPERATOR at the deploy gate (migrations/ is a frozen path): confirm that
-- PRAGMA table_info shows the four columns before the worker deploys.
--
-- REVERSE (not required): ALTER TABLE ... DROP COLUMN ... four times; no data loss.

ALTER TABLE quote_responses ADD COLUMN incoterm TEXT;
ALTER TABLE quote_responses ADD COLUMN origin_country TEXT;
ALTER TABLE offers ADD COLUMN incoterm TEXT;
ALTER TABLE offers ADD COLUMN origin_country TEXT;
