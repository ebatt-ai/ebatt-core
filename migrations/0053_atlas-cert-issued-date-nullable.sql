-- migrations/0053_atlas-cert-issued-date-nullable.sql
-- EBATT-243: drop NOT NULL on atlas_certificates.issued_date + backfill epoch
-- sentinels to NULL. eBatt half of the cross-repo epoch-sentinel fix
-- (atlas-agent#53); the atlas-side kb_dump.py change ships only AFTER this
-- migration is live on remote D1.
--
-- Why a table rebuild: SQLite has no ALTER COLUMN DROP NOT NULL, so the
-- official rebuild procedure applies: CREATE new table, copy rows, DROP old,
-- RENAME, recreate indexes. Column list, CHECKs, FKs and the 3 indexes mirror
-- migrations/0046_atlas-kb-certs-refs-incidents.sql verbatim, except
-- issued_date loses NOT NULL.
--
-- Why NO foreign-key pragma toggling: D1 silently ignores
-- PRAGMA foreign_keys = OFF (documented in 0033a), and none is needed here —
-- no table declares REFERENCES atlas_certificates, so the DROP is not blocked
-- by child-table FK enforcement; the parent tables this table references
-- (atlas_manufacturers, atlas_products, atlas_citations) remain intact
-- throughout the rebuild.
--
-- Rollback recipe (if a mid-rebuild failure leaves partial state — wrangler
-- splits multi-statement files into separate requests with no cross-statement
-- transaction, see 0033a):
--   DROP TABLE IF EXISTS atlas_certificates_new;
-- then fix the cause and re-run this file.

CREATE TABLE atlas_certificates_new (
  certificate_id TEXT PRIMARY KEY,
  manufacturer_id TEXT NOT NULL REFERENCES atlas_manufacturers(manufacturer_id),
  product_id TEXT REFERENCES atlas_products(product_id),
  cert_type TEXT NOT NULL CHECK (cert_type IN ('ul_9540','ul_9540a','ul_1973','iec_62619','iec_62620','iec_62133','un_38_3','nfpa_855_compliance','ce','rcm','other')),
  issuer TEXT NOT NULL,
  issued_date TEXT,                 -- was: TEXT NOT NULL
  expires_date TEXT,
  third_party_witnessed INTEGER NOT NULL DEFAULT 0 CHECK (third_party_witnessed IN (0,1)),
  document_url TEXT,
  citation_id CHAR(64) REFERENCES atlas_citations(citation_id),
  created_at TEXT NOT NULL
);

INSERT INTO atlas_certificates_new
  SELECT certificate_id, manufacturer_id, product_id, cert_type, issuer,
         CASE WHEN issued_date='1970-01-01' THEN NULL ELSE issued_date END,  -- backfill epoch sentinel rows -> NULL
         expires_date, third_party_witnessed, document_url, citation_id, created_at
  FROM atlas_certificates;

DROP TABLE atlas_certificates;
ALTER TABLE atlas_certificates_new RENAME TO atlas_certificates;

CREATE INDEX idx_atlas_certificates_mfr_type ON atlas_certificates(manufacturer_id, cert_type);
CREATE INDEX idx_atlas_certificates_expires ON atlas_certificates(expires_date);
CREATE INDEX idx_atlas_certificates_type ON atlas_certificates(cert_type);
