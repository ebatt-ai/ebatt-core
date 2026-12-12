/**
 * Migration 0068 structural test (EBATT-324 / P13, Sprint 1).
 *
 * Like the other migration tests, this asserts the SQL file is well-formed
 * (the suite runs against mocked D1, not real sqlite). Real DDL application is
 * verified at deploy time by `wrangler d1 migrations apply --remote` and the
 * post-deploy `.schema doc_register` probe (see the §8.A runtime-acceptance
 * split in docs/plans/EBATT-324-Sprint1-implementation-plan.md).
 *
 * What it fixes: prod's doc_register.doc_type CHECK accepts values (QUOTE_RFQ,
 * QUOTE_RESPONSE, VENDOR_CLARIFICATION, EXPERT_ADVICE, FLOOR3D, ELEVATION_2D,
 * CHAT_TRANSCRIPT) that no committed migration adds — they were pre-baked into
 * prod while migrations 0037/0038/0050 skipped the CHECK rebuild. A DB rebuilt
 * from migrations therefore rejected them. Migration 0068 table-rebuilds
 * doc_register (0030's shape verbatim) with the doc_type CHECK REMOVED, moving
 * vocabulary enforcement permanently to the app layer (z.enum(DOC_TYPES_V2)).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATIONS_DIR = join(process.cwd(), 'migrations');
const MIGRATION_PATH = join(
  MIGRATIONS_DIR,
  '0068_doc-register-doctype-codification.sql',
);
const sql = readFileSync(MIGRATION_PATH, 'utf-8');
// EBATT-353: this suite previously also read
// `migrations/0068a_doc-register-doctype-codification.sql` — the out-of-band
// API-apply counterpart described by EBATT-324 seq-7 (commit ef4c8010) as
// applied to LIVE prod via scripts/apply-0068a-via-api.sh, because
// doc_register's live FK-child rows trip D1 error 7500 on the standard split
// `wrangler d1 migrations apply --file=` path. Neither that SQL file nor that
// script was ever committed to this repo (`find`/`git log --all` for '*0068a*'
// both return nothing), so the read threw ENOENT at module scope and the whole
// suite was red. The parity assertions it fed are therefore impossible here and
// have been removed rather than satisfied with a reconstructed file, which would
// assert a prod apply this repo cannot evidence. This suite asserts 0068 only;
// prod's actual doc_register shape remains unverifiable from the repo.
// The migration's prose header legitimately says "Removes the doc_type CHECK".
// Assertions about ABSENCE of DDL run against the comment-stripped SQL so they
// can't false-match the prose; PRESENCE assertions run against raw `sql`.
const ddl = sql.replace(/--[^\n]*/g, '');

// The 12 columns copied verbatim from migration 0030's doc_register (0030…:61-96).
const EXPECTED_COLUMNS = [
  'id', 'tenant_id', 'project_id', 'doc_number', 'title', 'doc_type',
  'originator', 'current_rev', 'current_status', 'user_id',
  'created_at', 'updated_at',
];

describe('migration 0068: doc_register doc_type-CHECK codification', () => {
  it('(1) rebuilds doc_register via a doc_register_new scratch table', () => {
    expect(sql).toMatch(/CREATE TABLE doc_register_new/);
    expect(sql).toMatch(/INSERT INTO doc_register_new/);
    expect(sql).toMatch(/DROP TABLE doc_register\s*;/);
    expect(sql).toMatch(/ALTER TABLE doc_register_new RENAME TO doc_register/);
  });

  it('(2) removes the doc_type CHECK (the whole point of the migration)', () => {
    // Against comment-stripped DDL so the header prose can't false-match.
    expect(ddl).not.toMatch(/CHECK\s*\(\s*doc_type/i);
    // The column still exists, just without a CHECK.
    expect(ddl).toMatch(/doc_type\s+TEXT\s+NOT\s+NULL/i);
  });

  it('(3) preserves the originator and current_status CHECKs verbatim', () => {
    expect(sql).toMatch(
      /CHECK\(originator IN \('USER','SUPPLIER','STAFF','SYSTEM'\)\)/,
    );
    expect(sql).toMatch(
      /CHECK\(current_status IN \('S0','S1','S2','S3','S4','S5'\)\)/,
    );
  });

  it('(4) preserves both FKs, UNIQUE(project_id, doc_number), and STRICT', () => {
    expect(sql).toMatch(
      /FOREIGN KEY \(project_id\) REFERENCES project_contexts\(id\)/,
    );
    expect(sql).toMatch(/FOREIGN KEY \(user_id\) REFERENCES users\(id\)/);
    expect(sql).toMatch(/UNIQUE\(project_id, doc_number\)/);
    expect(sql).toMatch(/\)\s*STRICT\s*;/);
  });

  it('(5) guards with defer_foreign_keys and recreates the tenant/project index', () => {
    expect(sql).toMatch(/PRAGMA defer_foreign_keys\s*=\s*TRUE/i);
    expect(sql).toMatch(
      /CREATE INDEX IF NOT EXISTS idx_doc_register_tenant_project\s+ON doc_register\(tenant_id, project_id\)/,
    );
  });

  it('(6) INSERT..SELECT copies the same 12 columns (round-trip, no data loss)', () => {
    const insertCols = (ddl.match(/INSERT INTO doc_register_new\s*\(([^)]*)\)/i)?.[1] ?? '')
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);
    const selectCols = (ddl.match(/SELECT([\s\S]*?)FROM doc_register\s*;/i)?.[1] ?? '')
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);
    expect(insertCols).toEqual(EXPECTED_COLUMNS);
    expect(selectCols).toEqual(EXPECTED_COLUMNS);
    expect(insertCols).toEqual(selectCols);
  });
});
