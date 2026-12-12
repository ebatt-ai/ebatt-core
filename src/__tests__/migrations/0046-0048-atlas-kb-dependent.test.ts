/**
 * Migrations 0046 + 0047 + 0048 structural test (EBATT-236 Sprint 2).
 *
 * Atlas KB dependent tables (FK tier 2-3):
 *   0046 — atlas_certificates, atlas_reference_projects, atlas_incidents
 *          (each FK -> atlas_manufacturers / atlas_products / atlas_citations)
 *   0047 — atlas_confidence_scores (FK -> atlas_manufacturers/products),
 *          atlas_confidence_components (FK -> atlas_confidence_scores)
 *   0048 — atlas_audit_log (FK -> atlas_citations)
 *
 * The eBatt.ai test suite runs against mocked D1 (no real sqlite); this
 * test asserts the migration SQL is well-formed and matches spec §6.1
 * (atlas_ prefix, FK declaration order, CHECK enums, booleans as
 * INTEGER ... CHECK (col IN (0,1)), no PRAGMA foreign_keys). Real DDL
 * application + PRAGMA foreign_key_list verification happen at deploy time
 * when the Deployer runs `wrangler d1 migrations apply ebatt-users-v4 --remote`.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const sql0046 = readFileSync(
  join(process.cwd(), 'migrations', '0046_atlas-kb-certs-refs-incidents.sql'),
  'utf-8',
);
const sql0047 = readFileSync(
  join(process.cwd(), 'migrations', '0047_atlas-kb-confidence.sql'),
  'utf-8',
);
const sql0048 = readFileSync(
  join(process.cwd(), 'migrations', '0048_atlas-kb-audit-log.sql'),
  'utf-8',
);

describe('migration 0046: atlas_certificates + atlas_reference_projects + atlas_incidents', () => {
  it('creates atlas_certificates with the atlas_ prefix and TEXT PK', () => {
    expect(sql0046).toMatch(/CREATE TABLE atlas_certificates \(/);
    expect(sql0046).toMatch(/certificate_id TEXT PRIMARY KEY/);
  });

  it('declares atlas_certificates FKs to atlas_manufacturers, atlas_products and atlas_citations', () => {
    expect(sql0046).toMatch(
      /manufacturer_id TEXT NOT NULL REFERENCES atlas_manufacturers\(manufacturer_id\)/,
    );
    expect(sql0046).toMatch(
      /product_id TEXT REFERENCES atlas_products\(product_id\)/,
    );
    expect(sql0046).toMatch(
      /citation_id CHAR\(64\) REFERENCES atlas_citations\(citation_id\)/,
    );
  });

  it('constrains cert_type to the SCHEMA-d1 enum set', () => {
    expect(sql0046).toMatch(
      /cert_type TEXT NOT NULL CHECK \(cert_type IN \('ul_9540','ul_9540a','ul_1973','iec_62619','iec_62620','iec_62133','un_38_3','nfpa_855_compliance','ce','rcm','other'\)\)/,
    );
  });

  it('declares third_party_witnessed as a 0/1 INTEGER boolean', () => {
    expect(sql0046).toMatch(
      /third_party_witnessed INTEGER NOT NULL DEFAULT 0 CHECK \(third_party_witnessed IN \(0,1\)\)/,
    );
  });

  it('creates the three atlas_certificates indexes', () => {
    expect(sql0046).toMatch(
      /CREATE INDEX idx_atlas_certificates_mfr_type ON atlas_certificates\(manufacturer_id, cert_type\)/,
    );
    expect(sql0046).toMatch(
      /CREATE INDEX idx_atlas_certificates_expires ON atlas_certificates\(expires_date\)/,
    );
    expect(sql0046).toMatch(
      /CREATE INDEX idx_atlas_certificates_type ON atlas_certificates\(cert_type\)/,
    );
  });

  it('creates atlas_reference_projects with FKs and an INTEGER deployment_year', () => {
    expect(sql0046).toMatch(/CREATE TABLE atlas_reference_projects \(/);
    expect(sql0046).toMatch(/ref_project_id TEXT PRIMARY KEY/);
    expect(sql0046).toMatch(/deployment_year INTEGER NOT NULL/);
  });

  it('creates the two atlas_reference_projects indexes', () => {
    expect(sql0046).toMatch(
      /CREATE INDEX idx_atlas_reference_projects_mfr ON atlas_reference_projects\(manufacturer_id\)/,
    );
    expect(sql0046).toMatch(
      /CREATE INDEX idx_atlas_reference_projects_year_app ON atlas_reference_projects\(deployment_year, application_type\)/,
    );
  });

  it('creates atlas_incidents with a nullable manufacturer_id FK and a severity enum', () => {
    expect(sql0046).toMatch(/CREATE TABLE atlas_incidents \(/);
    expect(sql0046).toMatch(/incident_id TEXT PRIMARY KEY/);
    expect(sql0046).toMatch(
      /manufacturer_id TEXT REFERENCES atlas_manufacturers\(manufacturer_id\)/,
    );
    expect(sql0046).toMatch(
      /severity TEXT NOT NULL CHECK \(severity IN \('catastrophic','major','minor'\)\)/,
    );
  });

  it('creates the three atlas_incidents indexes', () => {
    expect(sql0046).toMatch(
      /CREATE INDEX idx_atlas_incidents_chem_sev ON atlas_incidents\(chemistry, severity\)/,
    );
    expect(sql0046).toMatch(
      /CREATE INDEX idx_atlas_incidents_date ON atlas_incidents\(incident_date\)/,
    );
    expect(sql0046).toMatch(
      /CREATE INDEX idx_atlas_incidents_mfr ON atlas_incidents\(manufacturer_id\)/,
    );
  });

  it('does NOT use PRAGMA foreign_keys (D1 remote API ignores it)', () => {
    expect(sql0046).not.toMatch(/PRAGMA foreign_keys/);
  });
});

describe('migration 0047: atlas_confidence_scores + atlas_confidence_components', () => {
  it('creates atlas_confidence_scores with the atlas_ prefix and TEXT PK', () => {
    expect(sql0047).toMatch(/CREATE TABLE atlas_confidence_scores \(/);
    expect(sql0047).toMatch(/score_id TEXT PRIMARY KEY/);
  });

  it('declares nullable FKs to atlas_manufacturers and atlas_products', () => {
    expect(sql0047).toMatch(
      /manufacturer_id TEXT REFERENCES atlas_manufacturers\(manufacturer_id\)/,
    );
    expect(sql0047).toMatch(
      /product_id TEXT REFERENCES atlas_products\(product_id\)/,
    );
  });

  it('carries the score_value 0-100 CHECK', () => {
    expect(sql0047).toMatch(
      /score_value REAL NOT NULL CHECK \(score_value >= 0 AND score_value <= 100\)/,
    );
  });

  it('carries the exactly-one-of (manufacturer_id, product_id) CHECK', () => {
    expect(sql0047).toMatch(
      /CHECK \(\(manufacturer_id IS NULL\) <> \(product_id IS NULL\)\)/,
    );
  });

  it('creates the three atlas_confidence_scores indexes', () => {
    expect(sql0047).toMatch(
      /CREATE INDEX idx_atlas_confidence_scores_mfr ON atlas_confidence_scores\(manufacturer_id, computed_at\)/,
    );
    expect(sql0047).toMatch(
      /CREATE INDEX idx_atlas_confidence_scores_product ON atlas_confidence_scores\(product_id, computed_at\)/,
    );
    expect(sql0047).toMatch(
      /CREATE INDEX idx_atlas_confidence_scores_decay ON atlas_confidence_scores\(next_decay_check\)/,
    );
  });

  it('creates atlas_confidence_components with an FK to atlas_confidence_scores', () => {
    expect(sql0047).toMatch(/CREATE TABLE atlas_confidence_components \(/);
    expect(sql0047).toMatch(/component_id TEXT PRIMARY KEY/);
    expect(sql0047).toMatch(
      /score_id TEXT NOT NULL REFERENCES atlas_confidence_scores\(score_id\)/,
    );
  });

  it('declares the FK parent (atlas_confidence_scores) before the child (atlas_confidence_components)', () => {
    const parentIdx = sql0047.indexOf('CREATE TABLE atlas_confidence_scores');
    const childIdx = sql0047.indexOf('CREATE TABLE atlas_confidence_components');
    expect(parentIdx).toBeGreaterThanOrEqual(0);
    expect(childIdx).toBeGreaterThan(parentIdx);
  });

  it('constrains component_name to the PRD §6.3 canonical 6-name vocabulary', () => {
    expect(sql0047).toMatch(
      /component_name TEXT NOT NULL CHECK \(component_name IN \('reference_projects','compliance_certificates','manufacturer_tier','field_failure_record','data_freshness','verified_user_evidence'\)\)/,
    );
  });

  it('does NOT use the stale SCHEMA-d1 component names (field_reports/independent_sources/incident_record)', () => {
    expect(sql0047).not.toMatch(/field_reports/);
    expect(sql0047).not.toMatch(/independent_sources/);
    expect(sql0047).not.toMatch(/incident_record/);
  });

  it('creates the atlas_confidence_components index', () => {
    expect(sql0047).toMatch(
      /CREATE INDEX idx_atlas_confidence_components_score ON atlas_confidence_components\(score_id\)/,
    );
  });

  it('does NOT use PRAGMA foreign_keys (D1 remote API ignores it)', () => {
    expect(sql0047).not.toMatch(/PRAGMA foreign_keys/);
  });
});

describe('migration 0048: atlas_audit_log', () => {
  it('creates atlas_audit_log with the atlas_ prefix and TEXT PK', () => {
    expect(sql0048).toMatch(/CREATE TABLE atlas_audit_log \(/);
    expect(sql0048).toMatch(/log_id TEXT PRIMARY KEY/);
  });

  it('constrains entity_type and action to the SCHEMA-d1 enum sets', () => {
    expect(sql0048).toMatch(
      /entity_type TEXT NOT NULL CHECK \(entity_type IN \('manufacturer','product','certificate','reference_project','incident','confidence_score','prompt_version','eval_run'\)\)/,
    );
    expect(sql0048).toMatch(
      /action TEXT NOT NULL CHECK \(action IN \('create','update','delete','approve','reject','decay_recompute'\)\)/,
    );
  });

  it('declares an FK from citation_id to atlas_citations', () => {
    expect(sql0048).toMatch(
      /citation_id CHAR\(64\) REFERENCES atlas_citations\(citation_id\)/,
    );
  });

  it('creates the three atlas_audit_log indexes', () => {
    expect(sql0048).toMatch(
      /CREATE INDEX idx_atlas_audit_log_entity ON atlas_audit_log\(entity_type, entity_id, created_at\)/,
    );
    expect(sql0048).toMatch(
      /CREATE INDEX idx_atlas_audit_log_actor ON atlas_audit_log\(actor, created_at\)/,
    );
    expect(sql0048).toMatch(
      /CREATE INDEX idx_atlas_audit_log_action ON atlas_audit_log\(action, created_at\)/,
    );
  });

  it('does NOT use PRAGMA foreign_keys (D1 remote API ignores it)', () => {
    expect(sql0048).not.toMatch(/PRAGMA foreign_keys/);
  });
});
