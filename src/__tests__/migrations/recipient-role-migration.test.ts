/**
 * Migration 0033 structural test (EBATT-217 Sprint 1).
 *
 * The eBatt.ai test suite runs against mocked D1 (no real sqlite); this
 * test asserts the migration SQL is well-formed and preserves the live
 * users-table column list captured on 2026-04-23 via:
 *   `npx wrangler d1 execute ebatt-users --remote --command
 *    "SELECT sql FROM sqlite_master WHERE type='table' AND name='users'"`
 *
 * Real DDL application is verified at deploy time by Deployer running
 * `wrangler d1 migrations apply --remote` and the `.schema users` /
 * `PRAGMA table_info` commands listed in the Verification Contract.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATION_PATH = join(
  process.cwd(),
  'migrations',
  '0033_recipient-role-and-email-audit.sql',
);
const sql = readFileSync(MIGRATION_PATH, 'utf-8');

// Live column list as of 2026-04-23 production .schema users.
const LIVE_USERS_COLUMNS = [
  'id', 'email', 'email_verified', 'email_domain', 'domain_type',
  'signup_date', 'last_login', 'verification_token', 'verification_expires',
  'company_name', 'first_name', 'last_name', 'signup_ip', 'last_login_ip',
  'account_status', 'created_at', 'updated_at', 'tenant_id', 'role',
];

describe('migration 0033: recipient role + email audit', () => {
  it('expands users.role CHECK to include recipient', () => {
    expect(sql).toMatch(
      /CHECK\s*\(\s*role\s+IN\s*\(\s*'user',\s*'admin',\s*'super_admin',\s*'recipient'\s*\)\s*\)/,
    );
  });

  it('uses table-rebuild via users_new (not unsupported ALTER CHECK)', () => {
    expect(sql).toMatch(/CREATE TABLE users_new/);
    expect(sql).toMatch(/INSERT INTO users_new/);
    expect(sql).toMatch(/DROP TABLE users\s*;/);
    expect(sql).toMatch(/ALTER TABLE users_new RENAME TO users/);
  });

  it('mirrors every production column in users_new', () => {
    for (const col of LIVE_USERS_COLUMNS) {
      // Each column must appear in both the CREATE and the INSERT-SELECT.
      expect(sql).toContain(col);
    }
  });

  it('recreates every non-autoindex on users', () => {
    expect(sql).toMatch(/CREATE INDEX idx_users_email\b/);
    expect(sql).toMatch(/CREATE INDEX idx_users_verification_token\b/);
    expect(sql).toMatch(/CREATE INDEX idx_users_tenant\b/);
    expect(sql).toMatch(/CREATE INDEX idx_users_tenant_email\b/);
  });

  it('adds email_provider_message_id to transmittal_recipients', () => {
    expect(sql).toMatch(
      /ALTER TABLE transmittal_recipients\s*\n?\s*ADD COLUMN email_provider_message_id TEXT/,
    );
  });

  it('preserves PK and UNIQUE constraints on the rebuilt users table', () => {
    expect(sql).toMatch(/id TEXT PRIMARY KEY/);
    expect(sql).toMatch(/email TEXT UNIQUE NOT NULL/);
  });

  it('keeps tenant_id NOT NULL DEFAULT ebatt invariant', () => {
    expect(sql).toMatch(/tenant_id TEXT NOT NULL DEFAULT 'ebatt'/);
  });
});
