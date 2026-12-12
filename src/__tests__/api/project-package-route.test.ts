/**
 * EBATT-547 Sprint 4 — POST /api/v1/projects/[id]/package route contract (spec §4.3,
 * §5 Sprint 4 cases 1–9, plus the 503 missing-binding branch).
 *
 * Mocked at the module boundary: authenticateRequest, getProjectContext,
 * getDocumentsByProjectForCard and assembleProjectPackage (importOriginal keeps
 * MAX_PACKAGE_INPUT_BYTES real). computePackageChecklist and CREDIT_COSTS are real,
 * so case 4 exercises the genuine missing / N/A slot mapping.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import type { DocumentsCardRow } from '@/lib/doc-register/queries';
import type { AssembleOutcome, ProjectPackageResult } from '@/lib/packages/project-package';
import { CREDIT_COSTS } from '@/lib/credits/types';

const mockAuth = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...a: unknown[]) => mockAuth(...a),
}));

const mockGetProject = vi.fn();
vi.mock('@/lib/project-context/queries', () => ({
  getProjectContext: (...a: unknown[]) => mockGetProject(...a),
}));

const mockGetDocs = vi.fn();
vi.mock('@/lib/doc-register/queries', () => ({
  getDocumentsByProjectForCard: (...a: unknown[]) => mockGetDocs(...a),
}));

const mockAssemble = vi.fn();
vi.mock('@/lib/packages/project-package', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/packages/project-package')>()),
  assembleProjectPackage: (...a: unknown[]) => mockAssemble(...a),
}));

import { POST } from '@/app/api/v1/projects/[id]/package/route';

const CF = Symbol.for('__cloudflare-context__');
const USER = 'user-547';
const TENANT = 'ebatt';
const COST = CREDIT_COSTS.project_package;
const IEEE485_LABEL = 'IEEE 485 Battery Sizing (eBatt)';
const H2_VENDOR_LABEL = 'Vendor H₂ Venting Calculation';
const PLACEHOLDER_LABEL = 'Linking Diagram (planned)';

const RESULT: ProjectPackageResult = {
  docRegisterId: 'reg-1',
  docNumber: 'ZR-108-PROJECT_PACKAGE-001',
  pageCount: 1,
  merged: [],
  skipped: [],
  missing: [IEEE485_LABEL],
  purchaseId: 42,
  creditsDeducted: COST,
  downloadUrl: '/api/v1/doc-register/reg-1/download?projectId=p1',
};

const FLOOR_DOC: DocumentsCardRow = {
  id: 'd1', docNumber: 'ZR-108-FLOOR-001', title: 'Layout', docType: 'FLOOR', originator: 'SYSTEM',
  currentRev: 1, revisionLetter: 'A', currentStatus: 'S0', updatedAt: 1,
  latestVersionSha256: 'abc', latestVersionSealedExternally: 0,
};

function post(body?: string): Promise<Response> {
  const req = new NextRequest('http://localhost/api/v1/projects/p1/package', { method: 'POST', body });
  return POST(req, { params: Promise.resolve({ id: 'p1' }) });
}

function outcome(o: AssembleOutcome): void {
  mockAssemble.mockResolvedValue(o);
}

beforeEach(() => {
  (globalThis as Record<symbol, unknown>)[CF] = { env: { DB: {}, PROJECT_DOCS: {} } };
  mockAuth.mockResolvedValue({ success: true, context: { userId: USER, tenantId: TENANT }, tenant: {} });
  mockGetProject.mockResolvedValue({ id: 'p1', name: 'Substation 7', projectCode: 'PRJ-abc123' });
  mockGetDocs.mockResolvedValue([]);
  outcome({ kind: 'assembled', result: RESULT });
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF];
  vi.clearAllMocks();
});

describe('POST /api/v1/projects/[id]/package', () => {
  it('should return 503 when the DB binding is missing', async () => {
    (globalThis as Record<symbol, unknown>)[CF] = { env: { PROJECT_DOCS: {} } };
    expect((await post('{}')).status).toBe(503);
    expect(mockAssemble).not.toHaveBeenCalled();
  });

  it('should return 401 with no session and not assemble (case 1)', async () => {
    mockAuth.mockResolvedValue({ success: false, error: 'Authentication required', status: 401 });
    expect((await post('{}')).status).toBe(401);
    expect(mockAssemble).not.toHaveBeenCalled();
  });

  it('should return 404 authorization_error when the project is not the caller\'s (case 2)', async () => {
    mockGetProject.mockResolvedValue(null);
    const res = await post('{}');
    expect(res.status).toBe(404);
    expect((await res.json()).error.type).toBe('authorization_error');
    expect(mockAssemble).not.toHaveBeenCalled();
  });

  it('should return 400 for a malformed body and treat empty or invalid JSON as {} (case 3)', async () => {
    expect((await post(JSON.stringify({ notApplicable: 'x' }))).status).toBe(400);
    expect(mockAssemble).not.toHaveBeenCalled();
    expect((await post()).status).toBe(201);
    expect((await post('not json')).status).toBe(201);
    expect(mockAssemble).toHaveBeenCalledTimes(2);
    expect(mockAssemble.mock.calls[1][0].notApplicable).toEqual([]);
  });

  it('should pass missing and N/A slot labels from the E6 checklist (case 4)', async () => {
    mockGetDocs.mockResolvedValue([FLOOR_DOC]);
    await post(JSON.stringify({ notApplicable: ['vendor_calc_h2', 'nope'] }));
    expect(mockGetDocs).toHaveBeenCalledWith({}, TENANT, 'p1', { limit: 500 });
    const args = mockAssemble.mock.calls[0][0];
    expect(args.missing).toContain(IEEE485_LABEL);
    expect(args.notApplicable).toEqual([H2_VENDOR_LABEL]);
    expect(args.missing).not.toContain(H2_VENDOR_LABEL);
    expect(args.missing).not.toContain(PLACEHOLDER_LABEL);
    expect(args.notApplicable).not.toContain(PLACEHOLDER_LABEL);
    expect(args.project).toEqual({ id: 'p1', name: 'Substation 7', projectCode: 'PRJ-abc123' });
    expect(args.userId).toBe(USER);
    expect(args.tenantId).toBe(TENANT);
  });

  it('should return 402 with creditsNeeded when the balance is short (case 5)', async () => {
    outcome({ kind: 'insufficient_credits', available: 1 });
    const res = await post('{}');
    const body = await res.json();
    expect(res.status).toBe(402);
    expect(body.error.details.creditsNeeded).toBe(COST);
    expect(body.error.message).toMatch(/Nothing was charged\.$/);
  });

  it('should return 413 with the merge limit when filed PDFs are too large (case 6)', async () => {
    outcome({ kind: 'too_large', totalBytes: 30_000_000 });
    const res = await post('{}');
    expect(res.status).toBe(413);
    expect((await res.json()).error.details.limitBytes).toBe(26214400);
  });

  it('should return 500 with creditsCharged 0 when assembly fails before the charge (case 7)', async () => {
    outcome({ kind: 'failed_before_charge', error: 'R2 read failed' });
    const res = await post('{}');
    const body = await res.json();
    expect(res.status).toBe(500);
    expect(body.error.message).toBe('Could not assemble the package. No credits were charged.');
    expect(body.error.details.creditsCharged).toBe(0);
  });

  it('should return 402 for a refused charge and 409 for a raced one (case 8)', async () => {
    outcome({ kind: 'charge_refused', raced: false });
    const refused = await post('{}');
    expect(refused.status).toBe(402);
    expect((await refused.json()).error.message).toContain('no single credit pack');
    outcome({ kind: 'charge_refused', raced: true });
    expect((await post('{}')).status).toBe(409);
  });

  it('should return 201 with the result, or the generic 500 when assembly throws (case 9)', async () => {
    const res = await post('{}');
    const body = await res.json();
    expect(res.status).toBe(201);
    expect(body.result).toEqual(RESULT);
    expect(body.metadata.standard).toBe('EBATT-547');

    mockAssemble.mockRejectedValue(new Error('deduct exploded'));
    const failed = await post('{}');
    expect(failed.status).toBe(500);
    expect((await failed.json()).error.message).toBe('An unexpected error occurred');
  });
});
