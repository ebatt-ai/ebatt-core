/**
 * Unit tests for POST /api/v1/packages/upgrade — EBATT-215 Sprint 3.
 * 9 cases (a-i) per plan §4.4:
 *   (a) happy path — 3 drafts → 3 credits, ZIP built, HMAC token
 *   (b) cross-tenant / foreign docRegisterId → 400 not_a_draft_owned_by_user
 *   (c) mid-save throw — atomicUpgradeAndDeduct rejects → 500, no ZIP
 *   (d) unknown docRegisterId (empty drafts) → 400 not_a_draft_owned_by_user
 *   (e) insufficient credits → 402
 *   (f) Erratum E2 — synthetic D1 batch rollback → 500, no side-effects
 *   (g) client bytes persisted unchanged; ZIP entries, no cover; no server render
 *   (h) token mint throws AFTER the atomic write → 201, null link pair, logged
 *       packages_upgrade_zip_unavailable and NOT packages_upgrade_error (#1870)
 *   (i) R2 put rejects AFTER the atomic write → 201, null link pair, no token minted
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { NextRequest } from 'next/server';
import { unzipSync } from 'fflate';

const mockAuth = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...a: unknown[]) => mockAuth(...a),
}));

const mockVerifyOwnership = vi.fn();
vi.mock('@/lib/doc-register/ownership', () => ({
  verifyProjectContextOwnership: (...a: unknown[]) => mockVerifyOwnership(...a),
}));

const mockGetUpgradable = vi.fn();
const mockAtomicUpgrade = vi.fn();
vi.mock('@/lib/packages/queries', () => ({
  getUpgradablePackageItems: (...a: unknown[]) => mockGetUpgradable(...a),
  atomicUpgradeAndDeduct: (...a: unknown[]) => mockAtomicUpgrade(...a),
}));

const mockGenerateToken = vi.fn();
vi.mock('@/lib/delivery/pdf-storage', () => ({
  generateDownloadToken: (...a: unknown[]) => mockGenerateToken(...a),
}));

// EBATT-254 Sprint 5 — new server-render + bundle deps.
const mockGetProjectContext = vi.fn();
vi.mock('@/lib/project-context/queries', () => ({
  getProjectContext: (...a: unknown[]) => mockGetProjectContext(...a),
}));

const mockResolveManufacturerDocs = vi.fn();
vi.mock('@/lib/packages/atlas-bundle', () => ({
  resolveManufacturerDocs: (...a: unknown[]) => mockResolveManufacturerDocs(...a),
}));

// EBATT-266 (#323): the route no longer server-renders the transmittal cover —
// `renderToBuffer` (@react-pdf) crashes on CloudFlare Workers. There is therefore
// NO @react-pdf mock here; the route must not import or call renderToBuffer at all,
// and the ZIP must NOT contain a 00-Transmittal.pdf cover (rendered client-side later).

const PROJECT = '11111111-1111-4111-8111-111111111111';
const USER = 'user-001';
const TENANT = 'ebatt';
const DRAFT_A = '22222222-2222-4222-8222-222222222222';
const DRAFT_B = '33333333-3333-4333-8333-333333333333';
const DRAFT_C = '44444444-4444-4444-8444-444444444444';
const FOREIGN = '55555555-5555-4555-8555-555555555555';

const PDF_B64 = Buffer.from('%PDF-1.7 test').toString('base64');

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

function draft(id: string, docType: string, status: 'S0' | 'S1' = 'S0') {
  return {
    docRegisterId: id,
    docNumber: `PRJ-${docType}-001`,
    docType,
    title: 't',
    currentStatus: status,
    revisionLetter: 'A',
    updatedAt: 1,
  };
}

function makeReq(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/v1/packages/upgrade', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const mockDb = { prepare: vi.fn() };
const mockR2 = { put: vi.fn().mockResolvedValue({}), get: vi.fn() };

/** Parse a console.error argument when it is a structured (JSON) event; null otherwise. */
function parseLoggedEvent(arg: unknown): Record<string, unknown> | null {
  if (typeof arg !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(arg);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

beforeEach(() => {
  (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')] = {
    env: { DB: mockDb, PROJECT_DOCS: mockR2 },
  };
  mockVerifyOwnership.mockResolvedValue(true);
  mockGenerateToken.mockReturnValue('signed.token.xyz');
  // Defaults: no project context / no manufacturer docs.
  mockGetProjectContext.mockResolvedValue(null);
  mockResolveManufacturerDocs.mockResolvedValue([]);
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')];
  vi.clearAllMocks();
});

describe('POST /api/v1/packages/upgrade', () => {
  it('(a) happy path — 3 drafts → 3 credits deducted, ZIP uploaded, HMAC token returned', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockGetUpgradable.mockResolvedValue([
      draft(DRAFT_A, 'INSTALL'),
      draft(DRAFT_B, 'CONTAINER'),
      draft(DRAFT_C, 'LOGISTICS', 'S1'),
    ]);
    mockAtomicUpgrade.mockResolvedValue({
      purchaseId: 42,
      regenerationExpiresAt: '2026-05-20 00:00:00',
      creditsDeducted: 3,
      items: [
        { docRegisterId: DRAFT_A, docVersionId: 'v1', revisionLetter: 'B', docNumber: 'PRJ-INSTALL-001', sha256: 'a'.repeat(64), createdAt: '' },
        { docRegisterId: DRAFT_B, docVersionId: 'v2', revisionLetter: 'B', docNumber: 'PRJ-CONTAINER-001', sha256: 'b'.repeat(64), createdAt: '' },
        { docRegisterId: DRAFT_C, docVersionId: 'v3', revisionLetter: 'C', docNumber: 'PRJ-LOGISTICS-001', sha256: 'c'.repeat(64), createdAt: '' },
      ],
    });
    const { POST } = await import('@/app/api/v1/packages/upgrade/route');

    const res = await POST(
      makeReq({
        projectId: PROJECT,
        items: [
          { docRegisterId: DRAFT_A, pdfBase64: PDF_B64 },
          { docRegisterId: DRAFT_B, pdfBase64: PDF_B64 },
          { docRegisterId: DRAFT_C, pdfBase64: PDF_B64 },
        ],
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body.success).toBe(true);
    expect(body.result.purchaseId).toBe(42);
    expect(body.result.creditsDeducted).toBe(3);
    expect(body.result.items).toHaveLength(3);
    expect(body.result.zipDownloadUrl).toContain('token=');
    expect(body.result.zipDownloadUrl).toContain('/api/v1/packages/42/download');
    expect(body.result.zipDownloadToken).toBe('signed.token.xyz');
    expect(body.result.regenerationExpiresAt).toBe('2026-05-20 00:00:00');
    // EBATT-266: the response carries the cover input for the client-side render.
    expect(body.result.transmittalInput).toBeDefined();
    expect(body.result.transmittalInput).toHaveProperty('projectName');
    expect(body.result.transmittalInput).toHaveProperty('rows');
    expect(body.result.transmittalInput).toHaveProperty('manufacturerDocs');
    expect(mockR2.put).toHaveBeenCalledTimes(1);
    expect((mockR2.put as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe(
      `packages/${PROJECT}/42.zip`,
    );
    // The stored ZIP holds the generated draft entries and NO server-rendered cover.
    const putBuf = (mockR2.put as ReturnType<typeof vi.fn>).mock.calls[0][1] as ArrayBuffer;
    const entries = unzipSync(new Uint8Array(putBuf));
    expect(Object.keys(entries)).toContain('PRJ-INSTALL-001-B.pdf');
    expect(Object.keys(entries)).toContain('PRJ-CONTAINER-001-B.pdf');
    expect(Object.keys(entries)).toContain('PRJ-LOGISTICS-001-C.pdf');
    expect(Object.keys(entries)).not.toContain('00-Transmittal.pdf');
  });

  it('(b) foreign docRegisterId not in drafts list → 400 not_a_draft_owned_by_user', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockGetUpgradable.mockResolvedValue([draft(DRAFT_A, 'INSTALL')]);
    const { POST } = await import('@/app/api/v1/packages/upgrade/route');

    const res = await POST(
      makeReq({
        projectId: PROJECT,
        items: [{ docRegisterId: FOREIGN, pdfBase64: PDF_B64 }],
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(JSON.stringify(body.error)).toMatch(/not_a_draft_owned_by_user/);
    expect(mockAtomicUpgrade).not.toHaveBeenCalled();
    expect(mockR2.put).not.toHaveBeenCalled();
  });

  it('(c) mid-save throw — atomicUpgradeAndDeduct rejects → 500, ZIP not built, no R2 put', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockGetUpgradable.mockResolvedValue([draft(DRAFT_A, 'INSTALL'), draft(DRAFT_B, 'CONTAINER')]);
    mockAtomicUpgrade.mockRejectedValue(new Error('saveGeneratedDocument failed on item 2'));
    const { POST } = await import('@/app/api/v1/packages/upgrade/route');

    const res = await POST(
      makeReq({
        projectId: PROJECT,
        items: [
          { docRegisterId: DRAFT_A, pdfBase64: PDF_B64 },
          { docRegisterId: DRAFT_B, pdfBase64: PDF_B64 },
        ],
      }),
    );

    expect(res.status).toBe(500);
    expect(mockR2.put).not.toHaveBeenCalled();
    expect(mockGenerateToken).not.toHaveBeenCalled();
  });

  it('(d) unknown docRegisterId (empty drafts) → 400 not_a_draft_owned_by_user', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockGetUpgradable.mockResolvedValue([]);
    const { POST } = await import('@/app/api/v1/packages/upgrade/route');

    const res = await POST(
      makeReq({
        projectId: PROJECT,
        items: [{ docRegisterId: DRAFT_A, pdfBase64: PDF_B64 }],
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(JSON.stringify(body.error)).toMatch(/not_a_draft_owned_by_user/);
    expect(mockAtomicUpgrade).not.toHaveBeenCalled();
  });

  it('(e) insufficient credits → atomicUpgradeAndDeduct throws → 402', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockGetUpgradable.mockResolvedValue([draft(DRAFT_A, 'INSTALL')]);
    mockAtomicUpgrade.mockRejectedValue(new Error('Insufficient credits for package upgrade'));
    const { POST } = await import('@/app/api/v1/packages/upgrade/route');

    const res = await POST(
      makeReq({
        projectId: PROJECT,
        items: [{ docRegisterId: DRAFT_A, pdfBase64: PDF_B64 }],
      }),
    );

    expect(res.status).toBe(402);
    expect(mockR2.put).not.toHaveBeenCalled();
  });

  it('(f) Erratum E2 — D1 batch rollback simulation → 500, no R2 put, no token issued', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockGetUpgradable.mockResolvedValue([draft(DRAFT_A, 'INSTALL')]);
    // Synthetic D1 rollback: atomicUpgradeAndDeduct throws AFTER saves have
    // succeeded but batch INSERT fails. Contract is that credits + purchase
    // record both stay at pre-call values — verified here by asserting the
    // route produced no ZIP upload and no download token.
    mockAtomicUpgrade.mockRejectedValue(
      new Error('D1 batch rollback: package_purchases INSERT failed after UPDATE credits'),
    );
    const { POST } = await import('@/app/api/v1/packages/upgrade/route');

    const res = await POST(
      makeReq({
        projectId: PROJECT,
        items: [{ docRegisterId: DRAFT_A, pdfBase64: PDF_B64 }],
      }),
    );

    expect(res.status).toBe(500);
    expect(mockR2.put).not.toHaveBeenCalled();
    expect(mockGenerateToken).not.toHaveBeenCalled();
  });

  // EBATT-672 Sprint 4 — the route no longer renders anything server-side: it
  // persists the browser's bytes unchanged. EBATT-266 (#323) — the transmittal
  // cover is also NOT server-rendered, so the ZIP has the drawing + manufacturer
  // entries and NO 00-Transmittal.pdf; credits deduct exactly once.
  it('(g) FLOOR draft → client bytes persisted unchanged; ZIP has drawing + manufacturer entries, NO cover; credits deduct once; no render import/call in the route', async () => {
    const MFR_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x4d, 0x46, 0x52]); // "%PDF-MFR"
    const CLIENT_BYTES = Uint8Array.from(Buffer.from(PDF_B64, 'base64'));
    mockAuth.mockResolvedValue(authSuccess());
    mockGetUpgradable.mockResolvedValue([draft(DRAFT_A, 'FLOOR'), draft(DRAFT_B, 'INSTALL')]);
    mockGetProjectContext.mockResolvedValue({
      id: PROJECT,
      name: 'Acme Substation',
      projectCode: 'ACME-001',
      drawingSet: { inputsHash: 'hash-abc', floorDocId: null, elevationDocId: null, floor3dDocId: null, generatedAt: '' },
      selectedBattery: { snapshot: { manufacturer: 'EnerSys', model: 'X' } },
    });
    // One available manufacturer doc, sourced from R2 (PROJECT_DOCS.get).
    mockResolveManufacturerDocs.mockResolvedValue([
      { label: 'EnerSys Datasheet', available: true, note: null, source: { kind: 'r2', bucket: 'PROJECT_DOCS', key: 'mfr/enersys.pdf' } },
    ]);
    mockR2.get.mockResolvedValue({ arrayBuffer: async () => MFR_BYTES.buffer.slice(0) });
    mockAtomicUpgrade.mockResolvedValue({
      purchaseId: 77,
      regenerationExpiresAt: '2026-07-13 00:00:00',
      creditsDeducted: 3,
      items: [
        { docRegisterId: DRAFT_A, docVersionId: 'v1', revisionLetter: 'B', docNumber: 'PRJ-FLOOR-001', sha256: 'a'.repeat(64), createdAt: '' },
        { docRegisterId: DRAFT_B, docVersionId: 'v2', revisionLetter: 'B', docNumber: 'PRJ-INSTALL-001', sha256: 'b'.repeat(64), createdAt: '' },
      ],
    });
    const { POST } = await import('@/app/api/v1/packages/upgrade/route');

    const res = await POST(
      makeReq({
        projectId: PROJECT,
        items: [
          { docRegisterId: DRAFT_A, pdfBase64: PDF_B64 },
          { docRegisterId: DRAFT_B, pdfBase64: PDF_B64 },
        ],
      }),
    );
    expect(res.status).toBe(201);

    // The atomic save received the browser's FLOOR bytes unchanged. Credits
    // deducted exactly once.
    const atomicArg = mockAtomicUpgrade.mock.calls[0][0] as { creditsToDeduct: number; items: Array<{ docType: string; pdfBytes: ArrayBuffer }> };
    expect(mockAtomicUpgrade).toHaveBeenCalledTimes(1);
    expect(atomicArg.creditsToDeduct).toBe(3);
    const floorItem = atomicArg.items.find((it) => it.docType === 'FLOOR')!;
    expect(Array.from(new Uint8Array(floorItem.pdfBytes))).toEqual(Array.from(CLIENT_BYTES));
    const installItem = atomicArg.items.find((it) => it.docType === 'INSTALL')!;
    expect(Array.from(new Uint8Array(installItem.pdfBytes))).toEqual(Array.from(CLIENT_BYTES));

    // ZIP contains the generated drawing entry + the manufacturer entry, and NO cover.
    const putBuf = (mockR2.put as ReturnType<typeof vi.fn>).mock.calls[0][1] as ArrayBuffer;
    const entries = unzipSync(new Uint8Array(putBuf));
    expect(Object.keys(entries)).toContain('PRJ-FLOOR-001-B.pdf');
    expect(Object.keys(entries)).toContain('manufacturer/EnerSys_Datasheet.pdf');
    expect(Object.keys(entries)).not.toContain('00-Transmittal.pdf');

    // The response carries transmittalInput for the client-side cover render.
    const body = await res.json();
    expect(body.result.transmittalInput).toBeDefined();

    // Static half of "no render function is called": the route neither imports
    // the producer / drawing source nor calls pdf( (EBATT-672, #1834).
    const routeSource = fs.readFileSync(
      path.join(process.cwd(), 'src/app/api/v1/packages/upgrade/route.ts'),
      'utf8',
    );
    expect(routeSource).not.toMatch(/['"]@\/lib\/packages\/producer-dispatch['"]/);
    expect(routeSource).not.toMatch(/['"]@\/lib\/packages\/drawing-source['"]/);
    expect(routeSource).not.toMatch(/\bpdf\s*\(/);
  });

  // EBATT-690 (#1870): the ZIP build, R2 put and token mint run AFTER the atomic
  // commit. A failure there must not surface as a 500 — the revisions, the purchase
  // row and the credit deduct are already durable, so the route answers 201 with a
  // null zipDownloadUrl/zipDownloadToken pair and logs a structured event.
  // NOTE: the file's afterEach only calls vi.clearAllMocks(), which does NOT restore
  // a vi.spyOn — hence mockRestore() in the finally (operator amendment N2).
  it('(h) token mint throws after the atomic write → 201, null link pair, credits once, logged', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      mockAuth.mockResolvedValue(authSuccess());
      mockGetUpgradable.mockResolvedValue([draft(DRAFT_A, 'INSTALL')]);
      mockAtomicUpgrade.mockResolvedValue({
        purchaseId: 42,
        regenerationExpiresAt: '2026-05-20 00:00:00',
        creditsDeducted: 3,
        items: [
          { docRegisterId: DRAFT_A, docVersionId: 'v1', revisionLetter: 'B', docNumber: 'PRJ-INSTALL-001', sha256: 'a'.repeat(64), createdAt: '' },
        ],
      });
      mockGenerateToken.mockImplementation(() => {
        throw new Error('SECRET_DOWNLOAD_KEY environment variable is not set');
      });
      const { POST } = await import('@/app/api/v1/packages/upgrade/route');

      const res = await POST(
        makeReq({
          projectId: PROJECT,
          items: [{ docRegisterId: DRAFT_A, pdfBase64: PDF_B64 }],
        }),
      );
      const body = await res.json();

      expect(res.status).toBe(201);
      expect(body.success).toBe(true);
      expect(body.result.purchaseId).toBe(42);
      expect(body.result.creditsDeducted).toBe(3);
      expect(body.result.items).toHaveLength(1);
      expect(body.result.zipDownloadUrl).toBeNull();
      expect(body.result.zipDownloadToken).toBeNull();
      expect(body.result.transmittalInput).toBeDefined();
      expect(mockAtomicUpgrade).toHaveBeenCalledTimes(1);
      expect(mockR2.put).toHaveBeenCalledTimes(1);

      const logged = errorSpy.mock.calls
        .map((call) => parseLoggedEvent(call[0]))
        .filter((event): event is Record<string, unknown> => event !== null);
      expect(
        logged.some(
          (event) => event.event === 'packages_upgrade_zip_unavailable' && event.purchaseId === 42,
        ),
      ).toBe(true);
      // N4: the post-commit throw must never reach the generic catch.
      expect(logged.some((event) => event.event === 'packages_upgrade_error')).toBe(false);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('(i) R2 put rejects after the atomic write → 201, null link pair, no token minted, logged', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      mockAuth.mockResolvedValue(authSuccess());
      mockGetUpgradable.mockResolvedValue([draft(DRAFT_A, 'INSTALL')]);
      mockAtomicUpgrade.mockResolvedValue({
        purchaseId: 42,
        regenerationExpiresAt: '2026-05-20 00:00:00',
        creditsDeducted: 3,
        items: [
          { docRegisterId: DRAFT_A, docVersionId: 'v1', revisionLetter: 'B', docNumber: 'PRJ-INSTALL-001', sha256: 'a'.repeat(64), createdAt: '' },
        ],
      });
      mockR2.put.mockRejectedValueOnce(new Error('R2 unavailable'));
      const { POST } = await import('@/app/api/v1/packages/upgrade/route');

      const res = await POST(
        makeReq({
          projectId: PROJECT,
          items: [{ docRegisterId: DRAFT_A, pdfBase64: PDF_B64 }],
        }),
      );
      const body = await res.json();

      expect(res.status).toBe(201);
      expect(body.result.zipDownloadUrl).toBeNull();
      expect(body.result.zipDownloadToken).toBeNull();
      expect(mockGenerateToken).not.toHaveBeenCalled();
      expect(mockAtomicUpgrade).toHaveBeenCalledTimes(1);

      const logged = errorSpy.mock.calls
        .map((call) => parseLoggedEvent(call[0]))
        .filter((event): event is Record<string, unknown> => event !== null);
      expect(
        logged.some(
          (event) => event.event === 'packages_upgrade_zip_unavailable' && event.purchaseId === 42,
        ),
      ).toBe(true);
    } finally {
      errorSpy.mockRestore();
    }
  });
});
