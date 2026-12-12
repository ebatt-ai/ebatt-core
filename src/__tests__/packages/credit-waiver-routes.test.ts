/**
 * EBATT-897 Sprint 2 — route wiring for the credit waiver.
 *
 * Cases 4-5: POST /api/v1/packages/document-set skips the balance gate only on a waived tenant.
 * Cases 6-7, 9: assembleProjectPackage skips the pre-flight, passes `waived` to the deduct and
 * keeps today's unknown-error rule. Case 8: the project-package route passes the tenant's waiver
 * (true for ra-bs-waive, false for ebatt).
 *
 * The project-package module is wrapped, not replaced: the wrapper delegates to the real service,
 * so cases 6/7/9 exercise production code while case 8 can assert the route's argument.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { DEFAULT_SITE_SETTINGS } from '@/lib/tenant/site-settings';
import type { ProjectPackageResult } from '@/lib/packages/project-package';

const mocks = vi.hoisted(() => ({
  real: null as unknown as typeof import('@/lib/packages/project-package'),
  assemble: vi.fn(),
  auth: vi.fn(),
  ownership: vi.fn(),
  getCreditBalance: vi.fn(),
  deduct: vi.fn(),
  buildZip: vi.fn(),
  storeZip: vi.fn(),
  getDocFiles: vi.fn(),
  save: vi.fn(),
  getProject: vi.fn(),
  getDocs: vi.fn(),
}));

vi.mock('@/lib/api/auth-middleware', () => ({ authenticateRequest: mocks.auth }));
vi.mock('@/lib/doc-register/ownership', () => ({
  verifyProjectContextOwnership: mocks.ownership,
}));
vi.mock('@/lib/credits/manager', () => ({ getCreditBalance: mocks.getCreditBalance }));
vi.mock('@/lib/packages/queries', () => ({
  atomicDeductForDocumentSet: mocks.deduct,
}));
vi.mock('@/lib/packages/document-set', () => ({
  buildDocumentSetZip: mocks.buildZip,
  storeAndTokenizeDocumentSet: mocks.storeZip,
}));
vi.mock('@/lib/packages/assembler', () => ({ getDocFilesForPackage: mocks.getDocFiles }));
vi.mock('@/lib/doc-register/save', () => ({ saveGeneratedDocument: mocks.save }));
vi.mock('@/lib/project-context/queries', () => ({ getProjectContext: mocks.getProject }));
vi.mock('@/lib/doc-register/queries', () => ({
  getDocumentsByProjectForCard: mocks.getDocs,
}));
vi.mock('@/lib/packages/project-package', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/packages/project-package')>();
  mocks.real = actual;
  return { ...actual, assembleProjectPackage: mocks.assemble };
});

import { POST as postDocumentSet } from '@/app/api/v1/packages/document-set/route';
import { POST as postProjectPackage } from '@/app/api/v1/projects/[id]/package/route';

const CF = Symbol.for('__cloudflare-context__');
const USER = 'user-897';
const PROJECT = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-12-05T00:00:00Z');

const WAIVED_TENANT = {
  id: 'ra-bs-waive',
  domain: 'ra-bs-waive.test',
  corsOrigin: 'https://ra-bs-waive.test',
  siteSettings: { ...DEFAULT_SITE_SETTINGS, creditsWaived: true },
};
const EBATT_TENANT = {
  id: 'ebatt',
  domain: 'ebatt.ai',
  corsOrigin: 'https://ebatt.ai',
  siteSettings: { ...DEFAULT_SITE_SETTINGS },
};

const RESULT: ProjectPackageResult = {
  docRegisterId: 'reg-1',
  docNumber: 'ZR-108-PROJECT_PACKAGE-001',
  pageCount: 1,
  merged: [],
  skipped: [],
  missing: [],
  purchaseId: 42,
  creditsDeducted: 0,
  downloadUrl: '/api/v1/doc-register/reg-1/download?projectId=p1',
};

function authFor(tenant: typeof WAIVED_TENANT): unknown {
  return {
    success: true,
    context: {
      authMethod: 'session',
      userId: USER,
      email: 'e@ra-bs-waive.test',
      tenantId: tenant.id,
      role: 'user',
      rateLimitTier: 'free',
    },
    tenant,
  };
}

function docRequest(): NextRequest {
  return new NextRequest('http://localhost/api/v1/packages/document-set', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId: PROJECT }),
  });
}

function packageRequest(): Request {
  return new NextRequest('http://localhost/api/v1/projects/p1/package', {
    method: 'POST',
    body: '{}',
  });
}

function serviceDb(): unknown {
  const run = vi.fn(async () => ({ success: true }));
  return { prepare: vi.fn(() => ({ bind: vi.fn(() => ({ run })) })) };
}

function assembleArgs(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    db: serviceDb(),
    r2: { get: vi.fn() },
    tenantId: ASSEMBLE_TENANT,
    userId: USER,
    project: { id: PROJECT, name: 'RA project', projectCode: 'RA897' },
    missing: [],
    notApplicable: [],
    now: NOW,
    ...overrides,
  };
}

const ASSEMBLE_TENANT = 'tenant-1';

beforeEach(() => {
  (globalThis as Record<symbol, unknown>)[CF] = {
    env: { DB: { prepare: vi.fn() }, PROJECT_DOCS: { put: vi.fn(), delete: vi.fn() } },
  };
  mocks.auth.mockResolvedValue(authFor(EBATT_TENANT));
  mocks.ownership.mockResolvedValue(true);
  mocks.getCreditBalance.mockResolvedValue({ total_credits: 10 });
  mocks.deduct.mockResolvedValue({ purchaseId: 501, creditsDeducted: 3 });
  mocks.buildZip.mockResolvedValue({ zipBytes: new Uint8Array([1]), documentCount: 1, totalBytes: 1 });
  mocks.storeZip.mockResolvedValue({
    r2Key: `packages/${PROJECT}/1.zip`,
    zipDownloadUrl: '/api/v1/packages/1/download?token=t',
  });
  mocks.getDocFiles.mockResolvedValue([]);
  mocks.save.mockResolvedValue({
    docRegisterId: 'doc-pkg-1',
    docVersionId: 'v1',
    revisionLetter: 'A',
    docNumber: 'RA897-PROJECT_PACKAGE-001',
    sha256: 'abc',
    createdAt: NOW.toISOString(),
  });
  mocks.getProject.mockResolvedValue({ id: 'p1', name: 'RA project', projectCode: 'RA897' });
  mocks.getDocs.mockResolvedValue([]);
  mocks.assemble.mockImplementation((args: unknown) =>
    mocks.real.assembleProjectPackage(
      args as Parameters<typeof mocks.real.assembleProjectPackage>[0],
    ));
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF];
  vi.clearAllMocks();
});

describe('document-set route — EBATT-897 waiver', () => {
  it('(4) waived tenant at zero balance: 201, 0 credits, no balance read, deduct gets waived', async () => {
    mocks.auth.mockResolvedValue(authFor(WAIVED_TENANT));
    mocks.deduct.mockResolvedValue({ purchaseId: 7, creditsDeducted: 0 });

    const res = await postDocumentSet(docRequest());
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body.result.creditsDeducted).toBe(0);
    expect(mocks.getCreditBalance).not.toHaveBeenCalled();
    expect(mocks.deduct).toHaveBeenCalledWith(
      expect.objectContaining({ waived: true, creditsToDeduct: 3 }),
    );
  });

  it('(5) tenant ebatt at zero balance: 402, deduct not called', async () => {
    mocks.getCreditBalance.mockResolvedValue({ total_credits: 0 });

    const res = await postDocumentSet(docRequest());
    const body = await res.json();

    expect(res.status).toBe(402);
    expect(body.error.message).toBe('Insufficient credits');
    expect(mocks.deduct).not.toHaveBeenCalled();
  });
});

describe('assembleProjectPackage — EBATT-897 waiver', () => {
  it('(6) waived: skips the balance read and passes waived to the deduct', async () => {
    mocks.getCreditBalance.mockResolvedValue({ total_credits: 0 });
    mocks.deduct.mockResolvedValue({ purchaseId: 1, creditsDeducted: 0 });

    const out = await mocks.assemble(assembleArgs({ waived: true }));

    expect(out.kind).toBe('assembled');
    expect(out.result.creditsDeducted).toBe(0);
    expect(mocks.getCreditBalance).not.toHaveBeenCalled();
    expect(mocks.deduct).toHaveBeenCalledWith(expect.objectContaining({ waived: true }));
  });

  it('(7) not waived at zero balance: insufficient_credits, deduct not called', async () => {
    mocks.getCreditBalance.mockResolvedValue({ total_credits: 0 });

    const out = await mocks.assemble(assembleArgs());

    expect(out).toEqual({ kind: 'insufficient_credits', available: 0 });
    expect(mocks.deduct).not.toHaveBeenCalled();
  });
});

describe('project-package route — EBATT-897 waiver', () => {
  it('(8) passes waived true for ra-bs-waive and false for ebatt', async () => {
    mocks.assemble.mockResolvedValue({ kind: 'assembled', result: RESULT });

    mocks.auth.mockResolvedValue(authFor(WAIVED_TENANT));
    const waived = await postProjectPackage(packageRequest() as never, {
      params: Promise.resolve({ id: 'p1' }),
    });
    expect(waived.status).toBe(201);
    expect(mocks.assemble).toHaveBeenLastCalledWith(expect.objectContaining({ waived: true }));

    mocks.auth.mockResolvedValue(authFor(EBATT_TENANT));
    await postProjectPackage(packageRequest() as never, { params: Promise.resolve({ id: 'p1' }) });
    expect(mocks.assemble).toHaveBeenLastCalledWith(expect.objectContaining({ waived: false }));
  });
});

describe('assembleProjectPackage — waived charge errors', () => {
  it('(9) an unknown deduct error still rejects and keeps the package', async () => {
    mocks.deduct.mockRejectedValue(new Error('boom'));
    const args = assembleArgs({ waived: true });

    await expect(mocks.assemble(args)).rejects.toThrow('boom');
    expect((args.db as { prepare: ReturnType<typeof vi.fn> }).prepare).not.toHaveBeenCalled();
  });
});
