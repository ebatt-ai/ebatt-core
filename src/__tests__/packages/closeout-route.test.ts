/**
 * Unit tests for POST/GET /api/v1/packages/closeout route (EBATT-029C Sprint 3).
 * Tests: auth, ownership, empty register, sync ZIP assembly, event chain in manifest,
 * register CSVs in ZIP, GET job status, GET without jobId.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// --- Mock dependencies ---

const mockAuthenticateRequest = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuthenticateRequest(...args),
}));

const mockGetDocFilesForPackage = vi.fn();
const mockBuildManifest = vi.fn();
const mockAssemblePackageZip = vi.fn();
const mockBuildRegisterCsvs = vi.fn();
const mockCreateJob = vi.fn();
const mockCompleteJob = vi.fn();
const mockFailJob = vi.fn();
const mockGetJob = vi.fn();

vi.mock('@/lib/packages', () => ({
  getDocFilesForPackage: (...args: unknown[]) => mockGetDocFilesForPackage(...args),
  buildManifest: (...args: unknown[]) => mockBuildManifest(...args),
  assemblePackageZip: (...args: unknown[]) => mockAssemblePackageZip(...args),
  buildRegisterCsvs: (...args: unknown[]) => mockBuildRegisterCsvs(...args),
  createJob: (...args: unknown[]) => mockCreateJob(...args),
  completeJob: (...args: unknown[]) => mockCompleteJob(...args),
  failJob: (...args: unknown[]) => mockFailJob(...args),
  getJob: (...args: unknown[]) => mockGetJob(...args),
}));

const mockVerifyEventChain = vi.fn();
const mockGetLatestEventHash = vi.fn();

vi.mock('@/lib/doc-register/event-ledger', () => ({
  verifyEventChainForUser: (...args: unknown[]) => mockVerifyEventChain(...args),
  getLatestEventHash: (...args: unknown[]) => mockGetLatestEventHash(...args),
}));

const PROJECT_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const USER_ID = 'user-001';
const TENANT_ID = 'tenant-001';
const JOB_ID = '11111111-2222-4333-8444-555555555555';

// --- Mock env ---

function createMockDb() {
  const mockFirst = vi.fn();
  const mockAll = vi.fn();
  const mockBind = vi.fn();
  const statement = { bind: mockBind, first: mockFirst, all: mockAll, run: vi.fn() };
  mockBind.mockReturnValue(statement);
  return {
    db: { prepare: vi.fn().mockReturnValue(statement), dump: vi.fn(), batch: vi.fn(), exec: vi.fn() },
    mockFirst,
  };
}

function setupEnv(db: ReturnType<typeof createMockDb>['db']) {
  (globalThis as any)[Symbol.for('__cloudflare-context__')] = {
    env: { DB: db, PROJECT_DOCS: {} },
  };
}

function makeRequest(method: string, body?: object, searchParams?: string): Request {
  const url = `https://ebatt.ai/api/v1/packages/closeout${searchParams ? `?${searchParams}` : ''}`;
  const init: RequestInit = { method };
  if (body) {
    init.body = JSON.stringify(body);
    init.headers = { 'Content-Type': 'application/json' };
  }
  return new Request(url, init);
}

function mockAuthSuccess() {
  mockAuthenticateRequest.mockResolvedValue({
    success: true,
    // tenantId is always populated in production by resolveTenant; the re-keyed
    // route (EBATT-332) reads auth.context.tenantId, so the mock must include it
    // or the route would bind `undefined` and the test would false-green.
    context: { userId: USER_ID, tenantId: TENANT_ID },
  });
}

function mockAuthFailure() {
  mockAuthenticateRequest.mockResolvedValue({
    success: false,
    error: 'Unauthorized',
    status: 401,
  });
}

describe('POST /api/v1/packages/closeout', () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    vi.resetAllMocks();
    db = createMockDb();
    setupEnv(db.db);
  });

  it('returns 401 without auth', async () => {
    mockAuthFailure();

    const { POST } = await import('@/app/api/v1/packages/closeout/route');
    const res = await POST(makeRequest('POST', { projectId: PROJECT_ID }) as any);
    const data = await res.json();

    expect(res.status).toBe(401);
    expect(data.success).toBe(false);
  });

  it('returns 403 for non-owner', async () => {
    mockAuthSuccess();
    db.mockFirst.mockResolvedValue(null); // ownership check fails

    const { POST } = await import('@/app/api/v1/packages/closeout/route');
    const res = await POST(makeRequest('POST', { projectId: PROJECT_ID }) as any);
    const data = await res.json();

    expect(res.status).toBe(403);
    expect(data.success).toBe(false);
  });

  it('gates ownership against project_contexts (not project_workflows) and 403s a cross-tenant caller', async () => {
    mockAuthSuccess();
    // Cross-tenant / non-owner: the tenant-scoped ownership SELECT returns no row.
    db.mockFirst.mockResolvedValue(null);

    const { POST } = await import('@/app/api/v1/packages/closeout/route');
    const res = await POST(makeRequest('POST', { projectId: PROJECT_ID }) as any);

    expect(res.status).toBe(403);

    // The ownership check must target the canonical project_contexts table
    // (re-keyed in EBATT-332 Sprint 1), never the legacy project_workflows.
    const preparedSql = (db.db.prepare as any).mock.calls.map((c: unknown[]) => c[0]);
    const ownershipSql = preparedSql.find(
      (s: string) => typeof s === 'string' && /FROM\s+project_contexts/i.test(s),
    );
    expect(ownershipSql).toBeDefined();
    expect(ownershipSql).toContain('tenant_id');
    expect(preparedSql.some((s: string) => /project_workflows/i.test(s))).toBe(false);
  });

  it('returns 400 for empty register', async () => {
    mockAuthSuccess();
    db.mockFirst.mockResolvedValue({ id: PROJECT_ID }); // ownership passes
    mockGetDocFilesForPackage.mockResolvedValue([]);

    const { POST } = await import('@/app/api/v1/packages/closeout/route');
    const res = await POST(makeRequest('POST', { projectId: PROJECT_ID }) as any);
    const data = await res.json();

    expect(res.status).toBe(400);
    expect(data.error.message).toContain('No documents');
  });

  it('returns ZIP for project with documents (sync path)', async () => {
    mockAuthSuccess();
    db.mockFirst.mockResolvedValue({ id: PROJECT_ID });

    const mockDocs = [
      {
        id: 'doc-1', projectId: PROJECT_ID, docNumber: 'DOC-001',
        title: 'Test', docType: 'CALCULATION', currentRev: 1,
        currentStatus: 'S0', sha256: 'abc', r2Key: 'objects/abc',
        fileSizeBytes: 500, filename: 'test.pdf', fileType: 'application/pdf',
        revNumber: 1,
      },
    ];
    mockGetDocFilesForPackage.mockResolvedValue(mockDocs);
    mockVerifyEventChain.mockResolvedValue({ valid: true, eventsChecked: 3 });
    mockGetLatestEventHash.mockResolvedValue('hash123');
    mockBuildRegisterCsvs.mockResolvedValue(new Map());

    const mockManifest = {
      projectId: PROJECT_ID,
      packageType: 'FULL_PROJECT',
      generatedAt: new Date().toISOString(),
      documentCount: 1,
      totalSizeBytes: 500,
      files: [],
      registers: [],
      eventChainValid: true,
      latestEventHash: 'hash123',
    };
    mockBuildManifest.mockReturnValue(mockManifest);

    const zipData = new Uint8Array([80, 75, 3, 4]); // PK header
    Object.defineProperty(zipData, 'buffer', { value: zipData.buffer });
    mockAssemblePackageZip.mockResolvedValue(zipData);

    const { POST } = await import('@/app/api/v1/packages/closeout/route');
    const res = await POST(makeRequest('POST', { projectId: PROJECT_ID }) as any);

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/zip');
    expect(res.headers.get('Content-Disposition')).toContain('closeout-package.zip');
  });

  it('includes event chain verification in manifest call', async () => {
    mockAuthSuccess();
    db.mockFirst.mockResolvedValue({ id: PROJECT_ID });

    const mockDocs = [
      {
        id: 'doc-1', projectId: PROJECT_ID, docNumber: 'DOC-001',
        title: 'Test', docType: 'CALCULATION', currentRev: 1,
        currentStatus: 'S0', sha256: 'abc', r2Key: 'objects/abc',
        fileSizeBytes: 500, filename: 'test.pdf', fileType: 'application/pdf',
        revNumber: 1,
      },
    ];
    mockGetDocFilesForPackage.mockResolvedValue(mockDocs);
    mockVerifyEventChain.mockResolvedValue({ valid: false, eventsChecked: 5, brokenAt: 'evt-3' });
    mockGetLatestEventHash.mockResolvedValue('hash456');
    mockBuildRegisterCsvs.mockResolvedValue(new Map());
    mockBuildManifest.mockReturnValue({ files: [], registers: [] });
    mockAssemblePackageZip.mockResolvedValue(new Uint8Array([80, 75, 3, 4]));

    const { POST } = await import('@/app/api/v1/packages/closeout/route');
    await POST(makeRequest('POST', { projectId: PROJECT_ID }) as any);

    // Verify buildManifest was called with chain params
    expect(mockBuildManifest).toHaveBeenCalledWith(
      PROJECT_ID,
      'FULL_PROJECT',
      mockDocs,
      [],
      { eventChainValid: false, latestEventHash: 'hash456' },
    );
    // T11 (EBATT-513): the ownership-scoped ledger read gets the caller's own
    // tenant and user, in (tenantId, projectId, userId) order. A transposition
    // type-checks but would deny the owner and report an empty chain as valid.
    expect(mockVerifyEventChain).toHaveBeenCalledWith(db.db, TENANT_ID, PROJECT_ID, USER_ID);
  });

  it('includes register CSVs in ZIP assembly call', async () => {
    mockAuthSuccess();
    db.mockFirst.mockResolvedValue({ id: PROJECT_ID });

    const mockDocs = [
      {
        id: 'doc-1', projectId: PROJECT_ID, docNumber: 'DOC-001',
        title: 'Test', docType: 'CALCULATION', currentRev: 1,
        currentStatus: 'S0', sha256: 'abc', r2Key: 'objects/abc',
        fileSizeBytes: 500, filename: 'test.pdf', fileType: 'application/pdf',
        revNumber: 1,
      },
    ];
    mockGetDocFilesForPackage.mockResolvedValue(mockDocs);
    mockVerifyEventChain.mockResolvedValue({ valid: true, eventsChecked: 0 });
    mockGetLatestEventHash.mockResolvedValue(null);

    const csvMap = new Map([
      ['transmittal-register.csv', 'col1,col2\nval1,val2'],
      ['rfi-register.csv', 'col1\nval1'],
    ]);
    mockBuildRegisterCsvs.mockResolvedValue(csvMap);
    mockBuildManifest.mockReturnValue({ files: [], registers: [] });
    mockAssemblePackageZip.mockResolvedValue(new Uint8Array([80, 75, 3, 4]));

    const { POST } = await import('@/app/api/v1/packages/closeout/route');
    await POST(makeRequest('POST', { projectId: PROJECT_ID }) as any);

    // Verify assemblePackageZip was called with the CSV map
    expect(mockAssemblePackageZip).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      csvMap,
    );
    // Verify buildManifest received register names
    expect(mockBuildManifest).toHaveBeenCalledWith(
      PROJECT_ID,
      'FULL_PROJECT',
      mockDocs,
      ['transmittal-register.csv', 'rfi-register.csv'],
      expect.any(Object),
    );
  });
});

describe('GET /api/v1/packages/closeout', () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    vi.resetAllMocks();
    db = createMockDb();
    setupEnv(db.db);
  });

  it('returns 400 without jobId', async () => {
    mockAuthSuccess();

    const { GET } = await import('@/app/api/v1/packages/closeout/route');
    const res = await GET(makeRequest('GET') as any);
    const data = await res.json();

    expect(res.status).toBe(400);
    expect(data.error.message).toContain('jobId');
  });

  it('returns job status for valid jobId', async () => {
    mockAuthSuccess();
    db.mockFirst.mockResolvedValue({ id: PROJECT_ID }); // ownership check

    mockGetJob.mockResolvedValue({
      id: JOB_ID,
      projectId: PROJECT_ID,
      packageType: 'FULL_PROJECT',
      status: 'COMPLETE',
      totalFiles: 5,
      processedFiles: 5,
      r2Key: 'closeout/proj/job.zip',
      errorMessage: null,
      createdBy: USER_ID,
      createdAt: 1700000000,
      completedAt: 1700000100,
    });

    const { GET } = await import('@/app/api/v1/packages/closeout/route');
    const res = await GET(makeRequest('GET', undefined, `jobId=${JOB_ID}`) as any);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.result.job.status).toBe('COMPLETE');
    expect(data.result.job.totalFiles).toBe(5);
  });

  it('returns 404 for non-existent job', async () => {
    mockAuthSuccess();
    mockGetJob.mockResolvedValue(null);

    const { GET } = await import('@/app/api/v1/packages/closeout/route');
    const res = await GET(makeRequest('GET', undefined, `jobId=${JOB_ID}`) as any);
    const data = await res.json();

    expect(res.status).toBe(404);
    expect(data.success).toBe(false);
  });
});
