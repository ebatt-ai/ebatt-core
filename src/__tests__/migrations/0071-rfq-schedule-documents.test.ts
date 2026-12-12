/**
 * Migration 0071 structural test (EBATT-333, Sprint 1).
 *
 * Like the other migration tests, this asserts the SQL file is well-formed
 * (the suite runs against mocked D1, not real sqlite). Real DDL application is
 * verified at deploy time by `wrangler d1 migrations apply --remote` and the
 * post-deploy `SELECT sql FROM sqlite_master WHERE name='rfq_schedule_documents'`
 * probe (see the §8.A runtime-acceptance split in
 * docs/plans/EBATT-333-Sprint1-implementation-plan.md).
 *
 * What it adds: rfq_schedule_documents — the additive link table that ties a
 * doc_register schedule document (doc_type='TECH_SCHEDULE') to an RFQ
 * (quote_requests) and, for completed returns, to the responding vendor
 * (manufacturers). Fresh CREATE TABLE referencing pre-existing parents — no
 * rebuild, so none of the 0068-class defer_foreign_keys / error-7500 concerns.
 *
 * NOTE: EBATT-333 §6 named this migration 0070, but 0070 was taken by EBATT-330
 * (project-context-dc-system-result) before this landed; it is renumbered 0071.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATION_PATH = join(
  process.cwd(),
  'migrations',
  '0071_rfq-schedule-documents.sql',
);
const sql = readFileSync(MIGRATION_PATH, 'utf-8');
// The prose header legitimately mentions "manufacturer_id NULL" and the
// 'blank'/'completed' literals. Assertions about ABSENCE of DDL run against the
// comment-stripped SQL so they can't false-match the header; PRESENCE
// assertions run against raw `sql`.
const ddl = sql.replace(/--[^\n]*/g, '');

// The 7 columns from EBATT-333 §6.
const EXPECTED_COLUMNS = [
  'id',
  'quote_request_id',
  'manufacturer_id',
  'doc_id',
  'direction',
  'created_by',
  'created_at',
];

describe('migration 0071: rfq_schedule_documents link table', () => {
  it('(1) creates the rfq_schedule_documents table as STRICT', () => {
    expect(sql).toMatch(/CREATE TABLE rfq_schedule_documents/);
    expect(sql).toMatch(/\)\s*STRICT\s*;/);
  });

  it('(2) declares all 7 columns', () => {
    // Against comment-stripped DDL so the header prose can't false-match.
    expect(ddl).toMatch(/\bid TEXT PRIMARY KEY/);
    expect(ddl).toMatch(/quote_request_id TEXT NOT NULL/);
    expect(ddl).toMatch(/manufacturer_id INTEGER/);
    expect(ddl).toMatch(/doc_id TEXT NOT NULL/);
    expect(ddl).toMatch(/direction TEXT NOT NULL/);
    expect(ddl).toMatch(/created_by TEXT NOT NULL/);
    expect(ddl).toMatch(/created_at INTEGER NOT NULL DEFAULT \(unixepoch\(\)\)/);
    // Sanity: every expected column name is present in the DDL.
    for (const col of EXPECTED_COLUMNS) {
      expect(ddl).toContain(col);
    }
  });

  it("(3) constrains direction to CHECK ('blank', 'completed')", () => {
    expect(sql).toMatch(
      /CHECK\s*\(\s*direction\s+IN\s*\(\s*'blank'\s*,\s*'completed'\s*\)\s*\)/,
    );
  });

  it('(4) references all three FK parents (quote_requests, manufacturers, doc_register)', () => {
    expect(ddl).toMatch(/REFERENCES quote_requests\(id\)/);
    expect(ddl).toMatch(/REFERENCES manufacturers\(id\)/);
    expect(ddl).toMatch(/REFERENCES doc_register\(id\)/);
  });

  it('(5) makes manufacturer_id nullable while quote_request_id and doc_id are NOT NULL', () => {
    // manufacturer_id is the only FK column without NOT NULL (blanks are RFQ-wide).
    const mfrLine = ddl.match(/manufacturer_id[^\n,]*/)?.[0] ?? '';
    expect(mfrLine).toMatch(/INTEGER REFERENCES manufacturers\(id\)/);
    expect(mfrLine).not.toMatch(/NOT NULL/);
    // The two required FK columns keep NOT NULL.
    expect(ddl).toMatch(/quote_request_id TEXT NOT NULL REFERENCES quote_requests\(id\)/);
    expect(ddl).toMatch(/doc_id TEXT NOT NULL REFERENCES doc_register\(id\)/);
  });

  it('(6) creates both indexes with the documented shapes', () => {
    expect(sql).toMatch(
      /CREATE INDEX idx_rfq_sched_rfq ON rfq_schedule_documents\(quote_request_id\)/,
    );
    expect(sql).toMatch(
      /CREATE INDEX idx_rfq_sched_vendor ON rfq_schedule_documents\(quote_request_id, manufacturer_id\)/,
    );
  });
});
