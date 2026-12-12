/**
 * Migration 0037 structural test (EBATT-224 Sprint 1).
 *
 * The eBatt.ai test suite runs against mocked D1 (no real sqlite); this
 * test asserts the migration SQL is well-formed. Real DDL application
 * is verified at deploy time by Deployer running
 * `wrangler d1 migrations apply --remote` and the post-deploy
 * `.schema threads` / `PRAGMA index_list(threads)` commands.
 *
 * Per the EBATT-224 §6 amendment, the doc_register CHECK extension is
 * already pre-applied in the live ebatt-users-v3 D1, so this migration
 * ships the threads rebuild only (Part B).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATION_PATH = join(
  process.cwd(),
  'migrations',
  '0037_quote-clarification-doctypes.sql',
);
const sql = readFileSync(MIGRATION_PATH, 'utf-8');

describe('migration 0037: vendor-clarification thread support', () => {
  it('rebuilds threads via threads_new (CHECK cannot be ALTERed in SQLite)', () => {
    expect(sql).toMatch(/CREATE TABLE threads_new/);
    expect(sql).toMatch(/INSERT INTO threads_new/);
    expect(sql).toMatch(/DROP TABLE threads\s*;/);
    expect(sql).toMatch(/ALTER TABLE threads_new RENAME TO threads/);
  });

  it('extends thread_type CHECK with VENDOR_CLARIFICATION (preserving existing four)', () => {
    expect(sql).toMatch(
      /CHECK\(thread_type IN \(\s*'GENERAL',\s*'RFI',\s*'TQ',\s*'TRANSMITTAL_DISCUSSION',\s*'VENDOR_CLARIFICATION'\s*\)\)/,
    );
  });

  it('adds nullable settled_at + settled_by columns to the rebuilt threads table', () => {
    expect(sql).toMatch(/settled_at INTEGER,/);
    expect(sql).toMatch(/settled_by TEXT,?/);
    // Backfill SELECT supplies NULL/NULL for the two new columns.
    expect(sql).toMatch(/SELECT\s+id,\s*project_id,\s*thread_type,\s*subject,\s*created_at,\s*created_by,\s*NULL,\s*NULL/);
  });

  it('recreates idx_threads_project + creates idx_threads_settled partial index', () => {
    expect(sql).toMatch(/CREATE INDEX idx_threads_project ON threads\(project_id\)/);
    expect(sql).toMatch(/CREATE INDEX idx_threads_settled\s+ON threads\(thread_type, settled_at\)\s+WHERE thread_type = 'VENDOR_CLARIFICATION'/);
  });

  it('OMITS the doc_register table-rebuild (Part A — pre-applied per §6 amendment)', () => {
    expect(sql).not.toMatch(/CREATE TABLE doc_register_new/);
    expect(sql).not.toMatch(/RENAME TO doc_register/);
  });
});
