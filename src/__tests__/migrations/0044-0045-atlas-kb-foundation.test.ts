/**
 * Migrations 0044 + 0045 structural test (EBATT-236 Sprint 1).
 *
 * Atlas KB foundation tables (FK tier 0-1):
 *   0044 — atlas_citations, atlas_evidence_chunks (FK -> atlas_citations)
 *   0045 — atlas_manufacturers, atlas_products (FK -> atlas_manufacturers)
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

const sql0044 = readFileSync(
  join(process.cwd(), 'migrations', '0044_atlas-kb-citations-chunks.sql'),
  'utf-8',
);
const sql0045 = readFileSync(
  join(process.cwd(), 'migrations', '0045_atlas-kb-manufacturers-products.sql'),
  'utf-8',
);

describe('migration 0044: atlas_citations + atlas_evidence_chunks', () => {
  it('creates atlas_citations with the atlas_ prefix and CHAR(64) PK', () => {
    expect(sql0044).toMatch(/CREATE TABLE atlas_citations \(/);
    expect(sql0044).toMatch(/citation_id CHAR\(64\) PRIMARY KEY/);
  });

  it('constrains source_class and content_type to the SCHEMA-d1 enum sets', () => {
    expect(sql0044).toMatch(
      /source_class TEXT NOT NULL CHECK \(source_class IN \('manufacturer_self','marketing','certifier','news','incident_report','field_engineer','peer_reviewed','standards_body','regulator'\)\)/,
    );
    expect(sql0044).toMatch(
      /content_type TEXT NOT NULL CHECK \(content_type IN \('datasheet','certificate','press_release','forum','whitepaper','incident','test_report','standards_doc','audit_report'\)\)/,
    );
  });

  it('declares issuer_verified as a 0/1 INTEGER boolean', () => {
    expect(sql0044).toMatch(
      /issuer_verified INTEGER NOT NULL DEFAULT 0 CHECK \(issuer_verified IN \(0,1\)\)/,
    );
  });

  it('creates the four atlas_citations indexes', () => {
    expect(sql0044).toMatch(
      /CREATE INDEX idx_atlas_citations_source_url ON atlas_citations\(source_url\)/,
    );
    expect(sql0044).toMatch(
      /CREATE INDEX idx_atlas_citations_type_class ON atlas_citations\(content_type, source_class\)/,
    );
    expect(sql0044).toMatch(
      /CREATE INDEX idx_atlas_citations_retrieved ON atlas_citations\(retrieved_at\)/,
    );
    expect(sql0044).toMatch(
      /CREATE INDEX idx_atlas_citations_issuer ON atlas_citations\(issuer_verified\)/,
    );
  });

  it('creates atlas_evidence_chunks with an FK to atlas_citations', () => {
    expect(sql0044).toMatch(/CREATE TABLE atlas_evidence_chunks \(/);
    expect(sql0044).toMatch(
      /citation_id CHAR\(64\) NOT NULL REFERENCES atlas_citations\(citation_id\)/,
    );
  });

  it('declares the FK parent (atlas_citations) before the child (atlas_evidence_chunks)', () => {
    const parentIdx = sql0044.indexOf('CREATE TABLE atlas_citations');
    const childIdx = sql0044.indexOf('CREATE TABLE atlas_evidence_chunks');
    expect(parentIdx).toBeGreaterThanOrEqual(0);
    expect(childIdx).toBeGreaterThan(parentIdx);
  });

  it('creates the two atlas_evidence_chunks indexes', () => {
    expect(sql0044).toMatch(
      /CREATE INDEX idx_atlas_evidence_chunks_citation ON atlas_evidence_chunks\(citation_id\)/,
    );
    expect(sql0044).toMatch(
      /CREATE INDEX idx_atlas_evidence_chunks_model ON atlas_evidence_chunks\(embedding_model, indexed_at\)/,
    );
  });

  it('does NOT use PRAGMA foreign_keys (D1 remote API ignores it)', () => {
    expect(sql0044).not.toMatch(/PRAGMA foreign_keys/);
  });
});

describe('migration 0045: atlas_manufacturers + atlas_products', () => {
  it('creates atlas_manufacturers with the atlas_ prefix and TEXT PK', () => {
    expect(sql0045).toMatch(/CREATE TABLE atlas_manufacturers \(/);
    expect(sql0045).toMatch(/manufacturer_id TEXT PRIMARY KEY/);
  });

  it('declares source_balance_satisfied as a 0/1 INTEGER boolean', () => {
    expect(sql0045).toMatch(
      /source_balance_satisfied INTEGER NOT NULL DEFAULT 0 CHECK \(source_balance_satisfied IN \(0,1\)\)/,
    );
  });

  it('creates the three atlas_manufacturers indexes', () => {
    expect(sql0045).toMatch(
      /CREATE INDEX idx_atlas_manufacturers_stage ON atlas_manufacturers\(crm_stage, atlas_stage\)/,
    );
    expect(sql0045).toMatch(
      /CREATE INDEX idx_atlas_manufacturers_region ON atlas_manufacturers\(region\)/,
    );
    expect(sql0045).toMatch(
      /CREATE INDEX idx_atlas_manufacturers_name ON atlas_manufacturers\(name\)/,
    );
  });

  it('creates atlas_products with an FK to atlas_manufacturers', () => {
    expect(sql0045).toMatch(/CREATE TABLE atlas_products \(/);
    expect(sql0045).toMatch(
      /manufacturer_id TEXT NOT NULL REFERENCES atlas_manufacturers\(manufacturer_id\)/,
    );
  });

  it('declares the FK parent (atlas_manufacturers) before the child (atlas_products)', () => {
    const parentIdx = sql0045.indexOf('CREATE TABLE atlas_manufacturers');
    const childIdx = sql0045.indexOf('CREATE TABLE atlas_products');
    expect(parentIdx).toBeGreaterThanOrEqual(0);
    expect(childIdx).toBeGreaterThan(parentIdx);
  });

  it('constrains chemistry, application_type and form_factor to the SCHEMA-d1 enum sets', () => {
    expect(sql0045).toMatch(
      /chemistry TEXT NOT NULL CHECK \(chemistry IN \('lead_acid','vrla','lifepo4','nmc','lto','sodium_ion','nickel_cadmium','flow_vanadium','flow_iron','other'\)\)/,
    );
    expect(sql0045).toMatch(
      /application_type TEXT NOT NULL CHECK \(application_type IN \('telecom_dc','data_centre_ups','substation_backup','off_grid','solar_storage_hybrid','building_backup'\)\)/,
    );
    expect(sql0045).toMatch(
      /form_factor TEXT CHECK \(form_factor IN \('cell','block','module','cabinet','rack'\)\)/,
    );
  });

  it('creates the three atlas_products indexes', () => {
    expect(sql0045).toMatch(
      /CREATE INDEX idx_atlas_products_manufacturer ON atlas_products\(manufacturer_id\)/,
    );
    expect(sql0045).toMatch(
      /CREATE INDEX idx_atlas_products_chem_app ON atlas_products\(chemistry, application_type\)/,
    );
    expect(sql0045).toMatch(
      /CREATE INDEX idx_atlas_products_model ON atlas_products\(model_number\)/,
    );
  });

  it('does NOT use PRAGMA foreign_keys (D1 remote API ignores it)', () => {
    expect(sql0045).not.toMatch(/PRAGMA foreign_keys/);
  });
});
