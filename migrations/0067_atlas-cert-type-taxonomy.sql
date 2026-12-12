-- migrations/0067_atlas-cert-type-taxonomy.sql
-- EBATT-315 Sprint 2: widen atlas_certificates.cert_type 11 -> 17 values, adding
-- the document types the Atlas->catalog promotion path must represent:
-- type_test_report, installation_manual, om_manual, msds, warranty, brochure.
-- Receiver-first: this + the widened /kb Zod receiver deploy BEFORE atlas-agent
-- ATLAS-025 sends the new types (the current z.enum 400s on unknown types).
--
-- Why a table rebuild: SQLite has no ALTER COLUMN to change a CHECK, so the
-- official rebuild applies (CREATE new, copy rows, DROP old, RENAME, reindex).
-- Columns, CHECKs, FKs and the 3 indexes mirror 0053 verbatim (the current live
-- shape: issued_date nullable, epoch sentinels already backfilled to NULL), only
-- cert_type's CHECK list widens. Straight column copy — the 0053 epoch-sentinel
-- backfill (issued_date='1970-01-01' -> NULL) was a one-time job, no CASE re-run.
--
-- Rebuild is safe: no table declares REFERENCES atlas_certificates (0053
-- precedent, re-verified 2026-07-16 — battery_documents from 0066 stores
-- atlas_certificate_id as plain TEXT, no FK, per D-11), so the DROP is not
-- FK-blocked; the parent tables it references (atlas_manufacturers,
-- atlas_products, atlas_citations) stay intact. No PRAGMA toggling (D1 ignores it).
-- Rollback (wrangler splits statements, no cross-statement txn, see 0033a):
--   DROP TABLE IF EXISTS atlas_certificates_new;

CREATE TABLE atlas_certificates_new (
  certificate_id TEXT PRIMARY KEY,
  manufacturer_id TEXT NOT NULL REFERENCES atlas_manufacturers(manufacturer_id),
  product_id TEXT REFERENCES atlas_products(product_id),
  cert_type TEXT NOT NULL CHECK (cert_type IN ('ul_9540','ul_9540a','ul_1973','iec_62619','iec_62620','iec_62133','un_38_3','nfpa_855_compliance','ce','rcm','type_test_report','installation_manual','om_manual','msds','warranty','brochure','other')),
  issuer TEXT NOT NULL,
  issued_date TEXT,                 -- nullable since 0053 (unknown cert date -> NULL)
  expires_date TEXT,
  third_party_witnessed INTEGER NOT NULL DEFAULT 0 CHECK (third_party_witnessed IN (0,1)),
  document_url TEXT,
  citation_id CHAR(64) REFERENCES atlas_citations(citation_id),
  created_at TEXT NOT NULL
);

INSERT INTO atlas_certificates_new
  SELECT certificate_id, manufacturer_id, product_id, cert_type, issuer,
         issued_date, expires_date, third_party_witnessed, document_url,
         citation_id, created_at
  FROM atlas_certificates;

DROP TABLE atlas_certificates;
ALTER TABLE atlas_certificates_new RENAME TO atlas_certificates;

CREATE INDEX idx_atlas_certificates_mfr_type ON atlas_certificates(manufacturer_id, cert_type);
CREATE INDEX idx_atlas_certificates_expires ON atlas_certificates(expires_date);
CREATE INDEX idx_atlas_certificates_type ON atlas_certificates(cert_type);
