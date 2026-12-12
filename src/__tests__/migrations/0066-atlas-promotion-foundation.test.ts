/**
 * Migration 0066 structural test (EBATT-315 Sprint 1).
 *
 * Storage foundation for per-product Atlas->catalog promotion:
 *   - 2 additive `batteries` columns (source_atlas_product_id, deactivated_at) + 2 indexes
 *   - 2 additive `atlas_products` provenance columns (source_url, source_pdf_sha256)
 *   - 4 new tables: battery_documents (STRICT, battery family) + atlas_product_curation,
 *     atlas_product_discharge_rates, atlas_promotions (non-STRICT, atlas-overlay family)
 *
 * The eBatt.ai test suite runs against mocked D1 (no real sqlite); this test asserts the
 * migration SQL is well-formed and matches SPEC.md §5 Sprint 1 (additive-only, the two
 * table-family conventions, the D-11 NO-FK-on-atlas_* invariant, the partial unique indexes
 * for battery_id-NULL dedup). Real DDL application + CHECK/unique-index enforcement happen at
 * Runtime Acceptance §8.A step 1 when the Tester runs
 * `wrangler d1 migrations apply ebatt-users-v4 --local` (exit 0 proves the DDL parses + applies)
 * and again at deploy when the Deployer runs `--remote`. Precedent:
 * src/__tests__/migrations/0044-0045-atlas-kb-foundation.test.ts.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const sql = readFileSync(
  join(process.cwd(), 'migrations', '0066_atlas-promotion-foundation.sql'),
  'utf-8',
);

describe('migration 0066: atlas-promotion foundation', () => {
  it('creates all 4 new tables with their key columns', () => {
    expect(sql).toContain('CREATE TABLE battery_documents (');
    expect(sql).toContain('id TEXT PRIMARY KEY');
    expect(sql).toContain('manufacturer_id INTEGER NOT NULL');

    expect(sql).toContain('CREATE TABLE atlas_product_curation (');
    expect(sql).toContain('atlas_product_id TEXT PRIMARY KEY');

    expect(sql).toContain('CREATE TABLE atlas_product_discharge_rates (');
    expect(sql).toContain(
      'PRIMARY KEY (atlas_product_id, end_voltage_vpc, duration_minutes)',
    );

    expect(sql).toContain('CREATE TABLE atlas_promotions (');
    expect(sql).toContain('atlas_manufacturer_id TEXT NOT NULL');
  });

  it('constrains document_type to the 9-value taxonomy CHECK', () => {
    expect(sql).toContain(
      "document_type TEXT NOT NULL CHECK (document_type IN ('datasheet','type_test_report','installation_manual','om_manual','msds','compliance_cert','warranty','brochure','other'))",
    );
  });

  it('dedups battery-scoped documents via table-level UNIQUE constraints', () => {
    expect(sql).toContain('UNIQUE (battery_id, source_url)');
    expect(sql).toContain('UNIQUE (battery_id, sha256)');
  });

  it('dedups manufacturer-level (battery_id NULL) documents via partial unique indexes', () => {
    expect(sql).toContain(
      'CREATE UNIQUE INDEX ux_battdocs_mfr_source_nullbatt ON battery_documents(manufacturer_id, source_url) WHERE battery_id IS NULL',
    );
    expect(sql).toContain(
      'CREATE UNIQUE INDEX ux_battdocs_mfr_sha_nullbatt ON battery_documents(manufacturer_id, sha256) WHERE battery_id IS NULL AND sha256 IS NOT NULL',
    );
  });

  it('adds the two batteries columns as nullable (existing-row compatibility)', () => {
    // Trailing semicolon immediately after the type proves no NOT NULL modifier.
    expect(sql).toContain('ALTER TABLE batteries ADD COLUMN source_atlas_product_id TEXT;');
    expect(sql).toContain('ALTER TABLE batteries ADD COLUMN deactivated_at INTEGER;');
    expect(sql).not.toMatch(/ADD COLUMN source_atlas_product_id TEXT NOT NULL/);
    expect(sql).not.toMatch(/ADD COLUMN deactivated_at INTEGER NOT NULL/);
    expect(sql).toContain('CREATE INDEX idx_batteries_deactivated ON batteries(deactivated_at)');
    expect(sql).toContain(
      'CREATE INDEX idx_batteries_source_atlas ON batteries(source_atlas_product_id)',
    );
  });

  it('declares NO FK REFERENCES on any atlas_* id and NO PRAGMA foreign_keys (D-11)', () => {
    expect(sql).not.toMatch(/REFERENCES\s+atlas_/);
    expect(sql).not.toMatch(/PRAGMA foreign_keys/);
  });

  it('makes battery_documents STRICT with only battery-family FKs', () => {
    expect(sql).toContain(') STRICT;');
    expect(sql).toContain('FOREIGN KEY (manufacturer_id) REFERENCES manufacturers(id)');
    expect(sql).toContain(
      'FOREIGN KEY (battery_id) REFERENCES batteries(id) ON DELETE SET NULL',
    );
  });

  it('adds the two atlas_products provenance columns', () => {
    expect(sql).toContain('ALTER TABLE atlas_products ADD COLUMN source_url TEXT;');
    expect(sql).toContain('ALTER TABLE atlas_products ADD COLUMN source_pdf_sha256 TEXT;');
  });
});
