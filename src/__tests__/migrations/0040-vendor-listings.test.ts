/**
 * Migration 0040 structural test (EBATT-228a Sprint 1).
 *
 * The eBatt.ai test suite runs against mocked D1 (no real sqlite); this test
 * asserts the migration SQL is well-formed via text inspection. Real DDL
 * application is verified at deploy time by the Deployer running
 *   wrangler d1 execute ebatt-users-v4 --file=migrations/0040_vendor-listings.sql --remote
 * followed by the spot-checks in EBATT-228a SPEC.md §5 Sprint 1 deploy gate.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATION_PATH = join(
  process.cwd(),
  'migrations',
  '0040_vendor-listings.sql',
);
const sql = readFileSync(MIGRATION_PATH, 'utf-8');

describe('migration 0040: vendor portal backend tables', () => {
  it('creates the three vendor_* tables as STRICT', () => {
    expect(sql).toMatch(/CREATE TABLE vendor_listings\b[\s\S]*?\)\s*STRICT;/);
    expect(sql).toMatch(/CREATE TABLE vendor_services\b[\s\S]*?\)\s*STRICT;/);
    expect(sql).toMatch(/CREATE TABLE vendor_leads\b[\s\S]*?\)\s*STRICT;/);
  });

  it('vendor_listings.category CHECK accepts the 4 product enum values and rejects "service"', () => {
    const checkBlock = sql.match(/category TEXT NOT NULL CHECK \(category IN \(([^)]+)\)\)/);
    expect(checkBlock).not.toBeNull();
    const enumBody = checkBlock![1];
    expect(enumBody).toContain("'solar_pv'");
    expect(enumBody).toContain("'battery'");
    expect(enumBody).toContain("'inverter'");
    expect(enumBody).toContain("'generator'");
    expect(enumBody).not.toContain("'service'");
  });

  it('vendor_services.pricing_model CHECK accepts 4 service-pricing values and rejects "unit"', () => {
    const checkBlock = sql.match(/pricing_model TEXT NOT NULL CHECK \(pricing_model IN \(([^)]+)\)\)/);
    expect(checkBlock).not.toBeNull();
    const enumBody = checkBlock![1];
    expect(enumBody).toContain("'hourly'");
    expect(enumBody).toContain("'fixed'");
    expect(enumBody).toContain("'per_kw'");
    expect(enumBody).toContain("'quote_required'");
    expect(enumBody).not.toContain("'unit'");
  });

  it("vendor_leads.status defaults to 'new' and CHECK rejects 'invalid'", () => {
    expect(sql).toMatch(/status TEXT NOT NULL DEFAULT 'new'\s*\n?\s*CHECK \(status IN \(([^)]+)\)\)/);
    const checkBlock = sql.match(/status TEXT NOT NULL DEFAULT 'new'\s*\n?\s*CHECK \(status IN \(([^)]+)\)\)/);
    const enumBody = checkBlock![1];
    expect(enumBody).toContain("'new'");
    expect(enumBody).toContain("'viewed'");
    expect(enumBody).toContain("'contacted'");
    expect(enumBody).toContain("'converted'");
    expect(enumBody).toContain("'declined'");
    expect(enumBody).not.toContain("'invalid'");
  });

  it('vendor_leads.contact_details_json is nullable (no NOT NULL, no DEFAULT — implicit NULL)', () => {
    // Match the column declaration exactly: TEXT alone (no NOT NULL, no DEFAULT).
    expect(sql).toMatch(/contact_details_json TEXT,/);
    expect(sql).not.toMatch(/contact_details_json TEXT NOT NULL/);
    expect(sql).not.toMatch(/contact_details_json TEXT DEFAULT/);
  });

  it('idx_vendor_listings_lookup is a partial index WHERE deleted_at IS NULL on the lookup tuple', () => {
    expect(sql).toMatch(
      /CREATE INDEX idx_vendor_listings_lookup\s*\n?\s*ON vendor_listings \(country_code, region_code, category, status\)\s*\n?\s*WHERE deleted_at IS NULL/,
    );
  });
});
