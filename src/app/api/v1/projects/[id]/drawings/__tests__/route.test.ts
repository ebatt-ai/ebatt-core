/**
 * EBATT-257 Sprint 2 — POST /api/v1/projects/[id]/drawings route tests (§5).
 *
 * The route no longer renders server-side; it INGESTS the three
 * browser-rendered PDFs over multipart FormData. Only the still-imported
 * dependencies (hashDrawingInputs, composeDrawingSet, saveGeneratedDocument,
 * patchProjectContext, auth) are mocked. composeDrawingSet is mocked to control
 * which documents the set issues (EBATT-758); it defaults to one sheet per
 * group. PROJECT_DOCS gets a `put` spy so the R2-persist assertion has a
 * target.
 *
 * Cases (§5 Sprint 2):
 *  1. Unauthorized → 401 (no save).
 *  2. Cross-tenant / absent project → 404 (no save).
 *  3. Happy path → exactly 3 saveGeneratedDocument calls, in DOC_ORDER, each
 *     S0 / isPro false, both bindings present, pdfBytes = the uploaded bytes.
 *  4. drawingSet PATCH carries the 3 saved ids + inputsHash + generatedAt.
 *  5. Compose input persisted to R2 under drawingInputKey(id, hash).
 *  6. numberMismatch true for a docType whose saved number ≠ expected.
 *  7. Full mode missing a pdf_* part → 400 (no save).
 *  8. (EBATT-505 T3.4) Same-tenant non-owner → 404 'Project not found'; no
 *     save, no R2 put, no PATCH.
 *  9. (EBATT-505 T3.4b) Non-owner vs absent project → identical 404 bodies
 *     apart from metadata.requestId (AC#2 at unit level).
 *  Case 3 also pins T3.5: the lookup SQL carries `AND user_id = ?` and binds
 *  (id, tenantId, userId).
 *
 * EBATT-758 (DL-7), the save route files exactly the composed groups that have sheets:
 * 16. floor3d: [] → FLOOR + ELEVATION_2D parts only → 200, two saves, floor3dDocId null.
 * 17. floor3d: [] → a pdf_FLOOR3D part is never read: still two saves, none FLOOR3D.
 * 18. floor3d: [] → FLOOR part missing → 400 'Missing pdf_FLOOR', no save, no PATCH.
 * 19. composeDrawingSet is called once, with the object passed to hashDrawingInputs.
 * 20. Three issued groups but no pdf_FLOOR3D part → 400 'Missing pdf_FLOOR3D' (full mode intact).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { data as optimalSystem } from '@/lib/3d/fixtures/optimal';
import { drawingInputKey } from '@/lib/packages/drawing-source';
import type {
  ComposeDrawingSetInput,
  RackDrawingInputs,
} from '@/lib/drawings/sheet-composer';
import type { BatteryReviewState } from '@/lib/batteries/review-caveat';
import type { DrawingSheet } from '@/lib/drawings/sheet-model';

const mockAuth = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockHash = vi.fn(async (..._args: unknown[]) => 'hash-abc');
const mockCompose = vi.fn((..._args: unknown[]) => threeGroups());
vi.mock('@/lib/drawings/sheet-composer', () => ({
  hashDrawingInputs: (...args: unknown[]) => mockHash(...args),
  composeDrawingSet: (...args: unknown[]) => mockCompose(...args),
}));

/** EBATT-758: a stand-in sheet; the route only counts each group's sheets. */
const SHEET = {} as unknown as DrawingSheet;

function threeGroups(): { floor: DrawingSheet[]; elevation: DrawingSheet[]; floor3d: DrawingSheet[] } {
  return { floor: [SHEET], elevation: [SHEET], floor3d: [SHEET] };
}

/** The composed set once it issues no FLOOR3D (no snapshot, EBATT-758 Sprint 3). */
function noFloor3d(): { floor: DrawingSheet[]; elevation: DrawingSheet[]; floor3d: DrawingSheet[] } {
  return { ...threeGroups(), floor3d: [] };
}

const mockSave = vi.fn();
vi.mock('@/lib/doc-register/save', () => ({
  saveGeneratedDocument: (...args: unknown[]) => mockSave(...args),
  SaveValidationError: class SaveValidationError extends Error {},
}));

const mockPatch = vi.fn(async (..._args: unknown[]) => ({}));
vi.mock('@/lib/project-context/queries', () => ({
  patchProjectContext: (...args: unknown[]) => mockPatch(...args),
}));

/** EBATT-719 Sprint 6: the route reads the selected battery's status; default null (no battery). */
const mockReviewStatus = vi.fn(async (..._args: unknown[]) => null as BatteryReviewState | null);
vi.mock('@/lib/batteries/review-status-lookup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/batteries/review-status-lookup')>()),
  getSelectedBatteryReviewStatus: (...args: unknown[]) => mockReviewStatus(...args),
}));

const TENANT_X = 'tenant-x';
const USER_ID = 'user-u1';
const PROJECT_ID = 'pc-001';

/** The user who owns `projectRow` in project_contexts (EBATT-505). */
const PROJECT_OWNER = USER_ID;

let projectRow: Record<string, unknown> | null = { id: PROJECT_ID, name: 'Data Center Alpha', project_code: 'DCA-01' };
let mockPut: ReturnType<typeof vi.fn>;
let lookups: Array<{ sql: string; binds: unknown[] }> = [];

/**
 * Ownership-aware, recording D1 stub. first() returns the row only when the
 * third bind is the owner — so dropping the `user_id = ?` predicate (binds[2]
 * undefined) turns every owner case into a 404 and case 3 fails loudly.
 */
function mkDb() {
  return {
    prepare: vi.fn((sql: string) => ({
      bind: (...binds: unknown[]) => {
        lookups.push({ sql, binds });
        return {
          first: vi.fn(async () => (binds[2] === PROJECT_OWNER ? projectRow : null)),
        };
      },
    })),
  };
}

function authAs(userId = USER_ID, tenantId = TENANT_X) {
  return {
    success: true,
    context: { authMethod: 'session', userId, email: `${userId}@ex.com`, tenantId, role: 'user', rateLimitTier: 'free' },
    tenant: { id: 'ebatt', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai' },
  };
}

const COMPOSE_INPUT = {
  systemData: optimalSystem,
  room: {
    roomLengthM: 10,
    roomWidthM: 6,
    cabinets: [{ rackId: 'R1', role: 'battery', xM: 1, yM: 1, widthM: 0.6, depthM: 0.8 }],
    ports: [],
  },
  // Only systemVoltageV supplied — the rest exercise the nullable .default(null)
  // path (R3: absent fields degrade to "by vendor" downstream, never 400).
  electrical: { systemVoltageV: 480 },
  issueDate: '2026-06-13',
};

const EXPECTED_DOC_NUMBERS = {
  FLOOR: 'DCA-01-FLOOR-001',
  ELEVATION_2D: 'DCA-01-ELEVATION_2D-001',
  FLOOR3D: 'DCA-01-FLOOR3D-001',
};

/** Build a real multipart request with the three PDF parts + JSON fields. */
function mkFormReq(
  id = PROJECT_ID,
  opts: {
    pdfs?: Partial<Record<'FLOOR' | 'ELEVATION_2D' | 'FLOOR3D', string>>;
    composeInput?: unknown;
    expected?: unknown;
    isProUpgrade?: boolean;
    parentDocRegisterId?: string;
  } = {},
) {
  const pdfs = opts.pdfs ?? {
    FLOOR: '%PDF-FLOOR',
    ELEVATION_2D: '%PDF-ELEVATION_2D',
    FLOOR3D: '%PDF-FLOOR3D',
  };
  const fd = new FormData();
  for (const [docType, bytes] of Object.entries(pdfs)) {
    if (bytes === undefined) continue;
    fd.set(`pdf_${docType}`, new File([bytes], `${docType}.pdf`, { type: 'application/pdf' }));
  }
  fd.set('composeInput', JSON.stringify(opts.composeInput ?? COMPOSE_INPUT));
  fd.set('expectedDocNumbers', JSON.stringify(opts.expected ?? EXPECTED_DOC_NUMBERS));
  if (opts.isProUpgrade) fd.set('isProUpgrade', 'true');
  if (opts.parentDocRegisterId) fd.set('parentDocRegisterId', opts.parentDocRegisterId);
  return new NextRequest(`http://localhost/api/v1/projects/${id}/drawings`, {
    method: 'POST',
    body: fd,
  });
}

async function callCompile(req: NextRequest, id = PROJECT_ID) {
  const { POST } = await import('@/app/api/v1/projects/[id]/drawings/route');
  return POST(req, { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  lookups = [];
  projectRow = { id: PROJECT_ID, name: 'Data Center Alpha', project_code: 'DCA-01' };
  mockAuth.mockResolvedValue(authAs());
  mockHash.mockResolvedValue('hash-abc');
  mockCompose.mockImplementation(() => threeGroups());
  mockReviewStatus.mockResolvedValue(null);
  // Default: saved docNumber matches the expected (peeked) one.
  mockSave.mockImplementation(async (p: { docType: string }) => ({
    docRegisterId: `dr-${p.docType}`,
    docVersionId: `dv-${p.docType}`,
    revisionLetter: 'A',
    docNumber: `DCA-01-${p.docType}-001`,
    sha256: 'sha',
    createdAt: '2026-06-13T00:00:00.000Z',
  }));
  mockPut = vi.fn(async () => ({}));
  (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')] = {
    env: { DB: mkDb(), PROJECT_DOCS: { put: mockPut } },
  };
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')];
  vi.clearAllMocks();
});

describe('POST /api/v1/projects/[id]/drawings', () => {
  it('case 1 — unauthorized returns 401 with no save', async () => {
    mockAuth.mockResolvedValue({ success: false, error: 'unauthorized', status: 401 });
    const res = await callCompile(mkFormReq());
    expect(res.status).toBe(401);
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('case 2 — cross-tenant / absent project returns 404 with no save', async () => {
    projectRow = null; // tenant-scoped SELECT misses
    const res = await callCompile(mkFormReq());
    expect(res.status).toBe(404);
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('case 3 — happy path issues exactly 3 saves in DOC_ORDER with uploaded bytes', async () => {
    const res = await callCompile(mkFormReq());
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(mockSave).toHaveBeenCalledTimes(3);

    const docTypes = mockSave.mock.calls.map((c) => (c[0] as { docType: string }).docType);
    expect(docTypes).toEqual(['FLOOR', 'ELEVATION_2D', 'FLOOR3D']);

    // Every save is S0 / isPro false, both bindings present, and carries the
    // uploaded PDF bytes (not server-rendered ones).
    for (const c of mockSave.mock.calls) {
      const p = c[0] as Record<string, unknown>;
      expect(p.status).toBe('S0');
      expect(p.isPro).toBe(false);
      expect(p.db).toBeDefined();
      expect(p.r2).toBeDefined();
      const bytes = Buffer.from(p.pdfBytes as ArrayBuffer).toString();
      expect(bytes).toBe(`%PDF-${p.docType as string}`);
    }

    expect(data.result.drawings).toHaveLength(3);
    expect(data.result.drawings.map((d: { docNumber: string }) => d.docNumber)).toEqual([
      'DCA-01-FLOOR-001',
      'DCA-01-ELEVATION_2D-001',
      'DCA-01-FLOOR3D-001',
    ]);
    expect(data.result.drawings.every((d: { numberMismatch: boolean }) => d.numberMismatch === false)).toBe(true);
    expect(data.result.inputsHash).toBe('hash-abc');
    expect(data.result.generatedAt).toBe('2026-06-13');

    // T3.5 (EBATT-505): the lookup is tenant- AND owner-scoped.
    expect(lookups[0].sql).toMatch(/WHERE id = \? AND tenant_id = \? AND user_id = \?/);
    expect(lookups[0].binds).toEqual([PROJECT_ID, TENANT_X, USER_ID]);
  });

  it('case 4 — drawingSet PATCH carries the 3 doc ids + inputsHash + generatedAt', async () => {
    await callCompile(mkFormReq());
    expect(mockPatch).toHaveBeenCalledTimes(1);
    const [, id, userId, patch] = mockPatch.mock.calls[0] as unknown as [
      unknown,
      string,
      string,
      { drawingSet: Record<string, unknown> },
    ];
    expect(id).toBe(PROJECT_ID);
    expect(userId).toBe(USER_ID);
    expect(patch.drawingSet).toEqual({
      floorDocId: 'dr-FLOOR',
      elevationDocId: 'dr-ELEVATION_2D',
      floor3dDocId: 'dr-FLOOR3D',
      generatedAt: '2026-06-13',
      inputsHash: 'hash-abc',
    });
  });

  it('case 5 — compose input persisted to R2 under drawingInputKey(id, hash)', async () => {
    await callCompile(mkFormReq());
    expect(mockPut).toHaveBeenCalledTimes(1);
    const [key, body] = mockPut.mock.calls[0] as [string, string];
    expect(key).toBe(drawingInputKey(PROJECT_ID, 'hash-abc'));
    // The persisted body is the reconstructed full compose input (with the
    // project row fields), not the raw client JSON.
    const persisted = JSON.parse(body);
    expect(persisted.projectName).toBe('Data Center Alpha');
    expect(persisted.projectCode).toBe('DCA-01');
    expect(persisted.revisions).toEqual([]);
  });

  it('case 6 — numberMismatch true when the saved number differs from expected', async () => {
    // FLOOR's authoritative save lands a different number than the peeked one
    // (a concurrent same-type save raced the prepare peek).
    mockSave.mockImplementation(async (p: { docType: string }) => ({
      docRegisterId: `dr-${p.docType}`,
      docVersionId: `dv-${p.docType}`,
      revisionLetter: 'A',
      docNumber: p.docType === 'FLOOR' ? 'DCA-01-FLOOR-002' : `DCA-01-${p.docType}-001`,
      sha256: 'sha',
      createdAt: '2026-06-13T00:00:00.000Z',
    }));

    const res = await callCompile(mkFormReq());
    const data = await res.json();
    expect(res.status).toBe(200);
    const byType = Object.fromEntries(
      data.result.drawings.map((d: { docType: string; numberMismatch: boolean }) => [d.docType, d.numberMismatch]),
    );
    expect(byType.FLOOR).toBe(true);
    expect(byType.ELEVATION_2D).toBe(false);
    expect(byType.FLOOR3D).toBe(false);
  });

  it('case 7 — full mode missing a pdf_* part returns 400, no PATCH', async () => {
    // FLOOR (first in DOC_ORDER) absent → the loop 400s before any save.
    const res = await callCompile(
      mkFormReq(PROJECT_ID, { pdfs: { ELEVATION_2D: '%PDF-ELEVATION_2D', FLOOR3D: '%PDF-FLOOR3D' } }),
    );
    expect(res.status).toBe(400);
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockPatch).not.toHaveBeenCalled();
  });

  it('case 8 (T3.4) — same-tenant non-owner gets 404 Project not found, nothing written', async () => {
    mockAuth.mockResolvedValue(authAs('user-other'));
    const res = await callCompile(mkFormReq());
    const body = await res.json();
    expect(res.status).toBe(404);
    expect(body.error.type).toBe('validation_error');
    expect(body.error.message).toBe('Project not found');
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockPut).not.toHaveBeenCalled();
    expect(mockPatch).not.toHaveBeenCalled();
  });

  it('case 9 (T3.4b) — non-owner and absent-project responses are identical apart from requestId', async () => {
    mockAuth.mockResolvedValue(authAs('user-other'));
    const unownedRes = await callCompile(mkFormReq());
    const unowned = await unownedRes.json();

    mockAuth.mockResolvedValue(authAs());
    projectRow = null;
    const missingId = 'pc-missing';
    const absentRes = await callCompile(mkFormReq(missingId), missingId);
    const absent = await absentRes.json();

    expect(unownedRes.status).toBe(404);
    expect(absentRes.status).toBe(unownedRes.status);
    delete unowned.metadata.requestId;
    delete absent.metadata.requestId;
    expect(unowned).toEqual(absent);
  });
});

// --- EBATT-302 Sprint 5: rack integration --------------------------------
//
// Local copy of the J1 fixture literal (sheet-composer.test.ts) — copied, NOT
// imported: importing another test module would execute its suites here.
const RACK_FIXTURE: RackDrawingInputs = {
  frameName: 'RK-3T',
  frameWidthMm: 1900,
  frameHeightMm: 1600,
  frameDepthMm: 600,
  tierCount: 3,
  tierSpacingMm: 350,
  tierDeckElevationsMm: [100, 450, 800],
  tierDepthPositions: [1, 1, 1],
  perTierBatteryCounts: [8, 8, 4],
  unitsAlongLength: 8,
  batteryMm: { widthMm: 210, heightMm: 175, depthMm: 260 },
  rackCount: 2,
  seismicRating: 'UBC Zone 4',
  frameWeightKg: 85,
  floorLoadingKgM2: 640,
  reviewStatus: 'unreviewed',
};

// These cases run the REAL hashDrawingInputs: mockHash is re-pointed per-test
// at the actual implementation via vi.importActual (which bypasses the module
// mock by design). Existing cases are unaffected — beforeEach re-sets
// mockHash.mockResolvedValue('hash-abc') before every test, overwriting any
// mockImplementation set here.
describe('EBATT-302 Sprint 5 — rack integration', () => {
  async function useRealHash() {
    const actual = await vi.importActual<typeof import('@/lib/drawings/sheet-composer')>(
      '@/lib/drawings/sheet-composer',
    );
    mockHash.mockImplementation(actual.hashDrawingInputs as never);
    return actual;
  }

  it('T4 — rack multipart returns 200 with the R2 key derived from the rack-bearing hash', async () => {
    const actual = await useRealHash();
    const res = await callCompile(
      mkFormReq(PROJECT_ID, { composeInput: { ...COMPOSE_INPUT, rack: RACK_FIXTURE } }),
    );
    const data = await res.json();
    expect(res.status).toBe(200);

    // Expected hash over the route's reconstructed shape (route.ts:158-167).
    // The route hashes the Zod-PARSED body — requestSchema's .default(null)
    // fields (electrical etc., _shared.ts:42-57) become explicit nulls that
    // serialize into the canonical JSON — so the expected input must go
    // through the same JSON round-trip + parse the route performs. Key order
    // is irrelevant: hashDrawingInputs canonicalizes (sorted keys) and
    // excludes issueDate/revisions/systemData.project.
    const { requestSchema } = await import('@/app/api/v1/projects/[id]/drawings/_shared');
    const parsedInput = requestSchema.parse(
      JSON.parse(JSON.stringify({ ...COMPOSE_INPUT, rack: RACK_FIXTURE })),
    );
    const expectedHash = await actual.hashDrawingInputs({
      ...parsedInput,
      projectName: 'Data Center Alpha',
      projectCode: 'DCA-01',
      revisions: [],
    } as ComposeDrawingSetInput);

    expect(data.result.inputsHash).toBe(expectedHash);
    expect(mockPut).toHaveBeenCalledTimes(1);
    const [key, body] = mockPut.mock.calls[0] as [string, string];
    expect(key).toBe(drawingInputKey(PROJECT_ID, expectedHash));
    // Reconstruction carried `rack` into the R2 persist, not just the hash.
    expect(JSON.parse(body).rack).toEqual(RACK_FIXTURE);
  });

  it("T5 — rack-bearing composeInput missing pdf_FLOOR returns 400 'Missing pdf_FLOOR', no save", async () => {
    await useRealHash();
    const res = await callCompile(
      mkFormReq(PROJECT_ID, {
        pdfs: { ELEVATION_2D: '%PDF-ELEVATION_2D', FLOOR3D: '%PDF-FLOOR3D' },
        composeInput: { ...COMPOSE_INPUT, rack: RACK_FIXTURE },
      }),
    );
    expect(res.status).toBe(400);
    const data = await res.json();
    // The SPECIFIC message (vs 'Invalid request body') proves the rack-bearing
    // body passed Zod + reconstruction + real hashing before the file loop.
    expect(data.error.type).toBe('validation_error');
    expect(data.error.message).toBe('Missing pdf_FLOOR');
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockPatch).not.toHaveBeenCalled();
  });
});

// --- EBATT-719 Sprint 6: the selected battery's review status (amendments A2/A4) -------------
//
// The save route reconstructs the compose input IDENTICALLY to prepare (route.ts:177-189), so the
// status is part of the hashed object and of the persisted R2 body. The lookup is mocked; the hash
// is real, so these cases pin the reconstruction the same way T4 does.
describe('EBATT-719 Sprint 6 — battery review status', () => {
  async function useRealHash() {
    const actual = await vi.importActual<typeof import('@/lib/drawings/sheet-composer')>(
      '@/lib/drawings/sheet-composer',
    );
    mockHash.mockImplementation(actual.hashDrawingInputs as never);
    return actual;
  }

  it('case 10 — an unreviewed selected battery is hashed and persisted with the reconstructed input', async () => {
    const actual = await useRealHash();
    mockReviewStatus.mockResolvedValue('unreviewed');
    projectRow = { ...projectRow, selected_battery_json: '{"batteryId":"812"}' };

    const res = await callCompile(mkFormReq());
    const data = await res.json();
    expect(res.status).toBe(200);

    const { requestSchema } = await import('@/app/api/v1/projects/[id]/drawings/_shared');
    const parsedInput = requestSchema.parse(JSON.parse(JSON.stringify(COMPOSE_INPUT)));
    const expectedHash = await actual.hashDrawingInputs({
      ...parsedInput,
      projectName: 'Data Center Alpha',
      projectCode: 'DCA-01',
      revisions: [],
      batteryReviewStatus: 'unreviewed',
    } as ComposeDrawingSetInput);

    expect(data.result.inputsHash).toBe(expectedHash);
    expect(mockReviewStatus).toHaveBeenCalledWith(expect.anything(), TENANT_X, '812');
    const [, body] = mockPut.mock.calls[0] as [string, string];
    expect(JSON.parse(body)).toMatchObject({ batteryReviewStatus: 'unreviewed' });
  });

  it('case 11 — no catalogue battery: the hash and the persisted body carry no status key', async () => {
    const actual = await useRealHash();
    mockReviewStatus.mockResolvedValue(null);

    const res = await callCompile(mkFormReq());
    const data = await res.json();
    expect(res.status).toBe(200);

    const { requestSchema } = await import('@/app/api/v1/projects/[id]/drawings/_shared');
    const parsedInput = requestSchema.parse(JSON.parse(JSON.stringify(COMPOSE_INPUT)));
    const expectedHash = await actual.hashDrawingInputs({
      ...parsedInput,
      projectName: 'Data Center Alpha',
      projectCode: 'DCA-01',
      revisions: [],
    } as ComposeDrawingSetInput);

    expect(data.result.inputsHash).toBe(expectedHash);
    const [, body] = mockPut.mock.calls[0] as [string, string];
    expect('batteryReviewStatus' in JSON.parse(body)).toBe(false);
  });

  it('case 12 — the read happens after the 404 guard: an absent project never reads a battery', async () => {
    projectRow = null;
    const res = await callCompile(mkFormReq());
    expect(res.status).toBe(404);
    expect(mockReviewStatus).not.toHaveBeenCalled();
  });
});

// EBATT-755 (DL-3, OD-4): the save route re-validates composeInput with the same strict issueDate. Case 15 is
// spec §5 Sprint 1; the schema refuses the body before the owner-scoped project read and before any save.
describe('EBATT-755 — issue date', () => {
  it('case 15 — a datetime issueDate in composeInput returns 400 "Invalid request body" with no read or save', async () => {
    const res = await callCompile(
      mkFormReq(PROJECT_ID, { composeInput: { ...COMPOSE_INPUT, issueDate: '2026-11-20T19:07:14.462Z' } }),
    );
    const data = await res.json();
    expect(res.status).toBe(400);
    expect(data.error.message).toBe('Invalid request body');
    const paths = (data.error.details.issues as Array<{ path: unknown[] }>).map((i) => i.path);
    expect(paths).toContainEqual(['issueDate']);
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockPatch).not.toHaveBeenCalled();
    expect(lookups).toHaveLength(0);
  });
});

// EBATT-758 (DL-7) spec §5 Sprint 1 cases 2–5: the save route composes the reconstructed input once and files
// exactly the issued documents. Case 20 pins that full mode still requires every issued part.
describe('EBATT-758 — issued documents', () => {
  const TWO_PARTS = { FLOOR: '%PDF-FLOOR', ELEVATION_2D: '%PDF-ELEVATION_2D' };

  function savedDocTypes(): string[] {
    return mockSave.mock.calls.map((c) => (c[0] as { docType: string }).docType);
  }

  it('case 16 — floor3d: [] with FLOOR + ELEVATION_2D parts saves two documents and patches floor3dDocId null', async () => {
    mockCompose.mockImplementation(() => noFloor3d());
    const res = await callCompile(mkFormReq(PROJECT_ID, { pdfs: TWO_PARTS }));
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(savedDocTypes()).toEqual(['FLOOR', 'ELEVATION_2D']);
    expect(data.result.drawings).toHaveLength(2);
    expect(mockPatch).toHaveBeenCalledTimes(1);
    const patch = mockPatch.mock.calls[0][3] as { drawingSet: Record<string, unknown> };
    expect(patch.drawingSet).toEqual({
      floorDocId: 'dr-FLOOR',
      elevationDocId: 'dr-ELEVATION_2D',
      floor3dDocId: null,
      generatedAt: '2026-06-13',
      inputsHash: 'hash-abc',
    });
  });

  it('case 17 — floor3d: [] never reads a pdf_FLOOR3D part: still exactly two saves, none FLOOR3D', async () => {
    mockCompose.mockImplementation(() => noFloor3d());
    const res = await callCompile(mkFormReq());
    expect(res.status).toBe(200);
    expect(mockSave).toHaveBeenCalledTimes(2);
    expect(savedDocTypes()).not.toContain('FLOOR3D');
  });

  it("case 18 — floor3d: [] with the FLOOR part missing returns 400 'Missing pdf_FLOOR', no save, no PATCH", async () => {
    mockCompose.mockImplementation(() => noFloor3d());
    const res = await callCompile(
      mkFormReq(PROJECT_ID, { pdfs: { ELEVATION_2D: '%PDF-ELEVATION_2D', FLOOR3D: '%PDF-FLOOR3D' } }),
    );
    const data = await res.json();
    expect(res.status).toBe(400);
    expect(data.error.message).toBe('Missing pdf_FLOOR');
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockPatch).not.toHaveBeenCalled();
  });

  it('case 19 — composeDrawingSet is called once, with the same object passed to hashDrawingInputs', async () => {
    const res = await callCompile(mkFormReq());
    expect(res.status).toBe(200);
    expect(mockCompose).toHaveBeenCalledTimes(1);
    expect(mockHash).toHaveBeenCalledTimes(1);
    expect(mockCompose.mock.calls[0][0]).toBe(mockHash.mock.calls[0][0]);
  });

  it("case 20 — three issued groups without a pdf_FLOOR3D part return 400 'Missing pdf_FLOOR3D' in full mode", async () => {
    const res = await callCompile(mkFormReq(PROJECT_ID, { pdfs: TWO_PARTS }));
    const data = await res.json();
    expect(res.status).toBe(400);
    expect(data.error.message).toBe('Missing pdf_FLOOR3D');
    expect(mockPatch).not.toHaveBeenCalled();
  });
});
