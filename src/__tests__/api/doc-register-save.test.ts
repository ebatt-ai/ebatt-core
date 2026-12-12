/**
 * Route tests for POST /api/v1/doc-register/save — EBATT-214 Sprint 3.
 *
 * Exercise the route handler end-to-end with mocked D1 + R2 + auth middleware:
 * no live infrastructure, no secrets. Collected by `npm test` since EBATT-568
 * (#1282). As `*.integration.test.ts` this file was excluded by vitest.config.ts
 * and no workflow ran `npm run test:integration`, so I2 went stale unnoticed.
 *
 * Coverage:
 *   I1 POST without session → 401 JSON + Cache-Control: no-store
 *   I2 POST valid session, project not owned → 201 into the user's default project
 *      via ensureDefaultProject (EBATT-216 Sprint 6); the supplied projectId is never saved to
 *   I3 POST valid session + ownership, valid SHA → 201 + SaveResult shape
 *   I4 POST identical payload within 30s → 201 same docVersionId (idempotency)
 *   I5 POST doc_type='FOO' → 400 Zod error
 *   I6 POST with mismatched client SHA → 400 "SHA-256 integrity check failed"
 *   I7 POST docType=CHAT_TRANSCRIPT → 201
 * I8–I11 (calculator revise-in-place, EBATT-561): doc-register-save-revise-in-place.test.ts.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
// Static import: the vi.mock() calls below are hoisted above it, so the route loads
// against the mocks at collection, outside any case's time budget (EBATT-564 pattern).
import { POST } from '@/app/api/v1/doc-register/save/route';
import {
  PROJECT_ID,
  USER_ID,
  TENANT_ID,
  DEFAULT_PROJECT_ID,
  PDF_BYTES,
  pdfSha,
  authSuccess,
  authFailure,
  makeFormRequest,
} from './doc-register-save-fixtures';

// --- Mocks ---

const mockAuth = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockSaveGeneratedDocument = vi.fn();
vi.mock('@/lib/doc-register/save', async () => {
  const actual = await vi.importActual<typeof import('@/lib/doc-register/save')>(
    '@/lib/doc-register/save',
  );
  return {
    ...actual,
    saveGeneratedDocument: (...args: unknown[]) => mockSaveGeneratedDocument(...args),
  };
});

const mockVerifyOwnership = vi.fn();
vi.mock('@/lib/doc-register/ownership', () => ({
  verifyProjectContextOwnership: (...args: unknown[]) => mockVerifyOwnership(...args),
}));

const mockEnsureDefault = vi.fn();
vi.mock('@/lib/project-context/ensure-default', () => ({
  ensureDefaultProject: (...args: unknown[]) => mockEnsureDefault(...args),
}));

const mockDb = { prepare: vi.fn(), batch: vi.fn().mockResolvedValue([]) };
const mockR2 = { put: vi.fn(), head: vi.fn(), delete: vi.fn(), get: vi.fn() };

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for('__cloudflare-context__')
  ] = { env: { DB: mockDb, PROJECT_DOCS: mockR2 } };
  mockVerifyOwnership.mockResolvedValue(true);
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for('__cloudflare-context__')
  ];
  vi.clearAllMocks();
});

describe('POST /api/v1/doc-register/save — auth + ownership', () => {
  it('I1: returns 401 JSON with Cache-Control: no-store when unauthenticated', async () => {
    mockAuth.mockResolvedValue(authFailure());
    const sha = await pdfSha();
    const req = makeFormRequest({
      pdfBlob: new Blob([PDF_BYTES], { type: 'application/pdf' }),
      projectId: PROJECT_ID,
      docType: 'IEEE485',
      status: 'S0',
      sha256: sha,
    });
    const res = await POST(req);
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body.success).toBe(false);
    expect(res.headers.get('Cache-Control')).toMatch(/no-store/);
  });

  it('I2: project not owned → 201 saved to the user default project via ensureDefaultProject, never to the supplied id', async () => {
    // EBATT-216 Sprint 6 replaced the old 403 with a fallback to the caller's own
    // default project (route.ts:179-187). The supplied projectId must never reach the save.
    mockAuth.mockResolvedValue(authSuccess());
    mockVerifyOwnership.mockResolvedValue(false);
    mockEnsureDefault.mockResolvedValue({
      id: DEFAULT_PROJECT_ID,
      projectCode: 'PRJ-INT-DEFAULT',
      created: false,
    });
    const sha = await pdfSha();
    mockSaveGeneratedDocument.mockResolvedValue({
      docRegisterId: 'doc-reg-002',
      docVersionId: 'ver-002',
      revisionLetter: 'A',
      docNumber: 'DC-ALPHA-IEEE485-002',
      sha256: sha,
      createdAt: new Date().toISOString(),
    });

    const req = makeFormRequest({
      pdfBlob: new Blob([PDF_BYTES], { type: 'application/pdf' }),
      projectId: PROJECT_ID,
      docType: 'IEEE485',
      status: 'S0',
      sha256: sha,
    });
    const res = await POST(req);

    expect(res.status).toBe(201);
    expect(mockEnsureDefault).toHaveBeenCalledWith(mockDb, TENANT_ID, {
      kind: 'creator',
      userId: USER_ID,
    });
    expect(mockSaveGeneratedDocument).toHaveBeenCalledTimes(1);
    expect(mockSaveGeneratedDocument).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: DEFAULT_PROJECT_ID }),
    );
  });
});

describe('POST /api/v1/doc-register/save — happy path + idempotency', () => {
  it('I3: returns 201 with SaveResult shape on valid multipart + SHA match', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockSaveGeneratedDocument.mockResolvedValue({
      docRegisterId: 'doc-reg-001',
      docVersionId: 'ver-001',
      revisionLetter: 'A',
      docNumber: 'DC-ALPHA-IEEE485-001',
      sha256: await pdfSha(),
      createdAt: new Date().toISOString(),
    });
    const sha = await pdfSha();
    const req = makeFormRequest({
      pdfBlob: new Blob([PDF_BYTES], { type: 'application/pdf' }),
      projectId: PROJECT_ID,
      docType: 'IEEE485',
      status: 'S0',
      sha256: sha,
    });
    const res = await POST(req);
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body.success).toBe(true);
    expect(body.result.docRegisterId).toBe('doc-reg-001');
    expect(body.result.revisionLetter).toBe('A');
    expect(body.result.docNumber).toBe('DC-ALPHA-IEEE485-001');
  });

  it('I4: identical payload returns same docVersionId (idempotency hit)', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    const sha = await pdfSha();
    // Orchestrator returns the SAME docVersionId on both calls — simulating
    // the 30s idempotency window returning the existing row.
    mockSaveGeneratedDocument.mockResolvedValue({
      docRegisterId: 'doc-reg-001',
      docVersionId: 'ver-stable-001',
      revisionLetter: 'A',
      docNumber: 'DC-ALPHA-IEEE485-001',
      sha256: sha,
      createdAt: new Date().toISOString(),
    });
    const makeReq = () =>
      makeFormRequest({
        pdfBlob: new Blob([PDF_BYTES], { type: 'application/pdf' }),
        projectId: PROJECT_ID,
        docType: 'IEEE485',
        status: 'S0',
        sha256: sha,
      });

    const res1 = await POST(makeReq());
    const body1 = await res1.json();
    const res2 = await POST(makeReq());
    const body2 = await res2.json();

    expect(res1.status).toBe(201);
    expect(res2.status).toBe(201);
    expect(body1.result.docVersionId).toBe(body2.result.docVersionId);
  });

  it('I7: accepts docType=CHAT_TRANSCRIPT → 201 (client-rendered transcript save)', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockSaveGeneratedDocument.mockResolvedValue({
      docRegisterId: 'doc-reg-001',
      docVersionId: 'ver-001',
      revisionLetter: 'A',
      docNumber: 'DC-ALPHA-CHAT_TRANSCRIPT-001',
      sha256: await pdfSha(),
      createdAt: new Date().toISOString(),
    });
    const sha = await pdfSha();
    const req = makeFormRequest({
      pdfBlob: new Blob([PDF_BYTES], { type: 'application/pdf' }),
      projectId: PROJECT_ID,
      docType: 'CHAT_TRANSCRIPT',
      status: 'S0',
      sha256: sha,
    });
    const res = await POST(req);
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body.success).toBe(true);
    expect(body.result.docNumber).toBe('DC-ALPHA-CHAT_TRANSCRIPT-001');
  });
});

describe('POST /api/v1/doc-register/save — validation + integrity', () => {
  it('I5: returns 400 on unknown doc_type', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    const sha = await pdfSha();
    const req = makeFormRequest({
      pdfBlob: new Blob([PDF_BYTES], { type: 'application/pdf' }),
      projectId: PROJECT_ID,
      docType: 'FOO', // invalid enum
      status: 'S0',
      sha256: sha,
    });
    const res = await POST(req);
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error?.type).toBe('validation_error');
  });

  it('I6: returns 400 with message "SHA-256 integrity check failed" on mismatched client SHA', async () => {
    mockAuth.mockResolvedValue(authSuccess());
    const req = makeFormRequest({
      pdfBlob: new Blob([PDF_BYTES], { type: 'application/pdf' }),
      projectId: PROJECT_ID,
      docType: 'IEEE485',
      status: 'S0',
      // deliberately wrong SHA (64 hex chars but not the real one)
      sha256: '0'.repeat(64),
    });
    const res = await POST(req);
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error?.message).toBe('SHA-256 integrity check failed');
  });
});
