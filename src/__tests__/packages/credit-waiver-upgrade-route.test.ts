/**
 * EBATT-897 Sprint 3 — the upgrade route passes the site's waiver to the deduct primitive.
 *
 * A waived tenant must call `atomicUpgradeAndDeduct` with `waived: true` (which records the
 * purchase at 0 credits), while the `ebatt` pin keeps `waived: false` and today's paid path. The
 * mock block mirrors upgrade-route.test.ts; that suite's paid-path assertions are unchanged.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { DEFAULT_SITE_SETTINGS } from '@/lib/tenant/site-settings';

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

const mockGetProjectContext = vi.fn();
vi.mock('@/lib/project-context/queries', () => ({
  getProjectContext: (...a: unknown[]) => mockGetProjectContext(...a),
}));

const mockResolveManufacturerDocs = vi.fn();
vi.mock('@/lib/packages/atlas-bundle', () => ({
  resolveManufacturerDocs: (...a: unknown[]) => mockResolveManufacturerDocs(...a),
}));

const PROJECT = '11111111-1111-4111-8111-111111111111';
const USER = 'user-001';
const DRAFT_A = '22222222-2222-4222-8222-222222222222';
const PDF_B64 = Buffer.from('%PDF-1.7 test').toString('base64');

function authSuccess(tenant: Record<string, unknown>) {
  return {
    success: true as const,
    context: {
      authMethod: 'session' as const,
      userId: USER,
      email: 'e@ebatt.ai',
      tenantId: String(tenant.id),
      role: 'user' as const,
      rateLimitTier: 'free' as const,
    },
    tenant,
  };
}

const waivedTenant = {
  id: 'ra-bs-waive',
  domain: 'ra-bs-waive.test',
  corsOrigin: 'https://ra-bs-waive.test',
  siteSettings: { ...DEFAULT_SITE_SETTINGS, creditsWaived: true },
};
const ebattTenant = { id: 'ebatt', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai' };

function draft(id: string, docType: string) {
  return {
    docRegisterId: id,
    docNumber: `PRJ-${docType}-001`,
    docType,
    title: 't',
    currentStatus: 'S0',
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

beforeEach(() => {
  (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')] = {
    env: { DB: mockDb, PROJECT_DOCS: mockR2 },
  };
  mockVerifyOwnership.mockResolvedValue(true);
  mockGenerateToken.mockReturnValue('signed.token.xyz');
  mockGetProjectContext.mockResolvedValue(null);
  mockResolveManufacturerDocs.mockResolvedValue([]);
  mockGetUpgradable.mockResolvedValue([draft(DRAFT_A, 'IEEE485')]);
  mockAtomicUpgrade.mockResolvedValue({
    purchaseId: 1,
    regenerationExpiresAt: '2027-01-04 00:00:00',
    creditsDeducted: 0,
    items: [
      { docRegisterId: DRAFT_A, docVersionId: 'v', revisionLetter: 'B', docNumber: 'PRJ-IEEE485-001', sha256: 'a'.repeat(64), createdAt: '' },
    ],
  });
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')];
  vi.clearAllMocks();
});

describe('POST /api/v1/packages/upgrade — EBATT-897 waiver', () => {
  it('(1) waived tenant: passes waived true, answers 201 with creditsDeducted 0', async () => {
    mockAuth.mockResolvedValue(authSuccess(waivedTenant));
    const { POST } = await import('@/app/api/v1/packages/upgrade/route');

    const res = await POST(
      makeReq({ projectId: PROJECT, items: [{ docRegisterId: DRAFT_A, pdfBase64: PDF_B64 }] }),
    );
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body.result.creditsDeducted).toBe(0);
    expect(mockAtomicUpgrade).toHaveBeenCalledWith(
      expect.objectContaining({ waived: true, creditsToDeduct: 3 }),
    );
  });

  it('(2) ebatt tenant: passes waived false and keeps today\'s paid path', async () => {
    mockAuth.mockResolvedValue(authSuccess(ebattTenant));
    const { POST } = await import('@/app/api/v1/packages/upgrade/route');

    await POST(
      makeReq({ projectId: PROJECT, items: [{ docRegisterId: DRAFT_A, pdfBase64: PDF_B64 }] }),
    );

    expect(mockAtomicUpgrade).toHaveBeenCalledWith(
      expect.objectContaining({ waived: false, creditsToDeduct: 3 }),
    );
  });
});
