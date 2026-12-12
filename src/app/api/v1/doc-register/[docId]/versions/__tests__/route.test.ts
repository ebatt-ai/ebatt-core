/**
 * EBATT-BUGFIX-2965 — POST /api/v1/doc-register/[docId]/versions accepts only
 * `objects/<sha256>` and only when the object exists.
 *
 * The route now refuses a foreign-shaped key (422) before touching the bucket,
 * refuses the content-addressed key when `PROJECT_DOCS.head` misses (422
 * "Uploaded file not found") and otherwise proceeds as before (201). The mocking
 * idiom mirrors the download route test: mock `authenticateRequest`, set the
 * `__cloudflare-context__` symbol with D1 + R2 stubs, clean up in afterEach.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mockAuth = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockCreateDocVersion = vi.fn();
vi.mock('@/lib/doc-register', () => ({
  createDocVersion: (...args: unknown[]) => mockCreateDocVersion(...args),
}));

const PROJECT_ID = 'proj-2965';
const USER_ID = 'user-2965';
const DOC_ID = 'doc-2965';
const SHA = 'a'.repeat(64);
const OTHER_SHA = 'b'.repeat(64);
const KEY = `objects/${SHA}`;
const FOREIGN_KEY = 'packages/x/1.zip';

function authAs() {
  return {
    success: true,
    context: {
      authMethod: 'session',
      userId: USER_ID,
      email: 'user@example.test',
      tenantId: 'ebatt',
      role: 'user',
      rateLimitTier: 'free',
    },
    tenant: { id: 'ebatt', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai' },
  };
}

/** D1 stub for the route's single ownership read (project_contexts). */
function mkDb() {
  return {
    prepare: vi.fn(() => ({
      bind: vi.fn(() => ({
        first: vi.fn(async () => ({ id: PROJECT_ID })),
      })),
    })),
  };
}

let mockHead: ReturnType<typeof vi.fn>;

function setEnv(env: unknown) {
  (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')] = env;
}

function mkReq(body: Record<string, unknown>): NextRequest {
  return new NextRequest(
    `http://localhost/api/v1/doc-register/${DOC_ID}/versions`,
    {
      method: 'POST',
      body: JSON.stringify({ projectId: PROJECT_ID, ...body }),
      headers: { 'Content-Type': 'application/json' },
    },
  );
}

async function callPost(body: Record<string, unknown>) {
  const { POST } = await import(
    '@/app/api/v1/doc-register/[docId]/versions/route'
  );
  return POST(mkReq(body), { params: Promise.resolve({ docId: DOC_ID }) });
}

function validBody(overrides: Record<string, unknown> = {}) {
  return {
    sha256: SHA,
    r2Key: KEY,
    fileSizeBytes: 1024,
    filename: 'report.pdf',
    fileType: 'application/pdf',
    ...overrides,
  };
}

beforeEach(() => {
  mockAuth.mockResolvedValue(authAs());
  mockHead = vi.fn(async () => ({ size: 1024 }));
  setEnv({ env: { DB: mkDb(), PROJECT_DOCS: { head: mockHead } } });
  mockCreateDocVersion.mockResolvedValue({
    success: true,
    version: { id: 'ver-2965', revNumber: 2, sha256: SHA, r2Key: KEY },
  });
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')];
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('POST /api/v1/doc-register/[docId]/versions (EBATT-BUGFIX-2965)', () => {
  it('refuses a foreign-shaped r2Key with 422 before any bucket access', async () => {
    const res = await callPost(validBody({ r2Key: FOREIGN_KEY }));
    const data = await res.json();
    const text = JSON.stringify(data);

    expect(res.status).toBe(422);
    expect(data.success).toBe(false);
    expect(data.error.type).toBe('validation_error');
    expect(mockHead).not.toHaveBeenCalled();
    expect(mockCreateDocVersion).not.toHaveBeenCalled();
    expect(text).not.toContain(FOREIGN_KEY);
  });

  it('refuses objects/<other sha> with 422 and does not echo either key', async () => {
    const otherKey = `objects/${OTHER_SHA}`;
    const res = await callPost(validBody({ r2Key: otherKey }));
    const data = await res.json();
    const text = JSON.stringify(data);

    expect(res.status).toBe(422);
    expect(data.error.type).toBe('validation_error');
    expect(mockHead).not.toHaveBeenCalled();
    expect(mockCreateDocVersion).not.toHaveBeenCalled();
    expect(text).not.toContain(otherKey);
    expect(text).not.toContain(SHA);
  });

  it('refuses objects/<sha256> when the object is missing with 422 "Uploaded file not found"', async () => {
    mockHead.mockResolvedValue(null);

    const res = await callPost(validBody());
    const data = await res.json();

    expect(res.status).toBe(422);
    expect(data.error.type).toBe('validation_error');
    expect(data.error.message).toBe('Uploaded file not found');
    expect(mockHead).toHaveBeenCalledWith(KEY);
    expect(mockCreateDocVersion).not.toHaveBeenCalled();
  });

  it('accepts objects/<sha256> when the object exists and creates the version (201)', async () => {
    const res = await callPost(validBody());
    const data = await res.json();

    expect(res.status).toBe(201);
    expect(data.success).toBe(true);
    expect(data.result.version.revNumber).toBe(2);
    expect(mockHead).toHaveBeenCalledWith(KEY);
    expect(mockCreateDocVersion).toHaveBeenCalledTimes(1);
    expect(mockCreateDocVersion).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ r2Key: KEY, sha256: SHA }),
    );
  });

  it('keeps 400 for an invalid body that is not the r2Key rule', async () => {
    const res = await callPost(validBody({ fileSizeBytes: 0 }));
    const data = await res.json();

    expect(res.status).toBe(400);
    expect(data.error.type).toBe('validation_error');
    expect(mockHead).not.toHaveBeenCalled();
    expect(mockCreateDocVersion).not.toHaveBeenCalled();
  });

  it('returns 503 when the PROJECT_DOCS binding is absent', async () => {
    setEnv({ env: { DB: mkDb() } });

    const res = await callPost(validBody());

    expect(res.status).toBe(503);
    expect(mockHead).not.toHaveBeenCalled();
    expect(mockCreateDocVersion).not.toHaveBeenCalled();
  });
});
