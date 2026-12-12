/**
 * Tenant-scoping tests for doc-register queries (EBATT-214 Sprint 1).
 *
 * Verifies the NFR-sec-3 IDOR gate: every query in src/lib/doc-register/queries.ts
 * scopes by tenant_id in addition to project_id, and rejects empty/missing
 * tenantId or userId parameters.
 *
 * See spec EBATT-214 §5 Sprint 1 file 4 for the full acceptance criteria
 * (a–e). These tests target the seven exported functions:
 *   getNextDocNumber, createDocInRegister, createDocVersion,
 *   listRegister, getDocWithVersions, transitionDocStatus, getProjectEvents.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  getNextDocNumber,
  createDocInRegister,
  createDocVersion,
  listRegister,
  getDocWithVersions,
  transitionDocStatus,
  getProjectEvents,
} from '@/lib/doc-register/queries';

// --- D1 mock helper (mirrors src/__tests__/doc-register/queries.test.ts) ---

function createMockDb() {
  const mockFirst = vi.fn();
  const mockAll = vi.fn();
  const mockRun = vi.fn();
  const mockBind = vi.fn();

  const statement = {
    bind: mockBind,
    first: mockFirst,
    all: mockAll,
    run: mockRun,
  };

  mockBind.mockReturnValue(statement);

  const db = {
    prepare: vi.fn().mockReturnValue(statement),
    dump: vi.fn(),
    batch: vi.fn().mockResolvedValue([]),
    exec: vi.fn(),
  };

  return { db, mockFirst, mockAll, mockBind };
}

const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';
const PROJECT_ID = 'proj-001';
const USER_ID = 'user-001';
const DOC_ID = 'doc-001';

describe('tenant scoping — listRegister', () => {
  it('passes tenantId to the SELECT WHERE clause', async () => {
    const { db, mockAll, mockBind } = createMockDb();
    mockAll.mockResolvedValueOnce({ results: [] });

    await listRegister(db as never, TENANT_A, PROJECT_ID);

    expect(db.prepare).toHaveBeenCalledTimes(1);
    const sql = db.prepare.mock.calls[0][0];
    expect(sql).toMatch(/tenant_id\s*=\s*\?/i);
    expect(sql).toMatch(/project_id\s*=\s*\?/i);
    expect(mockBind).toHaveBeenCalledWith(TENANT_A, PROJECT_ID);
  });

  it('returns empty when project exists only under another tenant (no rows match)', async () => {
    const { db, mockAll } = createMockDb();
    // tenant_id mismatch → SELECT yields no rows
    mockAll.mockResolvedValueOnce({ results: [] });

    const result = await listRegister(db as never, TENANT_A, PROJECT_ID);

    expect(result).toEqual([]);
  });
});

describe('tenant scoping — getNextDocNumber', () => {
  it('scopes the MAX query by tenant_id and returns 1 when no match', async () => {
    const { db, mockFirst, mockBind } = createMockDb();
    mockFirst.mockResolvedValueOnce({ max_num: null });

    const next = await getNextDocNumber(db as never, TENANT_A, PROJECT_ID);

    expect(next).toBe('DOC-001');
    const sql = db.prepare.mock.calls[0][0];
    expect(sql).toMatch(/tenant_id\s*=\s*\?/i);
    expect(mockBind).toHaveBeenCalledWith(TENANT_A, PROJECT_ID);
  });
});

describe('tenant scoping — createDocInRegister', () => {
  it('rejects when tenantId is empty', async () => {
    const { db } = createMockDb();

    await expect(
      createDocInRegister(db as never, {
        tenantId: '',
        projectId: PROJECT_ID,
        title: 'Sizing',
        docType: 'CALCULATION',
        createdBy: USER_ID,
      }),
    ).rejects.toThrow(/tenant/i);

    expect(db.batch).not.toHaveBeenCalled();
  });

  it('rejects when createdBy (userId) is empty', async () => {
    const { db } = createMockDb();

    await expect(
      createDocInRegister(db as never, {
        tenantId: TENANT_A,
        projectId: PROJECT_ID,
        title: 'Sizing',
        docType: 'CALCULATION',
        createdBy: '',
      }),
    ).rejects.toThrow(/user/i);

    expect(db.batch).not.toHaveBeenCalled();
  });

  it('writes tenant_id and user_id columns into the INSERT batch', async () => {
    const { db, mockFirst } = createMockDb();
    // getNextDocNumber: no existing
    mockFirst.mockResolvedValueOnce({ max_num: null });
    // getLatestEventHash
    mockFirst.mockResolvedValueOnce(null);

    const entry = await createDocInRegister(db as never, {
      tenantId: TENANT_A,
      projectId: PROJECT_ID,
      title: 'Sizing',
      docType: 'CALCULATION',
      createdBy: USER_ID,
    });

    expect(entry.tenantId).toBe(TENANT_A);
    expect(entry.userId).toBe(USER_ID);
    expect(db.batch).toHaveBeenCalledTimes(1);

    const insertSql = db.prepare.mock.calls.find((c) =>
      String(c[0]).includes('INSERT INTO doc_register'),
    )?.[0] as string | undefined;
    expect(insertSql).toBeDefined();
    expect(insertSql!).toMatch(/tenant_id/);
    expect(insertSql!).toMatch(/user_id/);
    expect(insertSql!).not.toMatch(/created_by/);
  });
});

describe('tenant scoping — createDocVersion', () => {
  it('returns TENANT_MISMATCH when parent doc_register row is owned by another tenant', async () => {
    const { db, mockFirst } = createMockDb();
    // SELECT current_rev/current_status returns no row because (tenant_id, id) doesn't match
    mockFirst.mockResolvedValueOnce(null);

    const result = await createDocVersion(db as never, {
      tenantId: TENANT_A,
      docId: DOC_ID,
      projectId: PROJECT_ID,
      sha256: 'a'.repeat(64),
      r2Key: 'objects/aaa',
      fileSizeBytes: 1024,
      filename: 'r.pdf',
      fileType: 'pdf',
      createdBy: USER_ID,
    });

    expect(result.success).toBe(false);
    expect(db.batch).not.toHaveBeenCalled();
  });

  it('writes user_id (not created_by) into the doc_versions INSERT', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ current_rev: 1, current_status: 'S0' });
    mockFirst.mockResolvedValueOnce({ event_hash: 'abc' });

    const result = await createDocVersion(db as never, {
      tenantId: TENANT_A,
      docId: DOC_ID,
      projectId: PROJECT_ID,
      sha256: 'a'.repeat(64),
      r2Key: 'objects/aaa',
      fileSizeBytes: 1024,
      filename: 'r.pdf',
      fileType: 'pdf',
      createdBy: USER_ID,
    });

    expect(result.success).toBe(true);
    const insertSql = db.prepare.mock.calls.find((c) =>
      String(c[0]).includes('INSERT INTO doc_versions'),
    )?.[0] as string | undefined;
    expect(insertSql).toBeDefined();
    expect(insertSql!).toMatch(/user_id/);
    expect(insertSql!).not.toMatch(/created_by/);
  });
});

describe('tenant scoping — getDocWithVersions', () => {
  it('returns null when document is owned by a different tenant', async () => {
    const { db, mockFirst, mockBind } = createMockDb();
    // tenant_id mismatch → first lookup returns null
    mockFirst.mockResolvedValueOnce(null);

    const result = await getDocWithVersions(
      db as never,
      TENANT_A,
      DOC_ID,
      PROJECT_ID,
    );

    expect(result).toBeNull();
    const sql = db.prepare.mock.calls[0][0];
    expect(sql).toMatch(/tenant_id\s*=\s*\?/i);
    // First WHERE binds tenant + id + project
    expect(mockBind).toHaveBeenCalledWith(TENANT_A, DOC_ID, PROJECT_ID);
  });
});

describe('tenant scoping — transitionDocStatus', () => {
  it('returns failure with tenant-mismatch error when doc not in tenant', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(null);

    const result = await transitionDocStatus(
      db as never,
      TENANT_B,
      DOC_ID,
      PROJECT_ID,
      'S1',
      USER_ID,
    );

    expect(result.success).toBe(false);
    expect(result.error).toBeTruthy();
    expect(db.batch).not.toHaveBeenCalled();
  });
});

describe('tenant scoping — getProjectEvents', () => {
  it('filters revision_events by tenant_id', async () => {
    const { db, mockAll, mockBind } = createMockDb();
    mockAll.mockResolvedValueOnce({ results: [] });

    const events = await getProjectEvents(db as never, TENANT_A, PROJECT_ID);

    expect(events).toEqual([]);
    const sql = db.prepare.mock.calls[0][0];
    expect(sql).toMatch(/tenant_id\s*=\s*\?/i);
    expect(mockBind).toHaveBeenCalledWith(TENANT_A, PROJECT_ID);
  });
});
