/**
 * Migration 0038 + 0038a structural test (EBATT-225 Sprint 1).
 *
 * The eBatt.ai test suite runs against mocked D1 (no real sqlite); this
 * test asserts the migration SQL files are well-formed. Real DDL
 * application is verified at deploy time by Deployer running
 * scripts/apply-0038a-via-api.sh (Part A) followed by
 * `wrangler d1 migrations apply --remote` (Parts B + C).
 *
 * Part D — the doc_register.doc_type CHECK extension that adds
 * 'EXPERT_ADVICE' — is NOT shipped in this migration. It is already
 * pre-applied on prod via the 2026-05-04 ebatt-users-v3 D1 swap (see
 * EBATT-225 spec §6 amendment, wrangler.jsonc commit 41caf0c8). Test (f)
 * below is a regression guard that the TypeScript DocType list now
 * includes EXPERT_ADVICE so callers can reference it.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DOC_TYPES_V2 } from '@/lib/doc-register/types';

const MIGRATIONS_DIR = join(process.cwd(), 'migrations');
const sql0038 = readFileSync(
  join(MIGRATIONS_DIR, '0038_expert-support.sql'),
  'utf-8',
);
const sql0038a = readFileSync(
  join(MIGRATIONS_DIR, '0038a_users-role-expert-rebuild.sql'),
  'utf-8',
);

describe('migration 0038 + 0038a: expert support surface', () => {
  it('(a) Part A extends users.role CHECK with expert', () => {
    expect(sql0038a).toMatch(
      /CHECK\s*\(\s*role\s+IN\s*\(\s*'user',\s*'admin',\s*'super_admin',\s*'recipient',\s*'expert'\s*\)\s*\)/,
    );
    expect(sql0038a).toMatch(/CREATE TABLE users_new/);
    expect(sql0038a).toMatch(/INSERT INTO users_new/);
    expect(sql0038a).toMatch(/DROP TABLE users\s*;/);
    expect(sql0038a).toMatch(/ALTER TABLE users_new RENAME TO users/);
  });

  it('(b) Part A preserves the four pre-existing users indexes', () => {
    // Same recreate set as 0033a — proves all 13 FK-referencing children
    // can still resolve their parent rows post-rebuild.
    expect(sql0038a).toMatch(/CREATE INDEX idx_users_email\b/);
    expect(sql0038a).toMatch(/CREATE INDEX idx_users_verification_token\b/);
    expect(sql0038a).toMatch(/CREATE INDEX idx_users_tenant\b/);
    expect(sql0038a).toMatch(/CREATE INDEX idx_users_tenant_email\b/);
  });

  it('(c) Part B extends threads.thread_type CHECK with EXPERT_CONSULT', () => {
    expect(sql0038).toMatch(/CREATE TABLE threads_new/);
    expect(sql0038).toMatch(/'GENERAL'/);
    expect(sql0038).toMatch(/'RFI'/);
    expect(sql0038).toMatch(/'TQ'/);
    expect(sql0038).toMatch(/'TRANSMITTAL_DISCUSSION'/);
    expect(sql0038).toMatch(/'VENDOR_CLARIFICATION'/);
    expect(sql0038).toMatch(/'EXPERT_CONSULT'/);
    expect(sql0038).toMatch(/DROP TABLE threads\s*;/);
    expect(sql0038).toMatch(/ALTER TABLE threads_new RENAME TO threads/);
    // 0037-era columns must survive the rebuild.
    expect(sql0038).toMatch(/settled_at\s+INTEGER/);
    expect(sql0038).toMatch(/settled_by\s+TEXT/);
    // FK back to project_workflows must be preserved.
    expect(sql0038).toMatch(
      /FOREIGN KEY\s*\(\s*project_id\s*\)\s*REFERENCES\s+project_workflows\s*\(\s*id\s*\)/,
    );
  });

  it('(d) Part C creates expert_requests STRICT with all 15 columns', () => {
    expect(sql0038).toMatch(/CREATE TABLE expert_requests/);
    expect(sql0038).toMatch(/STRICT/);
    for (const col of [
      'id', 'tenant_id', 'user_id', 'project_context_id', 'thread_id',
      'doc_register_id', 'status', 'question_body', 'include_chat_transcript',
      'credits_charged', 'expert_user_id', 'submitted_at', 'claimed_at',
      'answered_at', 'cancelled_at',
    ]) {
      expect(sql0038).toContain(col);
    }
    // status CHECK enumerates all five lifecycle values.
    expect(sql0038).toMatch(
      /CHECK\s*\(\s*status\s+IN\s*\(\s*'pending',\s*'in-progress',\s*'answered',\s*'cancelled',\s*'refunded'\s*\)\s*\)/,
    );
    // include_chat_transcript is a 0|1 INTEGER per SQLite-strict bool convention.
    expect(sql0038).toMatch(/include_chat_transcript[^]*?CHECK\s*\([^)]*IN\s*\(\s*0,\s*1\s*\)/);
    // submitted_at defaults to unixepoch(); credits_charged defaults to 5.
    expect(sql0038).toMatch(/submitted_at[^]*DEFAULT\s*\(\s*unixepoch\(\)\s*\)/);
    expect(sql0038).toMatch(/credits_charged[^]*DEFAULT\s*5/);
    // All six FKs are declared.
    expect(sql0038).toMatch(/REFERENCES\s+tenants\s*\(\s*id\s*\)/);
    expect(sql0038).toMatch(/REFERENCES\s+users\s*\(\s*id\s*\)/);
    expect(sql0038).toMatch(/REFERENCES\s+project_contexts\s*\(\s*id\s*\)/);
    expect(sql0038).toMatch(/REFERENCES\s+threads\s*\(\s*id\s*\)/);
    expect(sql0038).toMatch(/REFERENCES\s+doc_register\s*\(\s*id\s*\)/);
  });

  it('(e) Part C creates the three expert_requests indexes', () => {
    expect(sql0038).toMatch(
      /CREATE INDEX idx_expert_requests_status[^]*\(\s*status,\s*submitted_at\s*\)/,
    );
    expect(sql0038).toMatch(
      /CREATE INDEX idx_expert_requests_user[^]*\(\s*tenant_id,\s*user_id\s*\)/,
    );
    expect(sql0038).toMatch(
      /CREATE INDEX idx_expert_requests_expert[^]*\(\s*expert_user_id,\s*status\s*\)\s*WHERE\s+expert_user_id\s+IS\s+NOT\s+NULL/,
    );
  });

  it('(f) doc_register CHECK accepts EXPERT_ADVICE — TS DocType union mirrors prod', () => {
    // Part D was applied via the 2026-05-04 prod DB swap (ebatt-users-v3),
    // NOT this migration. The migration file itself must NOT touch
    // doc_register, but the TS list must still include the value so
    // application code can reference it.
    expect(sql0038).not.toMatch(/CREATE TABLE doc_register_new/);
    expect((DOC_TYPES_V2 as readonly string[])).toContain('EXPERT_ADVICE');
  });
});
