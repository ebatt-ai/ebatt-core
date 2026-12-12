/**
 * Unit tests for EBATT-338 Sprint 2 — document-set collation + token
 * orchestration lib + POST /api/v1/packages/document-set route contract.
 *
 * Coverage (spec §8 / plan §3 Phase 3):
 *   - buildDocumentSetZip: happy path (real assembler, FULL_PROJECT manifest,
 *     objects/{sha256} fetch) + empty register → documentCount 0, no R2 fetch.
 *   - storeAndTokenizeDocumentSet: puts at packages/{projectId}/{downloadId}.zip
 *     and mints a token that verifyDownloadToken round-trips to that exact key;
 *     with SECRET_DOWNLOAD_KEY unset it throws BEFORE any R2 put (EBATT-537).
 *   - Route status-code contract: 401 (no session), 403 (not owner),
 *     400 (empty project), 402 (short balance, with creditsNeeded, no put),
 *     201 (success, with zipDownloadUrl; ZIP stored BEFORE the charge).
 *   - EBATT-537 (#1133) charge-after-store: put rejects / secret unset → 500
 *     "No credits were charged" with creditsCharged 0 and no deduct; deduct
 *     refused (402 insufficient / 409 raced) → staged ZIP deleted; unknown
 *     deduct error → generic 500, ZIP kept.
 *
 * The route path exercises the REAL buildDocumentSetZip + storeAndTokenizeDocumentSet
 * through mocked env.DB/env.PROJECT_DOCS; only auth/ownership/balance and the
 * D1 credit-deduct primitive (unit-tested in Sprint 1's document-set-deduct.test.ts)
 * are mocked at the module boundary. The lib functions under test import none of
 * the mocked modules, so those mocks do not touch them.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { unzipSync, strFromU8 } from 'fflate';

// --- Route-only collaborators (mocked at the module boundary) ---

const mockAuth = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...a: unknown[]) => mockAuth(...a),
}));

const mockVerifyOwnership = vi.fn();
vi.mock('@/lib/doc-register/ownership', () => ({
  verifyProjectContextOwnership: (...a: unknown[]) => mockVerifyOwnership(...a),
}));

const mockGetCreditBalance = vi.fn();
vi.mock('@/lib/credits/manager', () => ({
  getCreditBalance: (...a: unknown[]) => mockGetCreditBalance(...a),
}));

const mockAtomicDeduct = vi.fn();
vi.mock('@/lib/packages/queries', () => ({
  atomicDeductForDocumentSet: (...a: unknown[]) => mockAtomicDeduct(...a),
}));

// Real (un-mocked) — the units under test + their genuine deps.
import { buildDocumentSetZip, storeAndTokenizeDocumentSet } from '@/lib/packages/document-set';
import { verifyDownloadToken } from '@/lib/delivery/pdf-storage';

// --- Test data + mock helpers ---

const PROJECT = '11111111-1111-4111-8111-111111111111';
const USER = 'user-001';
const TENANT = 'ebatt';
const CF = Symbol.for('__cloudflare-context__');
const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // "%PDF"

function docRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'doc-001',
    project_id: PROJECT,
    doc_number: 'DOC-001',
    title: 'IEEE 485 Sizing',
    doc_type: 'CALCULATION',
    originator: 'USER',
    current_rev: 1,
    current_status: 'S1',
    sha256: 'abc123def456',
    r2_key: 'objects/abc123def456',
    file_size_bytes: 4,
    filename: 'calc.pdf',
    file_type: 'application/pdf',
    rev_number: 1,
    ...overrides,
  };
}

/** D1 mock: prepare().bind().all() → { results: rows }. */
function makeDb(rows: unknown[]) {
  const stmt = {
    bind: vi.fn(() => stmt),
    all: vi.fn(async () => ({ results: rows })),
    first: vi.fn(async () => null),
  };
  return { prepare: vi.fn(() => stmt) };
}

/**
 * R2 mock: get() → object with arrayBuffer() (or null); put() resolves unless
 * overridden; delete() resolves.
 */
function makeR2(
  objectBytes: Uint8Array | null,
  overrides: { put?: ReturnType<typeof vi.fn> } = {},
) {
  const get = vi.fn(async () =>
    objectBytes
      ? {
          arrayBuffer: async () =>
            objectBytes.buffer.slice(
              objectBytes.byteOffset,
              objectBytes.byteOffset + objectBytes.byteLength,
            ),
        }
      : null,
  );
  const put = overrides.put ?? vi.fn(async (..._args: unknown[]) => ({}));
  const del = vi.fn(async (..._args: unknown[]) => undefined);
  return { get, put, delete: del };
}

function setEnv(db: unknown, r2: unknown): void {
  (globalThis as Record<symbol, unknown>)[CF] = { env: { DB: db, PROJECT_DOCS: r2 } };
}

function authSuccess() {
  return {
    success: true as const,
    context: {
      authMethod: 'session' as const,
      userId: USER,
      email: 'e@ebatt.ai',
      tenantId: TENANT,
      role: 'user' as const,
      rateLimitTier: 'free' as const,
    },
    tenant: { id: 'ebatt', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai' },
  };
}

function makeReq(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/v1/packages/document-set', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  process.env.SECRET_DOWNLOAD_KEY = 'test-secret-key-ebatt-338';
  // Default healthy env so the 503 guard passes; per-test overrides as needed.
  setEnv(makeDb([docRow()]), makeR2(PDF_BYTES));
  mockVerifyOwnership.mockResolvedValue(true);
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF];
  vi.clearAllMocks();
});

// --- Lib: buildDocumentSetZip ---

describe('buildDocumentSetZip', () => {
  it('gathers all docs (no filter) and assembles a FULL_PROJECT ZIP from objects/{sha256}', async () => {
    const db = makeDb([docRow()]);
    const r2 = makeR2(PDF_BYTES);

    const result = await buildDocumentSetZip(db as never, r2 as never, PROJECT);

    expect(result.documentCount).toBe(1);
    expect(result.zipBytes.byteLength).toBeGreaterThan(0);
    expect(result.totalBytes).toBe(result.zipBytes.byteLength);
    // Real assembler produced a decompressible FULL_PROJECT manifest.
    const entries = unzipSync(result.zipBytes);
    expect(Object.keys(entries)).toContain('manifest.json');
    const manifest = JSON.parse(strFromU8(entries['manifest.json']));
    expect(manifest.projectId).toBe(PROJECT);
    expect(manifest.packageType).toBe('FULL_PROJECT');
    expect(manifest.documentCount).toBe(1);
    // Fetched the stored object by objects/{sha256}, not by r2_key.
    expect(r2.get).toHaveBeenCalledWith('objects/abc123def456');
  });

  it('empty register → documentCount 0, empty ZIP, no R2 fetch', async () => {
    const db = makeDb([]);
    const r2 = makeR2(PDF_BYTES);

    const result = await buildDocumentSetZip(db as never, r2 as never, PROJECT);

    expect(result.documentCount).toBe(0);
    expect(result.zipBytes.byteLength).toBe(0);
    expect(result.totalBytes).toBe(0);
    expect(r2.get).not.toHaveBeenCalled();
  });
});

// --- Lib: storeAndTokenizeDocumentSet ---

describe('storeAndTokenizeDocumentSet', () => {
  it('puts at packages/{projectId}/{downloadId}.zip and mints a token that round-trips to that key', async () => {
    const r2 = makeR2(null);
    const zipBytes = new Uint8Array([1, 2, 3, 4, 5]);

    const { r2Key, zipDownloadUrl } = await storeAndTokenizeDocumentSet({
      r2: r2 as never,
      projectId: PROJECT,
      downloadId: 'dl-0001',
      zipBytes,
      email: 'e@ebatt.ai',
    });

    expect(r2Key).toBe(`packages/${PROJECT}/dl-0001.zip`);
    expect(r2.put).toHaveBeenCalledTimes(1);
    expect(r2.put.mock.calls[0][0]).toBe(`packages/${PROJECT}/dl-0001.zip`);
    expect(r2.put.mock.calls[0][2]).toEqual({ httpMetadata: { contentType: 'application/zip' } });

    expect(zipDownloadUrl.startsWith('/api/v1/packages/dl-0001/download?token=')).toBe(true);
    const token = zipDownloadUrl.split('token=')[1];
    const verified = verifyDownloadToken(token);
    expect(verified.isValid).toBe(true);
    expect(verified.fileKey).toBe(`packages/${PROJECT}/dl-0001.zip`);
  });

  it('with SECRET_DOWNLOAD_KEY unset throws and never puts to R2 (mint before put)', async () => {
    delete process.env.SECRET_DOWNLOAD_KEY;
    const r2 = makeR2(null);

    await expect(
      storeAndTokenizeDocumentSet({
        r2: r2 as never,
        projectId: PROJECT,
        downloadId: 'dl-0002',
        zipBytes: new Uint8Array([1, 2, 3]),
        email: 'e@ebatt.ai',
      }),
    ).rejects.toThrow('SECRET_DOWNLOAD_KEY');
    expect(r2.put).not.toHaveBeenCalled();
  });
});

// --- Route contract ---

describe('POST /api/v1/packages/document-set', () => {
  it('no session → 401, no charge', async () => {
    mockAuth.mockResolvedValue({ success: false, error: 'Authentication required', status: 401 });
    const { POST } = await import('@/app/api/v1/packages/document-set/route');

    const res = await POST(makeReq({ projectId: PROJECT }));

    expect(res.status).toBe(401);
    expect(mockAtomicDeduct).not.toHaveBeenCalled();
  });

  it('not owner → 403, no charge', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockVerifyOwnership.mockResolvedValue(false);
    const { POST } = await import('@/app/api/v1/packages/document-set/route');

    const res = await POST(makeReq({ projectId: PROJECT }));

    expect(res.status).toBe(403);
    expect(mockAtomicDeduct).not.toHaveBeenCalled();
  });

  it('empty project → 400, balance never checked, no charge', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    setEnv(makeDb([]), makeR2(PDF_BYTES));
    const { POST } = await import('@/app/api/v1/packages/document-set/route');

    const res = await POST(makeReq({ projectId: PROJECT }));

    expect(res.status).toBe(400);
    expect(mockGetCreditBalance).not.toHaveBeenCalled();
    expect(mockAtomicDeduct).not.toHaveBeenCalled();
  });

  it('short balance → 402 with creditsNeeded/creditsAvailable, no charge, no ZIP stored', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    const r2 = makeR2(PDF_BYTES);
    setEnv(makeDb([docRow()]), r2);
    mockGetCreditBalance.mockResolvedValue({ total_credits: 0 });
    const { POST } = await import('@/app/api/v1/packages/document-set/route');

    const res = await POST(makeReq({ projectId: PROJECT }));
    const body = await res.json();

    expect(res.status).toBe(402);
    expect(body.error.details.creditsNeeded).toBe(3);
    expect(body.error.details.creditsAvailable).toBe(0);
    expect(mockAtomicDeduct).not.toHaveBeenCalled();
    expect(r2.put).not.toHaveBeenCalled();
  });

  it('raced deduct → 409 and the staged ZIP is deleted', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    const r2 = makeR2(PDF_BYTES);
    setEnv(makeDb([docRow()]), r2);
    mockGetCreditBalance.mockResolvedValue({ total_credits: 10 });
    mockAtomicDeduct.mockRejectedValue(
      new Error('Credit deduction raced — balance depleted by concurrent request'),
    );
    const { POST } = await import('@/app/api/v1/packages/document-set/route');

    const res = await POST(makeReq({ projectId: PROJECT }));

    expect(res.status).toBe(409);
    const stagedKey = r2.put.mock.calls[0][0];
    expect(r2.delete).toHaveBeenCalledTimes(1);
    expect(r2.delete).toHaveBeenCalledWith(stagedKey);
  });

  it('insufficient credits at the deduct → 402 with creditsNeeded and the staged ZIP is deleted', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    const r2 = makeR2(PDF_BYTES);
    setEnv(makeDb([docRow()]), r2);
    mockGetCreditBalance.mockResolvedValue({ total_credits: 10 });
    mockAtomicDeduct.mockRejectedValue(new Error('Insufficient credits for document set'));
    const { POST } = await import('@/app/api/v1/packages/document-set/route');

    const res = await POST(makeReq({ projectId: PROJECT }));
    const body = await res.json();

    expect(res.status).toBe(402);
    expect(body.error.details.creditsNeeded).toBe(3);
    const stagedKey = r2.put.mock.calls[0][0];
    expect(r2.delete).toHaveBeenCalledWith(stagedKey);
  });

  it('unknown deduct error → generic 500 (no "no charge" claim) and the ZIP is kept', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    const r2 = makeR2(PDF_BYTES);
    setEnv(makeDb([docRow()]), r2);
    mockGetCreditBalance.mockResolvedValue({ total_credits: 10 });
    mockAtomicDeduct.mockRejectedValue(new Error('D1 exploded'));
    const { POST } = await import('@/app/api/v1/packages/document-set/route');

    const res = await POST(makeReq({ projectId: PROJECT }));
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body.error.message).toBe('An unexpected error occurred');
    expect(body.error.message).not.toContain('No credits were charged');
    expect(r2.delete).not.toHaveBeenCalled();
  });

  it('R2 put rejects → 500 "No credits were charged", creditsCharged 0, no deduct', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    const r2 = makeR2(PDF_BYTES, {
      put: vi.fn(async (..._args: unknown[]) => {
        throw new Error('R2 put failed');
      }),
    });
    setEnv(makeDb([docRow()]), r2);
    mockGetCreditBalance.mockResolvedValue({ total_credits: 10 });
    const { POST } = await import('@/app/api/v1/packages/document-set/route');

    const res = await POST(makeReq({ projectId: PROJECT }));
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body.error.message).toContain('No credits were charged');
    expect(body.error.details.creditsCharged).toBe(0);
    expect(mockAtomicDeduct).not.toHaveBeenCalled();
  });

  it('SECRET_DOWNLOAD_KEY unset → 500 "No credits were charged", no put, no deduct', async () => {
    delete process.env.SECRET_DOWNLOAD_KEY;
    mockAuth.mockResolvedValue(authSuccess());
    const r2 = makeR2(PDF_BYTES);
    setEnv(makeDb([docRow()]), r2);
    mockGetCreditBalance.mockResolvedValue({ total_credits: 10 });
    const { POST } = await import('@/app/api/v1/packages/document-set/route');

    const res = await POST(makeReq({ projectId: PROJECT }));
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body.error.message).toContain('No credits were charged');
    expect(body.error.details.creditsCharged).toBe(0);
    expect(mockAtomicDeduct).not.toHaveBeenCalled();
    expect(r2.put).not.toHaveBeenCalled();
  });

  it('success → 201 with zipDownloadUrl; the ZIP is stored BEFORE the charge', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    const r2 = makeR2(PDF_BYTES);
    setEnv(makeDb([docRow()]), r2);
    mockGetCreditBalance.mockResolvedValue({ total_credits: 10 });
    mockAtomicDeduct.mockResolvedValue({ purchaseId: 501, creditsDeducted: 3 });
    const { POST } = await import('@/app/api/v1/packages/document-set/route');

    const res = await POST(makeReq({ projectId: PROJECT }));
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body.success).toBe(true);
    expect(body.result.purchaseId).toBe(501);
    expect(body.result.creditsDeducted).toBe(3);
    expect(body.result.documentCount).toBe(1);
    // Real R2 put landed the ZIP at packages/{projectId}/{uuid}.zip, and the
    // download URL names the same id (the download route's endsWith defence).
    expect(r2.put).toHaveBeenCalledTimes(1);
    const key = r2.put.mock.calls[0][0] as string;
    expect(key).toMatch(new RegExp(`^packages/${PROJECT}/[0-9a-f-]{36}\\.zip$`));
    const keyId = key.slice(`packages/${PROJECT}/`.length, -'.zip'.length);
    const urlId = /\/api\/v1\/packages\/(.+)\/download\?token=/.exec(body.result.zipDownloadUrl)?.[1];
    expect(urlId).toBe(keyId);
    // #1133: store runs before the charge.
    expect(r2.put.mock.invocationCallOrder[0]).toBeLessThan(mockAtomicDeduct.mock.invocationCallOrder[0]);
    // Deducted the document_set cost for this user + project.
    expect(mockAtomicDeduct).toHaveBeenCalledWith(
      expect.objectContaining({ userId: USER, projectId: PROJECT, creditsToDeduct: 3 }),
    );
  });
});
