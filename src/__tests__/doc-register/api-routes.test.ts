/**
 * Route handler tests for doc-register API (EBATT-029A Sprint 2).
 * 7 test cases: auth, list, create, detail, transition (valid+invalid), version create.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

// --- Mocks ---

const mockAuth = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockListRegister = vi.fn();
const mockCreateDocInRegister = vi.fn();
const mockGetDocWithVersions = vi.fn();
const mockTransitionDocStatus = vi.fn();
const mockCreateDocVersion = vi.fn();
const mockR2Head = vi.fn();
vi.mock('@/lib/doc-register', () => ({
  listRegister: (...args: unknown[]) => mockListRegister(...args),
  createDocInRegister: (...args: unknown[]) => mockCreateDocInRegister(...args),
  getDocWithVersions: (...args: unknown[]) => mockGetDocWithVersions(...args),
  transitionDocStatus: (...args: unknown[]) => mockTransitionDocStatus(...args),
  createDocVersion: (...args: unknown[]) => mockCreateDocVersion(...args),
}));

vi.mock('@/lib/api/tenant', () => ({
  resolveTenant: vi.fn().mockResolvedValue({
    id: 'ebatt',
    domain: 'ebatt.ai',
    corsOrigin: 'https://ebatt.ai',
  }),
}));

vi.mock('@/lib/auth/session', () => ({
  getCurrentUser: vi.fn().mockResolvedValue(null),
}));

const PROJECT_ID = 'proj-001';
const USER_ID = 'user-001';
const DOC_ID = 'doc-001';

// Mock D1 for project ownership check
const mockFirst = vi.fn();
const mockBind = vi.fn().mockReturnValue({ first: mockFirst });
const mockDb = {
  prepare: vi.fn().mockReturnValue({ bind: mockBind }),
  batch: vi.fn().mockResolvedValue([]),
};

/** Returns true if any prepare() call's SQL string contains the substring. */
function prepareCalledWithSql(substring: string): boolean {
  return mockDb.prepare.mock.calls.some(
    (call) => typeof call[0] === 'string' && call[0].includes(substring),
  );
}

function authSuccess() {
  return {
    success: true,
    context: {
      authMethod: 'session',
      userId: USER_ID,
      email: 'test@ebatt.ai',
      tenantId: 'ebatt',
      role: 'user',
      rateLimitTier: 'free',
    },
    tenant: { id: 'ebatt', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai' },
  };
}

function authFailure() {
  return { success: false, error: 'Authentication required', status: 401 as const };
}

/** Set up project ownership mock to return owned. */
function mockProjectOwned() {
  mockFirst.mockResolvedValue({ id: PROJECT_ID });
}

/** Set up project ownership mock to return not owned. */
function mockProjectNotOwned() {
  mockFirst.mockResolvedValue(null);
}

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for('__cloudflare-context__')
  ] = { env: { DB: mockDb, PROJECT_DOCS: { head: mockR2Head } } };
  mockR2Head.mockResolvedValue({ size: 1024 });
  mockProjectOwned();
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for('__cloudflare-context__')
  ];
  vi.clearAllMocks();
});

// --- GET /api/v1/doc-register ---

describe('GET /api/v1/doc-register', () => {
  it('should return 401 without auth', async () => {
    mockAuth.mockResolvedValue(authFailure());
    const { GET } = await import('@/app/api/v1/doc-register/route');

    const req = new NextRequest(`http://localhost/api/v1/doc-register?projectId=${PROJECT_ID}`);
    const res = await GET(req);
    const data = await res.json();

    expect(res.status).toBe(401);
    expect(data.success).toBe(false);
  });

  it('should return register entries for a project', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    const mockDocs = [
      {
        id: DOC_ID,
        projectId: PROJECT_ID,
        docNumber: 'DOC-001',
        title: 'Battery Sizing Calc',
        docType: 'CALCULATION',
        originator: 'USER',
        currentRev: 1,
        currentStatus: 'S0',
        createdBy: USER_ID,
        createdAt: 1700000000,
        updatedAt: 1700000000,
      },
    ];
    mockListRegister.mockResolvedValue(mockDocs);
    const { GET } = await import('@/app/api/v1/doc-register/route');

    const req = new NextRequest(`http://localhost/api/v1/doc-register?projectId=${PROJECT_ID}`);
    const res = await GET(req);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.result.documents).toHaveLength(1);
    expect(data.result.count).toBe(1);
    expect(data.result.documents[0].docNumber).toBe('DOC-001');
  });
});

// --- POST /api/v1/doc-register ---

describe('POST /api/v1/doc-register', () => {
  it('should create a document and return 201', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    const createdDoc = {
      id: DOC_ID,
      projectId: PROJECT_ID,
      docNumber: 'DOC-001',
      title: 'IEEE 485 Report',
      docType: 'CALCULATION',
      originator: 'USER',
      currentRev: 1,
      currentStatus: 'S0',
      createdBy: USER_ID,
      createdAt: 1700000000,
      updatedAt: 1700000000,
    };
    mockCreateDocInRegister.mockResolvedValue(createdDoc);
    const { POST } = await import('@/app/api/v1/doc-register/route');

    const req = new NextRequest('http://localhost/api/v1/doc-register', {
      method: 'POST',
      body: JSON.stringify({
        projectId: PROJECT_ID,
        title: 'IEEE 485 Report',
        docType: 'CALCULATION',
      }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await POST(req);
    const data = await res.json();

    expect(res.status).toBe(201);
    expect(data.success).toBe(true);
    expect(data.result.document.docNumber).toBe('DOC-001');
  });

  // BUG-FIX-70: ownership check must SELECT FROM project_contexts (not project_workflows).
  it('T1 — POST queries project_contexts (not project_workflows) for ownership', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockProjectOwned();
    mockCreateDocInRegister.mockResolvedValue({
      id: DOC_ID,
      projectId: PROJECT_ID,
      docNumber: 'DOC-001',
      title: 'Ownership SQL Pin',
      docType: 'CALCULATION',
      originator: 'USER',
      currentRev: 1,
      currentStatus: 'S0',
      createdBy: USER_ID,
      createdAt: 1700000000,
      updatedAt: 1700000000,
    });
    const { POST } = await import('@/app/api/v1/doc-register/route');

    const req = new NextRequest('http://localhost/api/v1/doc-register', {
      method: 'POST',
      body: JSON.stringify({
        projectId: PROJECT_ID,
        title: 'Ownership SQL Pin',
        docType: 'CALCULATION',
      }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await POST(req);
    const data = await res.json();

    expect(res.status).toBe(201);
    expect(data.result.document.docNumber).toBe('DOC-001');
    expect(prepareCalledWithSql('project_contexts')).toBe(true);
    expect(prepareCalledWithSql('project_workflows')).toBe(false);
  });

  // BUG-FIX-70: 403 path preserved when project not owned.
  it('T2 — POST returns 403 when projectId not owned by authed user', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockProjectNotOwned();
    const { POST } = await import('@/app/api/v1/doc-register/route');

    const req = new NextRequest('http://localhost/api/v1/doc-register', {
      method: 'POST',
      body: JSON.stringify({
        projectId: PROJECT_ID,
        title: 'Unowned',
        docType: 'CALCULATION',
      }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await POST(req);
    const data = await res.json();

    expect(res.status).toBe(403);
    expect(data.success).toBe(false);
    expect(data.error.type).toBe('authorization_error');
    expect(mockCreateDocInRegister).not.toHaveBeenCalled();
  });
});

// --- GET /api/v1/doc-register (BUG-FIX-70 GET-path 403) ---

describe('GET /api/v1/doc-register (BUG-FIX-70)', () => {
  // BUG-FIX-70: same helper covers GET; pin 403 path so list endpoint is also fixed.
  it('T3 — GET returns 403 when projectId not present anywhere', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockProjectNotOwned();
    const { GET } = await import('@/app/api/v1/doc-register/route');

    const req = new NextRequest(
      `http://localhost/api/v1/doc-register?projectId=${PROJECT_ID}`,
    );
    const res = await GET(req);
    const data = await res.json();

    expect(res.status).toBe(403);
    expect(data.success).toBe(false);
    expect(data.error.type).toBe('authorization_error');
    expect(mockListRegister).not.toHaveBeenCalled();
    expect(prepareCalledWithSql('project_contexts')).toBe(true);
    expect(prepareCalledWithSql('project_workflows')).toBe(false);
  });
});

// --- GET /api/v1/doc-register/[docId] ---

describe('GET /api/v1/doc-register/[docId]', () => {
  it('should return document with all versions', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    const mockResult = {
      doc: {
        id: DOC_ID,
        projectId: PROJECT_ID,
        docNumber: 'DOC-001',
        title: 'Sizing Report',
        docType: 'CALCULATION',
        originator: 'USER',
        currentRev: 2,
        currentStatus: 'S1',
        createdBy: USER_ID,
        createdAt: 1700000000,
        updatedAt: 1700000100,
      },
      versions: [
        {
          id: 'ver-002',
          docId: DOC_ID,
          revNumber: 2,
          status: 'S1',
          sha256: 'a'.repeat(64),
          r2Key: 'docs/ver-002.pdf',
          fileSizeBytes: 2048,
          filename: 'report-v2.pdf',
          fileType: 'application/pdf',
          changeReason: 'Updated calculations',
          changeCategory: 'DESIGN_CHANGE',
          createdBy: USER_ID,
          approvedBy: null,
          approvedAt: null,
          uploadId: null,
          createdAt: 1700000100,
        },
      ],
    };
    mockGetDocWithVersions.mockResolvedValue(mockResult);
    const { GET } = await import('@/app/api/v1/doc-register/[docId]/route');

    const req = new NextRequest(
      `http://localhost/api/v1/doc-register/${DOC_ID}?projectId=${PROJECT_ID}`,
    );
    const res = await GET(req, { params: Promise.resolve({ docId: DOC_ID }) });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.result.document.docNumber).toBe('DOC-001');
    expect(data.result.versions).toHaveLength(1);
    expect(data.result.versions[0].revNumber).toBe(2);
  });
});

// --- PUT /api/v1/doc-register/[docId] ---

describe('PUT /api/v1/doc-register/[docId]', () => {
  it('should transition status S0 to S1', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockTransitionDocStatus.mockResolvedValue({ success: true });
    const { PUT } = await import('@/app/api/v1/doc-register/[docId]/route');

    const req = new NextRequest(`http://localhost/api/v1/doc-register/${DOC_ID}`, {
      method: 'PUT',
      body: JSON.stringify({
        projectId: PROJECT_ID,
        targetStatus: 'S1',
      }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await PUT(req, { params: Promise.resolve({ docId: DOC_ID }) });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
  });

  it('should reject invalid transition S0 to S3 with 422', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockTransitionDocStatus.mockResolvedValue({
      success: false,
      error: 'Cannot transition from S0 to S3',
    });
    const { PUT } = await import('@/app/api/v1/doc-register/[docId]/route');

    const req = new NextRequest(`http://localhost/api/v1/doc-register/${DOC_ID}`, {
      method: 'PUT',
      body: JSON.stringify({
        projectId: PROJECT_ID,
        targetStatus: 'S3',
      }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await PUT(req, { params: Promise.resolve({ docId: DOC_ID }) });
    const data = await res.json();

    expect(res.status).toBe(422);
    expect(data.success).toBe(false);
    expect(data.error.message).toContain('Cannot transition');
  });
});

// --- POST /api/v1/doc-register/[docId]/versions ---

describe('POST /api/v1/doc-register/[docId]/versions', () => {
  it('should create a new version with change_reason', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    const mockVersion = {
      id: 'ver-001',
      docId: DOC_ID,
      revNumber: 2,
      status: 'S0',
      sha256: 'b'.repeat(64),
      r2Key: `objects/${'b'.repeat(64)}`,
      fileSizeBytes: 1024,
      filename: 'report-v2.pdf',
      fileType: 'application/pdf',
      changeReason: 'Corrected voltage calculation',
      changeCategory: 'ERROR_CORRECTION',
      createdBy: USER_ID,
      approvedBy: null,
      approvedAt: null,
      uploadId: null,
      createdAt: 1700000100,
    };
    mockCreateDocVersion.mockResolvedValue({ success: true, version: mockVersion });
    const { POST } = await import('@/app/api/v1/doc-register/[docId]/versions/route');

    const req = new NextRequest(
      `http://localhost/api/v1/doc-register/${DOC_ID}/versions`,
      {
        method: 'POST',
        body: JSON.stringify({
          projectId: PROJECT_ID,
          sha256: 'b'.repeat(64),
          r2Key: `objects/${'b'.repeat(64)}`,
          fileSizeBytes: 1024,
          filename: 'report-v2.pdf',
          fileType: 'application/pdf',
          changeReason: 'Corrected voltage calculation',
          changeCategory: 'ERROR_CORRECTION',
        }),
        headers: { 'Content-Type': 'application/json' },
      },
    );
    const res = await POST(req, { params: Promise.resolve({ docId: DOC_ID }) });
    const data = await res.json();

    expect(res.status).toBe(201);
    expect(data.success).toBe(true);
    expect(data.result.version.revNumber).toBe(2);
    expect(data.result.version.changeReason).toBe('Corrected voltage calculation');
  });
});
