/**
 * EBATT-627 Sprint 5: the drawings request body carries an optional distribution topology (DP5), and both
 * routes forward it into the compose input unchanged. The harness mirrors `../prepare/__tests__/route.test.ts`
 * and `./route.test.ts` without importing them: hoisted auth mock, a cloudflare-context DB stub, and a mocked
 * sheet composer whose spies record the input each route builds. Cases 1-6 are spec §5 Sprint 5.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { data as optimalSystem } from '@/lib/3d/fixtures/optimal';
import type { DrawingSheet } from '@/lib/drawings/sheet-model';
import { TWO_STRING_TWO_BUS } from '@/lib/distribution/fixtures/two-string-two-bus';
import { requestSchema } from '@/app/api/v1/projects/[id]/drawings/_shared';
import type { BatteryReviewState } from '@/lib/batteries/review-caveat';

const mockAuth = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockCompose = vi.fn();
const mockHash = vi.fn(async (..._args: unknown[]) => 'hash-abc');
vi.mock('@/lib/drawings/sheet-composer', () => ({
  composeDrawingSet: (...args: unknown[]) => mockCompose(...args),
  hashDrawingInputs: (...args: unknown[]) => mockHash(...args),
}));

const mockGenerateDocNumber = vi.fn();
vi.mock('@/lib/doc-register/doc-number', () => ({
  generateDocNumber: (...args: unknown[]) => mockGenerateDocNumber(...args),
}));

const mockSave = vi.fn();
vi.mock('@/lib/doc-register/save', () => ({
  saveGeneratedDocument: (...args: unknown[]) => mockSave(...args),
  SaveValidationError: class SaveValidationError extends Error {},
}));

const mockPatch = vi.fn(async (..._args: unknown[]) => ({}));
vi.mock('@/lib/project-context/queries', () => ({
  patchProjectContext: (...args: unknown[]) => mockPatch(...args),
}));

// EBATT-719 Sprint 6: both routes read the selected battery's status; null by default so these
// distribution cases keep exercising only the topology forwarding they were written for (D46).
const mockReviewStatus = vi.fn(async (..._args: unknown[]) => null as BatteryReviewState | null);
vi.mock('@/lib/batteries/review-status-lookup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/batteries/review-status-lookup')>()),
  getSelectedBatteryReviewStatus: (...args: unknown[]) => mockReviewStatus(...args),
}));

const TENANT_X = 'tenant-x';
const USER_ID = 'user-u1';
const PROJECT_ID = 'pc-627';
const PROJECT_ROW = { id: PROJECT_ID, name: 'RA-627', project_code: 'PRJ-627' };
const PDF_TYPES = ['FLOOR', 'ELEVATION_2D', 'FLOOR3D'] as const;

const mockR2Put = vi.fn(async (..._args: unknown[]) => ({}));

function mkDb(): { prepare: ReturnType<typeof vi.fn> } {
  return {
    prepare: vi.fn((_sql: string) => ({
      bind: (..._args: unknown[]) => ({ first: vi.fn(async () => PROJECT_ROW) }),
    })),
  };
}

const mkSheet = (): DrawingSheet => ({ titleBlock: { docNumber: null } } as unknown as DrawingSheet);

/** The Sprint 4 cabinet body (`distribution-drawings.test.ts` cabinetBody), unparsed. */
const baseBody = (): Record<string, unknown> => ({
  systemData: optimalSystem,
  room: { roomLengthM: 4, roomWidthM: 3,
    cabinets: [{ rackId: 'R1', role: 'battery', xM: 1, yM: 1, widthM: 0.6, depthM: 0.8 }], ports: [] },
  electrical: {},
  issueDate: '2026-10-07',
});
const withTopology = (distribution: unknown = TWO_STRING_TWO_BUS): Record<string, unknown> =>
  ({ ...baseBody(), distribution });

/** A structuredClone of the fixture with S1 moved to an undeclared bus. */
function onUnknownBus(): unknown {
  const bad = structuredClone(TWO_STRING_TWO_BUS);
  bad.strings[0].bus = 'B9';
  return bad;
}

async function callPrepare(body: unknown): Promise<Response> {
  const { POST } = await import('@/app/api/v1/projects/[id]/drawings/prepare/route');
  return POST(
    new NextRequest(`http://localhost/api/v1/projects/${PROJECT_ID}/drawings/prepare`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: PROJECT_ID }) },
  );
}

async function callSave(composeInput: unknown): Promise<Response> {
  const fd = new FormData();
  for (const t of PDF_TYPES) fd.set(`pdf_${t}`, new File([`%PDF-${t}`], `${t}.pdf`, { type: 'application/pdf' }));
  fd.set('composeInput', JSON.stringify(composeInput));
  fd.set('expectedDocNumbers', JSON.stringify({}));
  const { POST } = await import('@/app/api/v1/projects/[id]/drawings/route');
  return POST(
    new NextRequest(`http://localhost/api/v1/projects/${PROJECT_ID}/drawings`, { method: 'POST', body: fd }),
    { params: Promise.resolve({ id: PROJECT_ID }) },
  );
}

/** The first argument the spy received, as an object. */
const firstArg = (spy: ReturnType<typeof vi.fn>): Record<string, unknown> =>
  spy.mock.calls[0][0] as Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  mockAuth.mockResolvedValue({
    success: true,
    context: { authMethod: 'session', userId: USER_ID, email: `${USER_ID}@ex.com`, tenantId: TENANT_X, role: 'user', rateLimitTier: 'free' },
    tenant: { id: 'ebatt', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai' },
  });
  mockCompose.mockReturnValue({ floor: [mkSheet(), mkSheet(), mkSheet()], elevation: [mkSheet()], floor3d: [mkSheet()] });
  mockHash.mockResolvedValue('hash-abc');
  mockReviewStatus.mockResolvedValue(null);
  mockGenerateDocNumber.mockImplementation(async ({ docType }: { docType: string }) => ({
    projectCode: 'PRJ-627', docNumber: `PRJ-627-${docType}-001`, seq: 1,
  }));
  mockSave.mockImplementation(async (p: { docType: string }) => ({
    docRegisterId: `dr-${p.docType}`, docVersionId: `dv-${p.docType}`, revisionLetter: 'A',
    docNumber: `PRJ-627-${p.docType}-001`, sha256: 'sha', createdAt: '2026-10-07T00:00:00.000Z',
  }));
  (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')] = {
    env: { DB: mkDb(), PROJECT_DOCS: { put: mockR2Put } },
  };
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')];
});

describe('EBATT-627 drawings requestSchema distribution', () => {
  it('case 1 — should accept the fixture topology and return it unchanged', () => {
    const parsed = requestSchema.parse(withTopology());
    expect(parsed.distribution).toEqual(TWO_STRING_TWO_BUS);
  });

  it('case 2 — should leave no distribution key when the body omits it', () => {
    const parsed = requestSchema.parse(baseBody());
    expect('distribution' in parsed).toBe(false);
  });

  it('case 3 — should reject null and a string on an undeclared bus', () => {
    expect(requestSchema.safeParse(withTopology(null)).success).toBe(false);
    const res = requestSchema.safeParse(withTopology(onUnknownBus()));
    expect(res.success).toBe(false);
    const issues = res.success ? [] : res.error.issues;
    expect(issues.some((i) => JSON.stringify(i.path) === JSON.stringify(['distribution', 'strings', 0, 'bus']))).toBe(true);
  });
});

describe('EBATT-627 drawings routes forward distribution', () => {
  it('case 4 — prepare should pass the topology to compose and hash, and omit the key without it', async () => {
    const res = await callPrepare(withTopology());
    expect(res.status).toBe(200);
    expect(firstArg(mockCompose).distribution).toEqual(TWO_STRING_TWO_BUS);
    expect(firstArg(mockHash).distribution).toEqual(TWO_STRING_TWO_BUS);

    vi.clearAllMocks();
    mockCompose.mockReturnValue({ floor: [mkSheet(), mkSheet()], elevation: [mkSheet()], floor3d: [mkSheet()] });
    const plain = await callPrepare(baseBody());
    expect(plain.status).toBe(200);
    expect('distribution' in firstArg(mockCompose)).toBe(false);
    expect('distribution' in firstArg(mockHash)).toBe(false);
  });

  it('case 5 — prepare should return 400 validation_error for an invalid topology, never compose', async () => {
    const res = await callPrepare(withTopology(onUnknownBus()));
    const data = await res.json();
    expect(res.status).toBe(400);
    expect(data.success).toBe(false);
    expect(data.error.type).toBe('validation_error');
    expect(mockCompose).not.toHaveBeenCalled();
    expect(mockHash).not.toHaveBeenCalled();
  });

  it('case 6 — save should hash the same topology prepare hashed, and omit the key without it', async () => {
    const res = await callSave(withTopology());
    expect(res.status).toBe(200);
    expect(firstArg(mockHash).distribution).toEqual(TWO_STRING_TWO_BUS);

    vi.clearAllMocks();
    const plain = await callSave(baseBody());
    expect(plain.status).toBe(200);
    expect('distribution' in firstArg(mockHash)).toBe(false);
  });
});
