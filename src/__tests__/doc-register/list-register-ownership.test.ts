/**
 * Ownership-scoped register read in src/lib/doc-register/queries.ts (EBATT-504
 * Sprint 1): `listRegisterForUser`. Exported and still uncalled when this merges —
 * Sprint 2 binds the two AI tools to it, so nothing reaches this SQL at runtime yet.
 *
 * WHAT GREEN HERE PROVES: the exact SQL text handed to `prepare()`, and the order of
 * the values handed to `bind()`.
 *
 * HONEST LIMITATION. D1 is stubbed completely: `all()` returns whatever the test told
 * it to. These cases cannot prove SQLite accepts the statement, that `COALESCE`
 * resolves the owner, or that the LEFT JOINs filter by tenant — a column typo in
 * `pwu.id = pw.user_id` passes every case in this file. That gap is closed only by
 * SPEC §8.A (Sprint 2), which runs the exported production SQL against a real D1.
 *
 * The D1 stub duplicates queries.test.ts:19-42 by design (SPEC §5, plan assumption 5).
 * Do not extract a shared fixture here.
 */
import { describe, it, expect, vi } from 'vitest';
// DOC_REGISTER_OWNER_JOIN / _PREDICATE are deliberately NOT imported: asserting
// sql.includes(THE_CONSTANT) would still pass if the constant itself were wrong.
// Literal text is asserted below.
import { listRegisterForUser } from '@/lib/doc-register/queries';
import type { DocRegisterRow } from '@/lib/doc-register/types';
import type { D1Database } from '@/lib/cloudflare-types';

// Distinct values so any transposition in bind() is detectable.
const TENANT_ID = 'tenant-x';
const PROJECT_ID = 'pc-1';
const USER_ID = 'u-1';
const PREDICATE = 'COALESCE(pc.user_id, pwu.id) = ?';

function createMockDb() {
  const mockAll = vi.fn();
  const mockBind = vi.fn();
  const statement = { bind: mockBind, first: vi.fn(), all: mockAll, run: vi.fn() };
  mockBind.mockReturnValue(statement);
  const mockPrepare = vi.fn().mockReturnValue(statement);
  const db = {
    prepare: mockPrepare,
    dump: vi.fn(),
    batch: vi.fn().mockResolvedValue([]),
    exec: vi.fn(),
  } as unknown as D1Database;
  return { db, mockPrepare, mockBind, mockAll };
}

function row(docNumber: string, docType: string, originator: string): DocRegisterRow {
  return {
    id: `doc-${docNumber}`,
    tenant_id: TENANT_ID,
    project_id: PROJECT_ID,
    doc_number: docNumber,
    title: `Title ${docNumber}`,
    doc_type: docType,
    originator,
    current_rev: 1,
    current_status: 'draft',
    user_id: USER_ID,
    created_at: 1_700_000_000,
    updated_at: 1_700_000_100,
  };
}

describe('listRegisterForUser (EBATT-504)', () => {
  it('should return mapped entries in doc_number order for the owner', async () => {
    const mock = createMockDb();
    mock.mockAll.mockResolvedValue({
      results: [row('DOC-001', 'DRAWING', 'ebatt'), row('DOC-002', 'CALC', 'client')],
    });

    const entries = await listRegisterForUser(mock.db, TENANT_ID, PROJECT_ID, USER_ID);

    expect(entries).toHaveLength(2);
    expect(entries.map((e) => e.docNumber)).toEqual(['DOC-001', 'DOC-002']);
    expect(entries[0]).toMatchObject({
      docType: 'DRAWING',
      originator: 'ebatt',
      tenantId: TENANT_ID,
      projectId: PROJECT_ID,
      userId: USER_ID,
    });
    expect(entries[1].originator).toBe('client');
  });

  it('should issue the dual-namespace ownership statement', async () => {
    const mock = createMockDb();
    mock.mockAll.mockResolvedValue({ results: [] });

    await listRegisterForUser(mock.db, TENANT_ID, PROJECT_ID, USER_ID);

    expect(mock.mockPrepare).toHaveBeenCalledTimes(1);
    const sql: string = mock.mockPrepare.mock.calls[0][0];
    expect(sql.startsWith('SELECT dr.* FROM doc_register dr')).toBe(true);
    expect(sql).not.toContain('SELECT *');
    for (const fragment of [
      'LEFT JOIN project_contexts',
      'LEFT JOIN project_workflows',
      'LEFT JOIN users',
      'pc.tenant_id = ?',
      'pwu.tenant_id = ?',
      'dr.tenant_id = ?',
      'dr.project_id = ?',
      PREDICATE,
    ]) {
      expect(sql).toContain(fragment);
    }
    expect(sql.endsWith('ORDER BY dr.doc_number ASC')).toBe(true);
  });

  it('should bind tenant three times, then project, then user', async () => {
    const mock = createMockDb();
    mock.mockAll.mockResolvedValue({ results: [] });

    await listRegisterForUser(mock.db, TENANT_ID, PROJECT_ID, USER_ID);

    expect(mock.mockBind).toHaveBeenCalledTimes(1);
    expect(mock.mockBind.mock.calls[0]).toEqual([
      TENANT_ID,
      TENANT_ID,
      TENANT_ID,
      PROJECT_ID,
      USER_ID,
    ]);
    const sql: string = mock.mockPrepare.mock.calls[0][0];
    expect((sql.match(/\?/g) ?? []).length).toBe(5);
  });

  it('should apply the ownership predicate unconditionally', async () => {
    const mock = createMockDb();
    mock.mockAll.mockResolvedValue({ results: [] });

    await listRegisterForUser(mock.db, TENANT_ID, 'pc-1', USER_ID);
    await listRegisterForUser(mock.db, TENANT_ID, 'pc-2', USER_ID);

    const [first, second] = mock.mockPrepare.mock.calls.map((c) => c[0] as string);
    expect(second).toBe(first);
    for (const sql of [first, second]) {
      const at = sql.indexOf(PREDICATE);
      expect(at).toBeGreaterThan(sql.indexOf(' WHERE '));
      expect(at).toBeLessThan(sql.indexOf(' ORDER BY '));
    }
  });

  it('should return an empty array when D1 returns no rows', async () => {
    const mock = createMockDb();
    mock.mockAll.mockResolvedValueOnce({ results: [] }).mockResolvedValueOnce({});

    await expect(listRegisterForUser(mock.db, TENANT_ID, PROJECT_ID, USER_ID)).resolves.toEqual([]);
    await expect(listRegisterForUser(mock.db, TENANT_ID, PROJECT_ID, USER_ID)).resolves.toEqual([]);
  });

  it('should throw before querying when tenantId is empty', async () => {
    const mock = createMockDb();

    await expect(listRegisterForUser(mock.db, '', PROJECT_ID, USER_ID)).rejects.toThrow(
      'tenantId is required'
    );
    expect(mock.mockPrepare).not.toHaveBeenCalled();
  });
});
