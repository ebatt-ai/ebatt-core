/**
 * EBATT-512 Sprint 2 — `assembleProjectContext` ownership gate, in-file owner
 * predicates, and the `getProjectSummary` shared denial. Cases T1–T9 (SPEC §5).
 * Sprint 3 adds T10–T12: the register and knowledge legs read through the
 * ownership-scoped readers, and the unscoped statements are never issued.
 *
 * The REAL function and the REAL readers run against a capturing D1 stub; only
 * `server-only` and `ai` are mocked. Distinct TENANT/USER/PROJECT constants make a
 * bind transposition visible — the ids are adjacent strings and a swap type-checks.
 *
 * HONEST LIMITATION: the stub routes by SQL substring and filters no rows, so green
 * here pins SQL text, bind order and statement count — not that the SQL is valid
 * SQLite or that real rows are denied. That is SPEC §8.A
 * (scripts/verify-ebatt-512-assemble-project-context-ownership-runtime.ts).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('ai', () => ({ tool: (t: unknown) => t }));

import { assembleProjectContext } from '@/lib/ai/project-context';
import { createProjectContextTools } from '@/lib/ai/tools/project-context-tools';
import { buildProjectNotFoundResult } from '@/lib/ai/tools/auth-required';
import type { AIEnv } from '@/lib/ai/provider';
import type { D1Database } from '@/lib/cloudflare-types';
import { testActor } from '@/__tests__/ai/tools/support/test-actor';

const TENANT_ID = 'tenant-512';
const USER_ID = 'user-512';
const PROJECT_ID = 'wf-512';
const OTHER_USER_ID = 'user-other-512';
const CTX = { toolCallId: 't1', messages: [] } as never;
const PC_GATE_SQL = 'SELECT pc.id FROM project_contexts pc WHERE pc.id = ? AND pc.tenant_id = ? AND (pc.user_id = ?)';
const OWNED_TABLES = /project_workflows|project_contexts|project_document_uploads/;
const OWNER_PREDICATE = 'COALESCE(pc.user_id, pwu.id) = ?';
const UNSCOPED_KNOWLEDGE_SQL = 'SELECT * FROM project_knowledge WHERE project_id = ?';
const UNSCOPED_REGISTER_SQL = 'SELECT * FROM doc_register WHERE tenant_id = ?';

interface Captured {
  sql: string;
  binds: unknown[];
}

const WORKFLOW_ROW = {
  id: PROJECT_ID,
  project_type: 'bess',
  workflow_state: 'requirements',
  completed_steps: '[]',
  sizing_result_json: null,
  spatial_result_json: null,
};

let captured: Captured[];
let gateRow: { id: string } | null;
let workflowRow: typeof WORKFLOW_ROW | null;

/** Answers `first()` by SQL: gate (`JOIN users u`), then project_workflows, else null. */
function answerFirst(sql: string): unknown {
  if (sql.includes('JOIN users u')) return gateRow;
  if (sql.includes('FROM project_workflows')) return workflowRow;
  return null;
}

function makeDb(): D1Database {
  const db = {
    prepare(sql: string) {
      const rec: Captured = { sql, binds: [] };
      captured.push(rec);
      const stmt = {
        bind(...b: unknown[]) {
          rec.binds = b;
          return stmt;
        },
        first: async (): Promise<unknown> => answerFirst(sql),
        all: async (): Promise<{ results: unknown[] }> => ({ results: [] }),
      };
      return stmt;
    },
  };
  return db as unknown as D1Database;
}

const bindsOf = (predicate: (sql: string) => boolean): unknown[][] =>
  captured.filter((c) => predicate(c.sql)).map((c) => c.binds);

beforeEach(() => {
  captured = [];
  gateRow = { id: PROJECT_ID };
  workflowRow = WORKFLOW_ROW;
});

describe('assembleProjectContext ownership gate (EBATT-512)', () => {
  it('T1: should prepare exactly one statement when the caller does not own the project', async () => {
    gateRow = null;
    const result = await assembleProjectContext(makeDb(), TENANT_ID, PROJECT_ID, USER_ID);
    expect(result).toBeNull();
    expect(captured).toHaveLength(1);
    expect(captured[0].binds).toEqual([PROJECT_ID, USER_ID, TENANT_ID]);
  });

  it('T2: should do identical work for a nonexistent id and an unowned id', async () => {
    gateRow = null;
    const missing = await assembleProjectContext(makeDb(), TENANT_ID, 'wf-does-not-exist', USER_ID);
    const missingSql = captured.map((c) => c.sql);
    captured = [];
    const unowned = await assembleProjectContext(makeDb(), TENANT_ID, PROJECT_ID, OTHER_USER_ID);
    const unownedSql = captured.map((c) => c.sql);

    expect(missing).toBeNull();
    expect(unowned).toBeNull();
    expect(missingSql).toHaveLength(1);
    expect(unownedSql).toHaveLength(1);
    expect(missingSql[0]).toBe(unownedSql[0]);
  });

  it('T3: should run the gate first and bind the owner predicate on every in-file leg', async () => {
    const result = await assembleProjectContext(makeDb(), TENANT_ID, PROJECT_ID, USER_ID);
    expect(result).not.toBeNull();
    expect(captured[0].sql).toContain('JOIN users u');

    expect(bindsOf((s) => s.startsWith('SELECT id, project_type'))).toEqual([[PROJECT_ID, USER_ID]]);
    expect(bindsOf((s) => s.includes('FROM project_contexts'))).toEqual([
      [PROJECT_ID, TENANT_ID, USER_ID],
      [PROJECT_ID, TENANT_ID, USER_ID],
    ]);
    expect(bindsOf((s) => s.startsWith('SELECT sizing_result_json'))).toEqual([[PROJECT_ID, USER_ID]]);

    const uploads = captured.filter((c) => c.sql.includes('project_document_uploads'));
    expect(uploads).toHaveLength(1);
    expect(uploads[0].sql).toContain('pw.user_id = ?');
    expect(uploads[0].binds).toEqual([PROJECT_ID, USER_ID]);
  });

  it('T4: should bind USER_ID on every statement touching an owner-bearing table', async () => {
    await assembleProjectContext(makeDb(), TENANT_ID, PROJECT_ID, USER_ID);
    const owned = captured.filter((c) => OWNED_TABLES.test(c.sql));
    expect(owned.length).toBeGreaterThan(0);
    for (const c of owned) {
      expect(c.binds, c.sql).toContain(USER_ID);
    }
  });

  it('T5: should return null when the workflow row disappears after the gate', async () => {
    workflowRow = null;
    const result = await assembleProjectContext(makeDb(), TENANT_ID, PROJECT_ID, USER_ID);
    expect(result).toBeNull();
    expect(captured[0].sql).toContain('JOIN users u');
  });

  it('T6: should prepare zero statements when userId is empty', async () => {
    const result = await assembleProjectContext(makeDb(), TENANT_ID, PROJECT_ID, '');
    expect(result).toBeNull();
    expect(captured).toHaveLength(0);
  });
});

describe('getProjectSummary binding (EBATT-512)', () => {
  const tools = (userId?: string) =>
    createProjectContextTools({ DB: makeDb() } as unknown as AIEnv, testActor(userId, TENANT_ID));

  it('T7: should return the shared not-found value and pass the factory ids to the gate', async () => {
    gateRow = null;
    const result = await tools(USER_ID).getProjectSummary.execute!({ projectId: PROJECT_ID }, CTX);
    expect(result).toEqual(buildProjectNotFoundResult(PROJECT_ID));
    expect(Object.keys(result as object).sort()).toEqual(['error', 'projectId']);
    expect(captured[0].binds).toEqual([PROJECT_ID, USER_ID, TENANT_ID]);
  });

  it('T8: should return the summary with no project_contexts tool-level gate', async () => {
    const result = (await tools(USER_ID).getProjectSummary.execute!(
      { projectId: PROJECT_ID },
      CTX,
    )) as Record<string, unknown>;
    expect(result).toHaveProperty('projectName', 'bess');
    expect(result).toHaveProperty('phase', 'requirements');
    expect(result).not.toHaveProperty('error');
    expect(captured.some((c) => c.sql === PC_GATE_SQL)).toBe(false);
  });

  it('T9: should refuse an unauthenticated caller without preparing a statement', async () => {
    const result = await tools(undefined).getProjectSummary.execute!({ projectId: PROJECT_ID }, CTX);
    expect(result).toEqual({ error: 'Authentication required' });
    expect(captured).toHaveLength(0);
  });
});

describe('delegated legs through ownership-scoped readers (EBATT-512 Sprint 3)', () => {
  it('T10: should read project_knowledge through the owner-scoped reader', async () => {
    await assembleProjectContext(makeDb(), TENANT_ID, PROJECT_ID, USER_ID);
    const knowledge = captured.filter((c) => c.sql.includes('FROM project_knowledge pk'));
    expect(knowledge).toHaveLength(1);
    expect(knowledge[0].sql).toContain(OWNER_PREDICATE);
    expect(knowledge[0].binds).toEqual([TENANT_ID, TENANT_ID, PROJECT_ID, USER_ID]);
  });

  it('T11: should read doc_register through the owner-scoped reader', async () => {
    await assembleProjectContext(makeDb(), TENANT_ID, PROJECT_ID, USER_ID);
    // Prefix, not `includes`: the expert-advice leg also reads `FROM doc_register dr`.
    const register = captured.filter((c) => c.sql.startsWith('SELECT dr.* FROM doc_register dr'));
    expect(register).toHaveLength(1);
    expect(register[0].sql).toContain(OWNER_PREDICATE);
    expect(register[0].binds).toEqual([TENANT_ID, TENANT_ID, TENANT_ID, PROJECT_ID, USER_ID]);
  });

  it('T12: should never issue the unscoped knowledge or register statement', async () => {
    await assembleProjectContext(makeDb(), TENANT_ID, PROJECT_ID, USER_ID);
    expect(captured.some((c) => c.sql.startsWith(UNSCOPED_KNOWLEDGE_SQL))).toBe(false);
    expect(captured.some((c) => c.sql.startsWith(UNSCOPED_REGISTER_SQL))).toBe(false);
  });
});
