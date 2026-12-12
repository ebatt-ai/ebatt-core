/**
 * Migration 0055 structural test (EBATT-269 §8.A follow-up, GitHub #333).
 *
 * Like the other migration tests, this asserts the SQL file is well-formed
 * (the suite runs against mocked D1, not real sqlite). Real DDL application is
 * verified at deploy time by `wrangler d1 migrations apply --remote` and was
 * verified locally end-to-end (the §8.A runtime acceptance reached HTTP 200 only
 * after this migration dropped the FK — see
 * docs/test-plans/EBATT-269-runtime-acceptance.md).
 *
 * Root cause it fixes: `threads.project_id` and `messages.project_id` are
 * POLYMORPHIC project references (the RFI/comms surface writes project_workflows
 * ids; the expert-consult surface writes project_contexts ids), but both columns
 * carried a single-table FK to project_workflows(id). The expert reply route
 * therefore 500'd on the threads INSERT (then the messages INSERT) with
 * `D1_ERROR: FOREIGN KEY constraint failed`. This migration drops those two FKs.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATIONS_DIR = join(process.cwd(), 'migrations');
const sql = readFileSync(
  join(MIGRATIONS_DIR, '0055_threads-drop-project-workflows-fk.sql'),
  'utf-8',
);
// The migration's prose comments legitimately mention project_workflows (the
// FK being dropped + the reversibility note). Assertions about actual DDL run
// against the comment-stripped SQL so they can't false-match the prose.
const ddl = sql.replace(/--[^\n]*/g, '');

describe('migration 0055: drop threads/messages -> project_workflows FK', () => {
  it('(a) rebuilds threads and messages with deferred FKs', () => {
    expect(sql).toMatch(/PRAGMA defer_foreign_keys\s*=\s*TRUE/i);
    expect(sql).toMatch(/CREATE TABLE threads_new/);
    expect(sql).toMatch(/DROP TABLE threads\s*;/);
    expect(sql).toMatch(/ALTER TABLE threads_new RENAME TO threads/);
    expect(sql).toMatch(/CREATE TABLE messages_new/);
    expect(sql).toMatch(/DROP TABLE messages\s*;/);
    expect(sql).toMatch(/ALTER TABLE messages_new RENAME TO messages/);
  });

  it('(b) drops BOTH project_workflows foreign keys (the bug)', () => {
    // The whole point of the migration: no column may FK project_workflows.
    expect(ddl).not.toMatch(/REFERENCES\s+project_workflows/i);
  });

  it('(c) preserves the messages.thread_id -> threads(id) FK', () => {
    expect(sql).toMatch(
      /FOREIGN KEY\s*\(\s*thread_id\s*\)\s*REFERENCES\s+threads\s*\(\s*id\s*\)/,
    );
  });

  it('(d) preserves the threads.thread_type CHECK (incl. EXPERT_CONSULT)', () => {
    for (const v of [
      'GENERAL', 'RFI', 'TQ', 'TRANSMITTAL_DISCUSSION',
      'VENDOR_CLARIFICATION', 'EXPERT_CONSULT',
    ]) {
      expect(sql).toContain(`'${v}'`);
    }
  });

  it('(e) preserves the messages direction/channel CHECKs and columns', () => {
    expect(sql).toMatch(/CHECK\(direction IN \('INBOUND','OUTBOUND','INTERNAL'\)\)/);
    expect(sql).toMatch(/CHECK\(channel IN \('PORTAL','EMAIL','SYSTEM'\)\)/);
    for (const col of [
      'thread_id', 'project_id', 'from_party_id', 'body', 'created_by',
      'in_reply_to_message_id',
    ]) {
      expect(sql).toContain(col);
    }
  });

  it('(f) recreates every index that lived on the rebuilt tables', () => {
    expect(sql).toMatch(/CREATE INDEX idx_threads_project ON threads\(project_id\)/);
    expect(sql).toMatch(/CREATE INDEX idx_threads_settled/);
    expect(sql).toMatch(/CREATE INDEX idx_messages_thread ON messages\(thread_id\)/);
    expect(sql).toMatch(/CREATE INDEX idx_messages_project ON messages\(project_id\)/);
  });

  it('(g) keeps both rebuilt tables STRICT', () => {
    const strictCount = (sql.match(/\)\s*STRICT\s*;/g) ?? []).length;
    expect(strictCount).toBe(2);
  });
});
