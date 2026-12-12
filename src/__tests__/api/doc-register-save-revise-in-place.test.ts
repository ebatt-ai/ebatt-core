/**
 * POST /api/v1/doc-register/save — calculator re-save revises in place (EBATT-561, #1263).
 * Split out of doc-register-save.integration.test.ts by EBATT-568 (#1282) to keep each
 * file under the 300-line gate; I8–I11 are unchanged. Mocked D1 + R2 + auth; no secrets.
 *
 *   I8 calculator docTypes → orchestrator called with reviseExisting: true
 *   I9 non-calculator docTypes → reviseExisting: false
 *   I10 Pro upgrade forwards isProUpgrade + parentDocRegisterId alongside the flag
 *   I11 REVISE_IN_PLACE_DOC_TYPES is exactly the four calculator types, all in DOC_TYPES_V2
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
// Static imports: vi.mock() is hoisted above them (EBATT-564 pattern). The save module
// resolves through its mock factory, which spreads the actual module, exactly as the
// former in-body dynamic import did.
import { POST } from '@/app/api/v1/doc-register/save/route';
import { REVISE_IN_PLACE_DOC_TYPES } from '@/lib/doc-register/save';
import { DOC_TYPES_V2 } from '@/lib/doc-register/types';
import { PROJECT_ID, PDF_BYTES, pdfSha, authSuccess, makeFormRequest } from './doc-register-save-fixtures';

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

describe('POST /api/v1/doc-register/save — calculator re-save revises in place (EBATT-561)', () => {
  async function postDocType(docType: string, extra: Record<string, string> = {}): Promise<number> {
    mockAuth.mockResolvedValue(authSuccess());
    mockSaveGeneratedDocument.mockResolvedValue({
      docRegisterId: 'doc-reg-001',
      docVersionId: 'ver-001',
      revisionLetter: 'B',
      docNumber: `DC-ALPHA-${docType}-001`,
      sha256: await pdfSha(),
      createdAt: new Date().toISOString(),
    });
    const req = makeFormRequest({
      pdfBlob: new Blob([PDF_BYTES], { type: 'application/pdf' }),
      projectId: PROJECT_ID,
      docType,
      status: 'S0',
      sha256: await pdfSha(),
      ...extra,
    });
    return (await POST(req)).status;
  }

  it.each(['IEEE485', 'H2VENT', 'DCSC_REPORT', 'SLD'])(
    'I8: %s save passes reviseExisting: true to the orchestrator',
    async (docType) => {
      expect(await postDocType(docType)).toBe(201);
      expect(mockSaveGeneratedDocument).toHaveBeenCalledWith(
        expect.objectContaining({ docType, reviseExisting: true }),
      );
    },
  );

  it.each(['CHAT_TRANSCRIPT', 'CONTAINER', 'INSTALL'])(
    'I9: %s save passes reviseExisting: false (new document per save)',
    async (docType) => {
      expect(await postDocType(docType)).toBe(201);
      expect(mockSaveGeneratedDocument).toHaveBeenCalledWith(
        expect.objectContaining({ docType, reviseExisting: false }),
      );
    },
  );

  it('I10: Pro upgrade forwards isProUpgrade and parentDocRegisterId with the flag', async () => {
    const status = await postDocType('IEEE485', {
      isProUpgrade: 'true',
      parentDocRegisterId: 'doc-reg-001',
    });
    expect(status).toBe(201);
    expect(mockSaveGeneratedDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        isProUpgrade: true,
        parentDocRegisterId: 'doc-reg-001',
        reviseExisting: true,
      }),
    );
  });

  it('I11: REVISE_IN_PLACE_DOC_TYPES is exactly the calculator docTypes, all valid', async () => {
    expect([...REVISE_IN_PLACE_DOC_TYPES].sort()).toEqual(['DCSC_REPORT', 'H2VENT', 'IEEE485', 'SLD']);
    for (const t of REVISE_IN_PLACE_DOC_TYPES) {
      expect((DOC_TYPES_V2 as readonly string[]).includes(t)).toBe(true);
    }
  });
});
