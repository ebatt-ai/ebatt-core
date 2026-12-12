/**
 * Unit tests for doc-register queries (EBATT-029A Sprint 1).
 * 10 test cases covering CRUD, status transitions, and event chain.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  createDocInRegister,
  createDocVersion,
  listRegister,
  getDocWithVersions,
  transitionDocStatus,
  computeEventHash,
  getProjectEvents,
  getDocumentsByProjectForCard,
} from '@/lib/doc-register/queries';

// --- D1 mock helper ---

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

  return { db, mockFirst, mockAll, mockRun, mockBind };
}

const TENANT_ID = 'ebatt';
const PROJECT_ID = 'proj-001';
const USER_ID = 'user-001';
const DOC_ID = 'doc-001';

describe('createDocInRegister', () => {
  it('should insert document with S0 status and return generated doc_number', async () => {
    const { db, mockFirst } = createMockDb();

    // getNextDocNumber: no existing docs
    mockFirst.mockResolvedValueOnce({ max_num: null });
    // getLatestEventHash: no existing events
    mockFirst.mockResolvedValueOnce(null);

    const result = await createDocInRegister(db as never, {
      tenantId: TENANT_ID,
      projectId: PROJECT_ID,
      title: 'Sizing Calculation',
      docType: 'CALCULATION',
      createdBy: USER_ID,
    });

    expect(result.docNumber).toBe('DOC-001');
    expect(result.currentStatus).toBe('S0');
    expect(result.currentRev).toBe(1);
    expect(result.title).toBe('Sizing Calculation');
    expect(result.docType).toBe('CALCULATION');
    expect(result.originator).toBe('USER');
    expect(db.batch).toHaveBeenCalledTimes(1);
  });
});

describe('createDocVersion', () => {
  it('should insert version with SHA-256 and R2 key, increment current_rev', async () => {
    const { db, mockFirst } = createMockDb();

    // getDoc: existing doc at rev 1
    mockFirst.mockResolvedValueOnce({ current_rev: 1, current_status: 'S0' });
    // getLatestEventHash: existing event
    mockFirst.mockResolvedValueOnce({ event_hash: 'abc123' });

    const result = await createDocVersion(db as never, {
      tenantId: TENANT_ID,
      docId: DOC_ID,
      projectId: PROJECT_ID,
      sha256: 'a'.repeat(64),
      r2Key: 'objects/aaa',
      fileSizeBytes: 1024,
      filename: 'report.pdf',
      fileType: 'pdf',
      changeReason: 'Initial upload',
      createdBy: USER_ID,
    });

    expect(result.success).toBe(true);
    expect(result.version!.revNumber).toBe(2);
    expect(result.version!.sha256).toBe('a'.repeat(64));
    expect(result.version!.status).toBe('S0');
    expect(result.version!.filename).toBe('report.pdf');
    expect(db.batch).toHaveBeenCalledTimes(1);
  });

  it('should reject version creation on S3 (immutable) document', async () => {
    const { db, mockFirst } = createMockDb();

    mockFirst.mockResolvedValueOnce({ current_rev: 3, current_status: 'S3' });

    const result = await createDocVersion(db as never, {
      tenantId: TENANT_ID,
      docId: DOC_ID,
      projectId: PROJECT_ID,
      sha256: 'a'.repeat(64),
      r2Key: 'objects/aaa',
      fileSizeBytes: 1024,
      filename: 'report.pdf',
      fileType: 'pdf',
      createdBy: USER_ID,
    });

    expect(result.success).toBe(false);
    expect(result.error).toBe(
      'Cannot create version: document is in immutable status S3'
    );
    expect(result.version).toBeUndefined();
    expect(db.batch).not.toHaveBeenCalled();
  });

  it('should reject version creation on S5 (archived) document', async () => {
    const { db, mockFirst } = createMockDb();

    mockFirst.mockResolvedValueOnce({ current_rev: 5, current_status: 'S5' });

    const result = await createDocVersion(db as never, {
      tenantId: TENANT_ID,
      docId: DOC_ID,
      projectId: PROJECT_ID,
      sha256: 'b'.repeat(64),
      r2Key: 'objects/bbb',
      fileSizeBytes: 2048,
      filename: 'archived.pdf',
      fileType: 'pdf',
      createdBy: USER_ID,
    });

    expect(result.success).toBe(false);
    expect(result.error).toBe(
      'Cannot create version: document is in immutable status S5'
    );
    expect(db.batch).not.toHaveBeenCalled();
  });

  it('should return error result when document not found', async () => {
    const { db, mockFirst } = createMockDb();

    mockFirst.mockResolvedValueOnce(null);

    const result = await createDocVersion(db as never, {
      tenantId: TENANT_ID,
      docId: 'nonexistent-doc',
      projectId: PROJECT_ID,
      sha256: 'c'.repeat(64),
      r2Key: 'objects/ccc',
      fileSizeBytes: 512,
      filename: 'missing.pdf',
      fileType: 'pdf',
      createdBy: USER_ID,
    });

    expect(result.success).toBe(false);
    expect(result.error).toBe('Document not found');
    expect(result.version).toBeUndefined();
    expect(db.batch).not.toHaveBeenCalled();
  });
});

describe('listRegister', () => {
  it('should return all documents for a project sorted by doc_number', async () => {
    const { db, mockAll } = createMockDb();

    const rows = [
      {
        id: 'doc-001',
        project_id: PROJECT_ID,
        doc_number: 'DOC-001',
        title: 'Sizing Calc',
        doc_type: 'CALCULATION',
        originator: 'USER',
        current_rev: 1,
        current_status: 'S0',
        user_id: USER_ID,
        created_at: 1700000000,
        updated_at: 1700000000,
      },
      {
        id: 'doc-002',
        project_id: PROJECT_ID,
        doc_number: 'DOC-002',
        title: 'RFQ Document',
        doc_type: 'RFQ',
        originator: 'STAFF',
        current_rev: 2,
        current_status: 'S1',
        user_id: USER_ID,
        created_at: 1700000100,
        updated_at: 1700000200,
      },
    ];

    mockAll.mockResolvedValueOnce({ results: rows });

    const result = await listRegister(db as never, TENANT_ID, PROJECT_ID);

    expect(result).toHaveLength(2);
    expect(result[0].docNumber).toBe('DOC-001');
    expect(result[1].docNumber).toBe('DOC-002');
    expect(result[1].docType).toBe('RFQ');
    expect(result[1].originator).toBe('STAFF');
  });
});

describe('getDocWithVersions', () => {
  it('should return document with all revision history', async () => {
    const { db, mockFirst, mockAll } = createMockDb();

    mockFirst.mockResolvedValueOnce({
      id: DOC_ID,
      project_id: PROJECT_ID,
      doc_number: 'DOC-001',
      title: 'Sizing Calc',
      doc_type: 'CALCULATION',
      originator: 'USER',
      current_rev: 2,
      current_status: 'S1',
      created_by: USER_ID,
      created_at: 1700000000,
      updated_at: 1700000200,
    });

    mockAll.mockResolvedValueOnce({
      results: [
        {
          id: 'ver-002',
          doc_id: DOC_ID,
          rev_number: 2,
          status: 'S1',
          sha256: 'b'.repeat(64),
          r2_key: 'objects/bbb',
          file_size_bytes: 2048,
          filename: 'report-v2.pdf',
          file_type: 'pdf',
          change_reason: 'Updated calculations',
          change_category: 'DESIGN_CHANGE',
          is_pro: 0,
          sealed_externally: 0,
          user_id: USER_ID,
          approved_by: null,
          approved_at: null,
          upload_id: null,
          created_at: 1700000200,
        },
        {
          id: 'ver-001',
          doc_id: DOC_ID,
          rev_number: 1,
          status: 'S0',
          sha256: 'a'.repeat(64),
          r2_key: 'objects/aaa',
          file_size_bytes: 1024,
          filename: 'report.pdf',
          file_type: 'pdf',
          change_reason: null,
          change_category: null,
          is_pro: 0,
          sealed_externally: 0,
          user_id: USER_ID,
          approved_by: null,
          approved_at: null,
          upload_id: null,
          created_at: 1700000000,
        },
      ],
    });

    const result = await getDocWithVersions(db as never, TENANT_ID, DOC_ID, PROJECT_ID);

    expect(result).not.toBeNull();
    expect(result!.doc.currentRev).toBe(2);
    expect(result!.doc.currentStatus).toBe('S1');
    expect(result!.versions).toHaveLength(2);
    expect(result!.versions[0].revNumber).toBe(2);
    expect(result!.versions[1].revNumber).toBe(1);
  });
});

describe('transitionDocStatus', () => {
  it('should allow S0→S1 and append event to ledger', async () => {
    const { db, mockFirst } = createMockDb();

    // getDoc
    mockFirst.mockResolvedValueOnce({ current_status: 'S0', current_rev: 1 });
    // getLatestEventHash
    mockFirst.mockResolvedValueOnce(null);

    const result = await transitionDocStatus(
      db as never,
      TENANT_ID,
      DOC_ID,
      PROJECT_ID,
      'S1',
      USER_ID
    );

    expect(result.success).toBe(true);
    expect(result.error).toBeUndefined();
    expect(db.batch).toHaveBeenCalledTimes(1);
    // batch should contain 3 statements: update register, update version, insert event
    const batchArgs = db.batch.mock.calls[0][0];
    expect(batchArgs).toHaveLength(3);
  });

  it('should reject S0→S3 (skip not allowed)', async () => {
    const { db, mockFirst } = createMockDb();

    mockFirst.mockResolvedValueOnce({ current_status: 'S0', current_rev: 1 });

    const result = await transitionDocStatus(
      db as never,
      TENANT_ID,
      DOC_ID,
      PROJECT_ID,
      'S3',
      USER_ID
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe('Cannot transition from S0 to S3');
    expect(db.batch).not.toHaveBeenCalled();
  });

  it('should allow S1→S0 (IFR back to Draft)', async () => {
    const { db, mockFirst } = createMockDb();

    mockFirst.mockResolvedValueOnce({ current_status: 'S1', current_rev: 1 });
    mockFirst.mockResolvedValueOnce(null);

    const result = await transitionDocStatus(
      db as never,
      TENANT_ID,
      DOC_ID,
      PROJECT_ID,
      'S0',
      USER_ID
    );

    expect(result.success).toBe(true);
    expect(db.batch).toHaveBeenCalledTimes(1);
  });

  it('should reject S3→S1 (immutable, cannot go back)', async () => {
    const { db, mockFirst } = createMockDb();

    mockFirst.mockResolvedValueOnce({ current_status: 'S3', current_rev: 3 });

    const result = await transitionDocStatus(
      db as never,
      TENANT_ID,
      DOC_ID,
      PROJECT_ID,
      'S1',
      USER_ID
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe('Cannot transition from S3 to S1');
    expect(db.batch).not.toHaveBeenCalled();
  });
});

describe('computeEventHash', () => {
  it('should produce deterministic SHA-256 from prev_hash + payload', async () => {
    const payload = JSON.stringify({ from: 'S0', to: 'S1', rev: 1 });

    const hash1 = await computeEventHash(null, payload);
    const hash2 = await computeEventHash(null, payload);

    expect(hash1).toBe(hash2);
    expect(hash1).toHaveLength(64);
    expect(hash1).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe('Event chain integrity', () => {
  it('should form valid linked hash chain across 3 sequential events', async () => {
    const payload1 = JSON.stringify({ action: 'create', doc: 'DOC-001' });
    const payload2 = JSON.stringify({ action: 'transition', from: 'S0', to: 'S1' });
    const payload3 = JSON.stringify({ action: 'version', rev: 2 });

    // Event 1: no previous hash
    const hash1 = await computeEventHash(null, payload1);
    expect(hash1).toHaveLength(64);

    // Event 2: chains from event 1
    const hash2 = await computeEventHash(hash1, payload2);
    expect(hash2).toHaveLength(64);
    expect(hash2).not.toBe(hash1);

    // Event 3: chains from event 2
    const hash3 = await computeEventHash(hash2, payload3);
    expect(hash3).toHaveLength(64);
    expect(hash3).not.toBe(hash2);
    expect(hash3).not.toBe(hash1);

    // Verify chain: recomputing with same inputs gives same hashes
    const reHash1 = await computeEventHash(null, payload1);
    const reHash2 = await computeEventHash(reHash1, payload2);
    const reHash3 = await computeEventHash(reHash2, payload3);

    expect(reHash1).toBe(hash1);
    expect(reHash2).toBe(hash2);
    expect(reHash3).toBe(hash3);

    // Tamper detection: altering payload1 breaks the chain
    const tamperedPayload1 = JSON.stringify({ action: 'create', doc: 'DOC-999' });
    const tamperedHash1 = await computeEventHash(null, tamperedPayload1);
    expect(tamperedHash1).not.toBe(hash1);

    // Downstream hashes diverge
    const tamperedHash2 = await computeEventHash(tamperedHash1, payload2);
    expect(tamperedHash2).not.toBe(hash2);
  });
});

// --- EBATT-214 Sprint 4 — getDocumentsByProjectForCard ---

describe('getDocumentsByProjectForCard (EBATT-214 Sprint 4)', () => {
  it('S4-9 excludes S5 (soft-deleted) rows via SQL WHERE clause', async () => {
    const { db, mockAll, mockBind } = createMockDb();
    // The SQL itself enforces `current_status != 'S5'`. The mock returns
    // whatever the DB would — we verify the prepared statement contains
    // the exclusion predicate and the bound args do NOT include S5.
    mockAll.mockResolvedValueOnce({
      results: [
        {
          id: 'doc-a',
          doc_number: 'PRJ-AA-IEEE485-001',
          title: 'Live Calc',
          doc_type: 'IEEE485',
          originator: 'SYSTEM',
          current_rev: 1,
          current_status: 'S1',
          updated_at: 1_700_000_000,
          latest_version_sha256: 'abc',
        },
      ],
    });

    const rows = await getDocumentsByProjectForCard(
      db as never,
      TENANT_ID,
      PROJECT_ID,
    );

    // Assert the SQL excludes S5 — if anyone removes the clause, this breaks.
    const sqlCalls = (db.prepare as ReturnType<typeof vi.fn>).mock.calls;
    const documentsSql = sqlCalls.find(
      (args: unknown[]) =>
        typeof args[0] === 'string' && args[0].includes('FROM doc_register r'),
    );
    expect(documentsSql).toBeTruthy();
    expect(documentsSql![0]).toContain("current_status != 'S5'");
    // And confirm bind order is (tenantId, projectId, limit)
    expect(mockBind).toHaveBeenCalledWith(TENANT_ID, PROJECT_ID, 50);

    expect(rows).toHaveLength(1);
    expect(rows[0].currentStatus).toBe('S1');
    expect(rows[0].revisionLetter).toBe('A');
    // EBATT-337 Sprint 1 (R1): originator flows SELECT -> DbRow -> mapped row,
    // so the Package Builder can classify generated (SYSTEM) vs uploaded.
    expect(documentsSql![0]).toContain('r.originator');
    expect(rows[0].originator).toBe('SYSTEM');
  });

  it('S4-12 tenant isolation: throws on empty tenantId (assertTenantId)', async () => {
    const { db } = createMockDb();
    await expect(
      getDocumentsByProjectForCard(db as never, '', PROJECT_ID),
    ).rejects.toThrow(/tenantId is required/);
  });

  it('S4-12 tenant isolation: binds tenantId to WHERE clause (no cross-tenant leak)', async () => {
    const { db, mockAll, mockBind } = createMockDb();
    mockAll.mockResolvedValueOnce({ results: [] });
    await getDocumentsByProjectForCard(
      db as never,
      'tenant-B',
      PROJECT_ID,
    );
    const sqlCalls = (db.prepare as ReturnType<typeof vi.fn>).mock.calls;
    const documentsSql = sqlCalls.find(
      (args: unknown[]) =>
        typeof args[0] === 'string' && args[0].includes('FROM doc_register r'),
    );
    expect(documentsSql![0]).toContain('r.tenant_id = ?');
    expect(mockBind).toHaveBeenCalledWith('tenant-B', PROJECT_ID, 50);
  });

  it('clamps limit to [1, 500] defensively', async () => {
    const { db, mockAll, mockBind } = createMockDb();
    mockAll.mockResolvedValue({ results: [] });
    await getDocumentsByProjectForCard(db as never, TENANT_ID, PROJECT_ID, {
      limit: 10_000,
    });
    expect(mockBind).toHaveBeenCalledWith(TENANT_ID, PROJECT_ID, 500);
    await getDocumentsByProjectForCard(db as never, TENANT_ID, PROJECT_ID, {
      limit: 0,
    });
    expect(mockBind).toHaveBeenLastCalledWith(TENANT_ID, PROJECT_ID, 1);
  });

  it('latestVersionSha256 empty-string when LEFT JOIN yields null', async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValueOnce({
      results: [
        {
          id: 'doc-a',
          doc_number: 'PRJ-AA-IEEE485-001',
          title: 'No Version',
          doc_type: 'IEEE485',
          current_rev: 2,
          current_status: 'S0',
          updated_at: 1_700_000_000,
          latest_version_sha256: null,
        },
      ],
    });
    const rows = await getDocumentsByProjectForCard(
      db as never,
      TENANT_ID,
      PROJECT_ID,
    );
    expect(rows[0].latestVersionSha256).toBe('');
    expect(rows[0].revisionLetter).toBe('B');
  });

  it.skip('S4-10 p50 <200ms (deferred — no in-memory D1 harness; Tester re-runs against deployed worker)', () => {
    // Benchmark placeholder per plan §Phase 4.4 / Risk R4.
    // Skipped until a D1 in-memory replica harness is available.
  });
});
