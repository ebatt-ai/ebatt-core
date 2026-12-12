/**
 * Unit tests for POST /api/v1/packages/upgrade/cover — EBATT-266 Sprint 2 (#323).
 * 6 cases:
 *   (a) happy path round-trip — adds 00-Transmittal.pdf, keeps the draft entry
 *   (b) idempotent re-attach — second post still 200, single cover, bytes overwritten
 *   (c) unauthenticated → 401
 *   (d) cross-user (purchase lookup null → 404) and cross-tenant (ownership false → 403)
 *   (e) missing ZIP (PROJECT_DOCS.get → null) → 404
 *   (f) bad body (missing coverBase64 / non-numeric purchaseId) → 400
 *
 * NO @react-pdf mock — the route must never import or call renderToBuffer.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { zipSync, unzipSync } from 'fflate';

const mockAuth = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...a: unknown[]) => mockAuth(...a),
}));

const mockVerifyOwnership = vi.fn();
vi.mock('@/lib/doc-register/ownership', () => ({
  verifyProjectContextOwnership: (...a: unknown[]) => mockVerifyOwnership(...a),
}));

const mockGetPurchaseProject = vi.fn();
vi.mock('@/lib/packages/queries', () => ({
  getPackagePurchaseProject: (...a: unknown[]) => mockGetPurchaseProject(...a),
}));

const PROJECT = '11111111-1111-4111-8111-111111111111';
const USER = 'user-001';
const TENANT = 'ebatt';
const PURCHASE_ID = 42;

const DRAFT_ENTRY = 'PRJ-INSTALL-001-B.pdf';
const DRAFT_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x44, 0x52, 0x46]); // "%PDF-DRF"
const COVER_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x43, 0x4f, 0x56]); // "%PDF-COV"
const COVER_B64 = Buffer.from(COVER_BYTES).toString('base64');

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
  return new NextRequest('http://localhost/api/v1/packages/upgrade/cover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** Build a stored-ZIP R2 object carrying one draft entry. */
function storedZipObject(entries: Record<string, Uint8Array> = { [DRAFT_ENTRY]: DRAFT_BYTES }) {
  const zipped = zipSync(entries);
  const ab = zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer;
  return { arrayBuffer: async () => ab };
}

const mockDb = { prepare: vi.fn() };
const mockR2 = { put: vi.fn().mockResolvedValue({}), get: vi.fn() };

beforeEach(() => {
  (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')] = {
    env: { DB: mockDb, PROJECT_DOCS: mockR2 },
  };
  mockAuth.mockResolvedValue(authSuccess());
  mockVerifyOwnership.mockResolvedValue(true);
  mockGetPurchaseProject.mockResolvedValue({ projectId: PROJECT });
  mockR2.get.mockResolvedValue(storedZipObject());
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')];
  vi.clearAllMocks();
});

describe('POST /api/v1/packages/upgrade/cover', () => {
  it('(a) happy path — adds 00-Transmittal.pdf, retains the original draft entry, re-puts same key', async () => {
    const { POST } = await import('@/app/api/v1/packages/upgrade/cover/route');

    const res = await POST(makeReq({ purchaseId: PURCHASE_ID, coverBase64: COVER_B64 }));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result.attached).toBe(true);

    expect(mockR2.put).toHaveBeenCalledTimes(1);
    expect((mockR2.put as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe(
      `packages/${PROJECT}/${PURCHASE_ID}.zip`,
    );
    const putBuf = (mockR2.put as ReturnType<typeof vi.fn>).mock.calls[0][1] as ArrayBuffer;
    const entries = unzipSync(new Uint8Array(putBuf));
    expect(Object.keys(entries)).toContain('00-Transmittal.pdf');
    expect(Object.keys(entries)).toContain(DRAFT_ENTRY);
    expect(Array.from(entries['00-Transmittal.pdf'])).toEqual(Array.from(COVER_BYTES));
    expect(Array.from(entries[DRAFT_ENTRY])).toEqual(Array.from(DRAFT_BYTES));
  });

  it('(b) idempotent re-attach — second post still 200, single cover entry, bytes overwritten', async () => {
    const NEW_COVER = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x4e, 0x45, 0x57]); // "%PDF-NEW"
    // R2 already holds a ZIP that includes a prior cover.
    mockR2.get.mockResolvedValue(storedZipObject({ [DRAFT_ENTRY]: DRAFT_BYTES, '00-Transmittal.pdf': COVER_BYTES }));
    const { POST } = await import('@/app/api/v1/packages/upgrade/cover/route');

    const res = await POST(makeReq({ purchaseId: PURCHASE_ID, coverBase64: Buffer.from(NEW_COVER).toString('base64') }));
    expect(res.status).toBe(200);

    const putBuf = (mockR2.put as ReturnType<typeof vi.fn>).mock.calls[0][1] as ArrayBuffer;
    const entries = unzipSync(new Uint8Array(putBuf));
    const coverNames = Object.keys(entries).filter((k) => k === '00-Transmittal.pdf');
    expect(coverNames).toHaveLength(1);
    expect(Array.from(entries['00-Transmittal.pdf'])).toEqual(Array.from(NEW_COVER));
    expect(Object.keys(entries)).toContain(DRAFT_ENTRY);
  });

  it('(c) unauthenticated → 401, no R2 mutation', async () => {
    mockAuth.mockResolvedValue({ success: false, error: 'Authentication required', status: 401 });
    const { POST } = await import('@/app/api/v1/packages/upgrade/cover/route');

    const res = await POST(makeReq({ purchaseId: PURCHASE_ID, coverBase64: COVER_B64 }));
    expect(res.status).toBe(401);
    expect(mockR2.put).not.toHaveBeenCalled();
  });

  it('(d) cross-user purchase → 404; cross-tenant ownership → 403', async () => {
    const { POST } = await import('@/app/api/v1/packages/upgrade/cover/route');

    // Cross-user: lookup scoped by user_id finds no row.
    mockGetPurchaseProject.mockResolvedValueOnce(null);
    const res404 = await POST(makeReq({ purchaseId: PURCHASE_ID, coverBase64: COVER_B64 }));
    expect(res404.status).toBe(404);
    expect(mockR2.put).not.toHaveBeenCalled();

    // Cross-tenant: purchase resolves but the project is not owned under the tenant.
    mockVerifyOwnership.mockResolvedValueOnce(false);
    const res403 = await POST(makeReq({ purchaseId: PURCHASE_ID, coverBase64: COVER_B64 }));
    expect(res403.status).toBe(403);
    expect(mockR2.put).not.toHaveBeenCalled();
  });

  it('(e) missing ZIP — PROJECT_DOCS.get returns null → 404, no R2 put', async () => {
    mockR2.get.mockResolvedValue(null);
    const { POST } = await import('@/app/api/v1/packages/upgrade/cover/route');

    const res = await POST(makeReq({ purchaseId: PURCHASE_ID, coverBase64: COVER_B64 }));
    expect(res.status).toBe(404);
    expect(mockR2.put).not.toHaveBeenCalled();
  });

  it('(f) bad body — missing coverBase64 / non-numeric purchaseId → 400', async () => {
    const { POST } = await import('@/app/api/v1/packages/upgrade/cover/route');

    const resMissing = await POST(makeReq({ purchaseId: PURCHASE_ID }));
    expect(resMissing.status).toBe(400);

    const resBadId = await POST(makeReq({ purchaseId: 'not-a-number', coverBase64: COVER_B64 }));
    expect(resBadId.status).toBe(400);

    expect(mockR2.put).not.toHaveBeenCalled();
  });
});
