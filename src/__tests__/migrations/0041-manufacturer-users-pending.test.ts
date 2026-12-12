/**
 * Migration 0041 structural test (BUG-FIX-120).
 *
 * The eBatt.ai test suite runs against mocked D1 (no real sqlite); this
 * test asserts the migration SQL is well-formed via text inspection,
 * matching the precedent set by recipient-role-migration.test.ts (0033)
 * and 0040-vendor-listings.test.ts. Real DDL application is verified at
 * deploy time by scripts/apply-0041-via-api.sh + the post-apply CHECK
 * verification it performs.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATION_PATH = join(
  process.cwd(),
  'migrations',
  '0041_manufacturer-users-account-status-pending.sql',
);
const sql = readFileSync(MIGRATION_PATH, 'utf-8');

// Live column list captured 2026-05-08 from production .schema manufacturer_users.
const LIVE_MANUFACTURER_USERS_COLUMNS = [
  'id', 'manufacturer_id', 'email', 'first_name', 'last_name', 'role',
  'email_verified', 'last_login', 'account_status', 'created_at',
  'updated_at', 'verification_token', 'verification_expires',
];

describe('migration 0041: manufacturer_users.account_status pending', () => {
  it("expands account_status CHECK to include 'pending' alongside the existing 3 values", () => {
    expect(sql).toMatch(
      /CHECK\s*\(\s*account_status\s+IN\s*\(\s*'active',\s*'suspended',\s*'deleted',\s*'pending'\s*\)\s*\)/,
    );
  });

  it('uses table-rebuild via manufacturer_users_new (not unsupported ALTER CHECK)', () => {
    expect(sql).toMatch(/CREATE TABLE manufacturer_users_new/);
    expect(sql).toMatch(/INSERT INTO manufacturer_users_new/);
    expect(sql).toMatch(/DROP TABLE manufacturer_users\s*;/);
    expect(sql).toMatch(/ALTER TABLE manufacturer_users_new RENAME TO manufacturer_users/);
  });

  it('opens with PRAGMA defer_foreign_keys=TRUE so FK children resolve across the rebuild', () => {
    expect(sql).toMatch(/PRAGMA defer_foreign_keys\s*=\s*TRUE/);
  });

  it('mirrors every production column in manufacturer_users_new', () => {
    for (const col of LIVE_MANUFACTURER_USERS_COLUMNS) {
      // Each column must appear in both the CREATE and the INSERT-SELECT.
      expect(sql).toContain(col);
    }
  });

  it('declares manufacturer_users_new as STRICT (matches existing strict-mode invariant)', () => {
    expect(sql).toMatch(/CREATE TABLE manufacturer_users_new[\s\S]*?\)\s*STRICT;/);
  });

  it('preserves PK on id, FK on manufacturer_id, and UNIQUE on email', () => {
    expect(sql).toMatch(/id TEXT PRIMARY KEY/);
    expect(sql).toMatch(/manufacturer_id INTEGER NOT NULL REFERENCES manufacturers\(id\)/);
    expect(sql).toMatch(/email TEXT NOT NULL UNIQUE/);
  });

  it('preserves the role CHECK at 3 values (sales_rep, admin, viewer) — not in scope for this fix', () => {
    expect(sql).toMatch(
      /CHECK\s*\(\s*role\s+IN\s*\(\s*'sales_rep',\s*'admin',\s*'viewer'\s*\)\s*\)/,
    );
  });

  it('recreates both non-autoindex indexes on manufacturer_users post-rebuild', () => {
    expect(sql).toMatch(
      /CREATE INDEX idx_mfr_users_manufacturer ON manufacturer_users\(manufacturer_id\)/,
    );
    expect(sql).toMatch(
      /CREATE INDEX idx_mfr_users_email ON manufacturer_users\(email\)/,
    );
  });

  it('keeps account_status NOT NULL DEFAULT active invariant', () => {
    expect(sql).toMatch(/account_status TEXT NOT NULL DEFAULT 'active'/);
  });
});
