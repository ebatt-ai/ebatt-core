/**
 * Ownership re-key coverage for GET /api/v1/packages/download (EBATT-332 Sprint 1).
 *
 * The route previously gated ownership against the legacy `project_workflows`
 * table, so a Workspace owner passing a `project_contexts.id` got 403 on their
 * own documents. Sprint 1 re-keys the check to `verifyProjectContextOwnership`
 * (project_contexts, tenant-scoped). These tests prove: owner → 2xx, non-owner
 * → 403, cross-tenant → 403, and that the ownership SELECT targets
 * `project_contexts` (not `project_workflows`). Uses the single-doc (`docId`)
 * mode, which needs no enum change (that is Sprint 2).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// --- Mock dependencies ---
// Auth is mocked; @/lib/packages is mocked; @/lib/packages/schemas is NOT mocked
// (real Zod validation is exercised), and @/lib/doc-register/ownership is NOT
// mocked (the real helper runs against the mock D1 so we can assert its SQL).

const mockAuthenticateRequest = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuthenticateRequest(...args),
}));

const mockGetSingleDocFile = vi.fn();
const mockGetDocFilesForPackage = vi.fn();
const mockBuildManifest = vi.fn();
const mockAssemblePackageZip = vi.fn();
const mockBuildRegisterCsvs = vi.fn();

vi.mock('@/lib/packages', () => ({
  getSingleDocFile: (...args: unknown[]) => mockGetSingleDocFile(...args),
  getDocFilesForPackage: (...args: unknown[]) => mockGetDocFilesForPackage(...args),
  buildManifest: (...args: unknown[]) => mockBuildManifest(...args),
  assemblePackageZip: (...args: unknown[]) => mockAssemblePackageZip(...args),
  buildRegisterCsvs: (...args: unknown[]) => mockBuildRegisterCsvs(...args),
}));

// Valid UUIDs so singleDocSchema validation passes.
const PROJECT_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const DOC_ID = '99999999-8888-4777-8666-555555555555';
const USER_ID = 'user-001';
const TENANT_ID = 'tenant-001';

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

function makeRequest(searchParams: string): Request {
  return new Request(
    `https://ebatt.ai/api/v1/packages/download?${searchParams}`,
    { method: 'GET' },
  );
}

function mockAuthSuccess() {
  mockAuthenticateRequest.mockResolvedValue({
    success: true,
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

function preparedSqlStrings(db: ReturnType<typeof createMockDb>): string[] {
  return (db.db.prepare as any).mock.calls
    .map((c: unknown[]) => c[0])
    .filter((s: unknown): s is string => typeof s === 'string');
}

describe('GET /api/v1/packages/download — ownership (docId mode)', () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    vi.resetAllMocks();
    db = createMockDb();
    setupEnv(db.db);
  });

  it('returns 401 without auth', async () => {
    mockAuthFailure();

    const { GET } = await import('@/app/api/v1/packages/download/route');
    const res = await GET(makeRequest(`docId=${DOC_ID}&projectId=${PROJECT_ID}`) as any);
    const data = await res.json();

    expect(res.status).toBe(401);
    expect(data.success).toBe(false);
  });

  it('returns 2xx PDF stream for the owner of a project_contexts project', async () => {
    mockAuthSuccess();
    db.mockFirst.mockResolvedValue({ id: PROJECT_ID }); // ownership passes
    mockGetSingleDocFile.mockResolvedValue({
      body: 'pdf-bytes',
      fileType: 'application/pdf',
      filename: 'DOC-001.pdf',
      fileSizeBytes: 9,
    });

    const { GET } = await import('@/app/api/v1/packages/download/route');
    const res = await GET(makeRequest(`docId=${DOC_ID}&projectId=${PROJECT_ID}`) as any);

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/pdf');
    expect(res.headers.get('Content-Disposition')).toContain('attachment');
    expect(res.headers.get('Content-Disposition')).toContain('DOC-001.pdf');
  });

  it('returns 403 for a non-owner', async () => {
    mockAuthSuccess();
    db.mockFirst.mockResolvedValue(null); // ownership check fails

    const { GET } = await import('@/app/api/v1/packages/download/route');
    const res = await GET(makeRequest(`docId=${DOC_ID}&projectId=${PROJECT_ID}`) as any);
    const data = await res.json();

    expect(res.status).toBe(403);
    expect(data.success).toBe(false);
    expect(mockGetSingleDocFile).not.toHaveBeenCalled();
  });

  it('returns 403 for a cross-tenant caller', async () => {
    mockAuthSuccess();
    // A caller whose auth tenant does not match the project's tenant_id: the
    // tenant-scoped ownership SELECT returns no row.
    db.mockFirst.mockResolvedValue(null);

    const { GET } = await import('@/app/api/v1/packages/download/route');
    const res = await GET(makeRequest(`docId=${DOC_ID}&projectId=${PROJECT_ID}`) as any);

    expect(res.status).toBe(403);
    expect(mockGetSingleDocFile).not.toHaveBeenCalled();
  });

  it('gates ownership against project_contexts (tenant-scoped), not project_workflows', async () => {
    mockAuthSuccess();
    db.mockFirst.mockResolvedValue(null);

    const { GET } = await import('@/app/api/v1/packages/download/route');
    await GET(makeRequest(`docId=${DOC_ID}&projectId=${PROJECT_ID}`) as any);

    const sqls = preparedSqlStrings(db);
    const ownershipSql = sqls.find((s) => /FROM\s+project_contexts/i.test(s));
    expect(ownershipSql).toBeDefined();
    expect(ownershipSql).toContain('tenant_id');
    expect(sqls.some((s) => /project_workflows/i.test(s))).toBe(false);
  });
});
