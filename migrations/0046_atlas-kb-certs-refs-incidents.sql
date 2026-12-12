-- migrations/0046_atlas-kb-certs-refs-incidents.sql
-- EBATT-236 Sprint 2: Atlas KB dependent tables (FK tier 2).
--
-- atlas_certificates (§7#3), atlas_reference_projects (§6.3) and
-- atlas_incidents (§6.10g). Columns/types/PK/constraints mirror
-- docs/atlas/SCHEMA-d1.md §2 exactly; table names gain the atlas_ prefix
-- (spec §2 rationale). Each table declares FKs -> atlas_manufacturers /
-- atlas_products / atlas_citations, all created in Sprint 1 (0044-0045).
--
-- Booleans are INTEGER NOT NULL DEFAULT 0 CHECK (col IN (0,1)). No
-- foreign-key pragma toggling (D1 remote API ignores it; FK is enforced by
-- D1 default at apply).

CREATE TABLE atlas_certificates (
  certificate_id TEXT PRIMARY KEY,
  manufacturer_id TEXT NOT NULL REFERENCES atlas_manufacturers(manufacturer_id),
  product_id TEXT REFERENCES atlas_products(product_id),
  cert_type TEXT NOT NULL CHECK (cert_type IN ('ul_9540','ul_9540a','ul_1973','iec_62619','iec_62620','iec_62133','un_38_3','nfpa_855_compliance','ce','rcm','other')),
  issuer TEXT NOT NULL,
  issued_date TEXT NOT NULL,
  expires_date TEXT,
  third_party_witnessed INTEGER NOT NULL DEFAULT 0 CHECK (third_party_witnessed IN (0,1)),
  document_url TEXT,
  citation_id CHAR(64) REFERENCES atlas_citations(citation_id),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_atlas_certificates_mfr_type ON atlas_certificates(manufacturer_id, cert_type);
CREATE INDEX idx_atlas_certificates_expires ON atlas_certificates(expires_date);
CREATE INDEX idx_atlas_certificates_type ON atlas_certificates(cert_type);

CREATE TABLE atlas_reference_projects (
  ref_project_id TEXT PRIMARY KEY,
  manufacturer_id TEXT NOT NULL REFERENCES atlas_manufacturers(manufacturer_id),
  product_id TEXT REFERENCES atlas_products(product_id),
  project_name TEXT NOT NULL,
  deployment_year INTEGER NOT NULL,
  application_type TEXT NOT NULL,
  country TEXT,
  chemistry_at_deployment TEXT NOT NULL,
  citation_id CHAR(64) REFERENCES atlas_citations(citation_id),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_atlas_reference_projects_mfr ON atlas_reference_projects(manufacturer_id);
CREATE INDEX idx_atlas_reference_projects_year_app ON atlas_reference_projects(deployment_year, application_type);

CREATE TABLE atlas_incidents (
  incident_id TEXT PRIMARY KEY,
  manufacturer_id TEXT REFERENCES atlas_manufacturers(manufacturer_id),
  product_id TEXT REFERENCES atlas_products(product_id),
  chemistry TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('catastrophic','major','minor')),
  incident_date TEXT NOT NULL,
  country TEXT,
  description TEXT,
  citation_id CHAR(64) REFERENCES atlas_citations(citation_id),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_atlas_incidents_chem_sev ON atlas_incidents(chemistry, severity);
CREATE INDEX idx_atlas_incidents_date ON atlas_incidents(incident_date);
CREATE INDEX idx_atlas_incidents_mfr ON atlas_incidents(manufacturer_id);
