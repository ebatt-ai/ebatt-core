/**
 * EBATT-257 Sprint 1 — POST /api/v1/projects/[id]/drawings/prepare tests (§4.1).
 *
 * Harness mirrors the sibling save route test
 * (`…/drawings/__tests__/route.test.ts`): hoisted auth mock + a
 * cloudflare-context global DB stub; the sheet composer and generateDocNumber
 * are mocked so the test exercises the route orchestration (auth / scope /
 * compose / peek+stamp) without rendering a real PDF or touching D1.
 *
 * The load-bearing assertion is case 4: the prepare endpoint is side-effect-free
 * — saveGeneratedDocument, patchProjectContext and R2 put are mocked and asserted
 * NEVER called (peek only, no write).
 *
 * Cases:
 *  1.  Unauthorized → 401.
 *  1b. Cross-tenant / absent project → 404 (no compose).
 *  2.  Happy path → 3 stamped sheet groups + 3 doc numbers + non-empty hash + S0.
 *  3.  Invalid body → 400.
 *  4.  NO write: save / patch / R2 put never invoked; generateDocNumber peeked 3×.
 *  5.  (#990) Same-tenant non-owner → 404 'Project not found'; no compose, no peek.
 *  6.  (#990) Cross-tenant caller → 404; no compose, no peek.
 *  7.  (#990) Non-owner, cross-tenant and absent bodies identical apart from
 *      metadata.requestId (one uniform 404, EBATT-505 precedent).
 *  15. (EBATT-758) floor3d: [] → two peeks (FLOOR, ELEVATION_2D), no FLOOR3D
 *      number, sheetsByType.FLOOR3D kept as [].
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { data as optimalSystem } from '@/lib/3d/fixtures/optimal';
import type { RackDrawingInputs } from '@/lib/drawings/sheet-composer';
import type { DrawingSheet } from '@/lib/drawings/sheet-model';
import type { EquipmentDrawingInputs } from '@/lib/drawings/sheet-composer';
import { EQUIPMENT_FRONT_VIEW_ID } from '@/lib/drawings/project-equipment-rack';
import { requestSchema } from '@/app/api/v1/projects/[id]/drawings/_shared';
import { batteryReviewCaveat, type BatteryReviewState } from '@/lib/batteries/review-caveat';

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

/** EBATT-719 Sprint 6: the route reads the selected battery's status; default null (no battery). */
const mockReviewStatus = vi.fn(async (..._args: unknown[]) => null as BatteryReviewState | null);
vi.mock('@/lib/batteries/review-status-lookup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/batteries/review-status-lookup')>()),
  getSelectedBatteryReviewStatus: (...args: unknown[]) => mockReviewStatus(...args),
}));

// The prepare endpoint MUST NOT write. These mocks exist solely so the test can
// assert they are never called — if a future edit reintroduces a side effect the
// load-bearing case 4 fails.
const mockSave = vi.fn();
vi.mock('@/lib/doc-register/save', () => ({
  saveGeneratedDocument: (...args: unknown[]) => mockSave(...args),
  SaveValidationError: class SaveValidationError extends Error {},
}));

const mockPatch = vi.fn(async (..._args: unknown[]) => ({}));
vi.mock('@/lib/project-context/queries', () => ({
  patchProjectContext: (...args: unknown[]) => mockPatch(...args),
}));

const TENANT_X = 'tenant-x';
const USER_ID = 'user-u1';
const PROJECT_ID = 'pc-001';

/** The user who owns `projectRow` in project_contexts (#990, EBATT-505). */
const PROJECT_OWNER = USER_ID;

let projectRow: Record<string, unknown> | null = { id: PROJECT_ID, name: 'Data Center Alpha', project_code: 'DCA-01' };
let lookups: Array<{ sql: string; binds: unknown[] }> = [];

const mockR2Put = vi.fn(async (..._args: unknown[]) => ({}));

/**
 * Tenant- and ownership-aware, recording D1 stub (EBATT-505 pattern). first()
 * returns the row only when the tenant bind is TENANT_X and the third bind is
 * the owner, so dropping the `user_id = ?` predicate (binds[2] undefined)
 * turns every owner case into a 404 and case 2's SQL pin fails loudly.
 */
function mkDb() {
  return {
    prepare: vi.fn((sql: string) => ({
      bind: (...binds: unknown[]) => {
        lookups.push({ sql, binds });
        return {
          first: vi.fn(async () =>
            binds[1] === TENANT_X && binds[2] === PROJECT_OWNER ? projectRow : null,
          ),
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

/** Minimal sheet — only titleBlock.docNumber is read/mutated by the route. */
const mkSheet = (): DrawingSheet => ({ titleBlock: { docNumber: null } } as unknown as DrawingSheet);

const PAYLOAD = {
  systemData: optimalSystem,
  room: {
    roomLengthM: 10,
    roomWidthM: 6,
    cabinets: [{ rackId: 'R1', role: 'battery', xM: 1, yM: 1, widthM: 0.6, depthM: 0.8 }],
    ports: [],
  },
  electrical: { systemVoltageV: 480 },
  issueDate: '2026-06-13',
};

async function callPrepare(id = PROJECT_ID, payload: unknown = PAYLOAD) {
  const { POST } = await import('@/app/api/v1/projects/[id]/drawings/prepare/route');
  return POST(
    new NextRequest(`http://localhost/api/v1/projects/${id}/drawings/prepare`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }),
    { params: Promise.resolve({ id }) },
  );
}

beforeEach(() => {
  projectRow = { id: PROJECT_ID, name: 'Data Center Alpha', project_code: 'DCA-01' };
  lookups = [];
  mockAuth.mockResolvedValue(authAs());
  mockCompose.mockReturnValue({
    floor: [mkSheet(), mkSheet()],
    elevation: [mkSheet(), mkSheet()],
    floor3d: [mkSheet()],
  });
  mockHash.mockResolvedValue('hash-abc');
  mockReviewStatus.mockResolvedValue(null);
  mockGenerateDocNumber.mockImplementation(async ({ docType }: { docType: string }) => ({
    projectCode: 'DCA-01',
    docNumber: `DCA-01-${docType}-001`,
    seq: 1,
  }));
  (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')] = {
    env: { DB: mkDb(), PROJECT_DOCS: { put: mockR2Put } },
  };
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')];
  vi.clearAllMocks();
});

describe('POST /api/v1/projects/[id]/drawings/prepare', () => {
  it('case 1 — unauthorized returns 401', async () => {
    mockAuth.mockResolvedValue({ success: false, error: 'unauthorized', status: 401 });
    const res = await callPrepare();
    expect(res.status).toBe(401);
    expect(mockCompose).not.toHaveBeenCalled();
  });

  it('case 1b — cross-tenant / absent project returns 404 with no compose', async () => {
    projectRow = null; // tenant-scoped SELECT misses
    const res = await callPrepare();
    expect(res.status).toBe(404);
    expect(mockCompose).not.toHaveBeenCalled();
  });

  it('case 2 — happy path returns 3 stamped sheet groups, 3 doc numbers, hash, S0', async () => {
    const res = await callPrepare();
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);

    const result = data.result;
    expect(result.status).toBe('S0');
    expect(result.inputsHash).toBe('hash-abc');
    expect(result.docNumbers).toEqual({
      FLOOR: 'DCA-01-FLOOR-001',
      ELEVATION_2D: 'DCA-01-ELEVATION_2D-001',
      FLOOR3D: 'DCA-01-FLOOR3D-001',
    });

    // Three sheet groups, each stamped with its own doc number in the title block.
    expect(result.sheetsByType.FLOOR).toHaveLength(2);
    expect(result.sheetsByType.ELEVATION_2D).toHaveLength(2);
    expect(result.sheetsByType.FLOOR3D).toHaveLength(1);
    for (const s of result.sheetsByType.FLOOR) {
      expect(s.titleBlock.docNumber).toBe('DCA-01-FLOOR-001');
    }
    for (const s of result.sheetsByType.ELEVATION_2D) {
      expect(s.titleBlock.docNumber).toBe('DCA-01-ELEVATION_2D-001');
    }
    for (const s of result.sheetsByType.FLOOR3D) {
      expect(s.titleBlock.docNumber).toBe('DCA-01-FLOOR3D-001');
    }

    // #990: the existence check is owner-scoped and bound to the caller.
    expect(lookups[0].sql).toMatch(/WHERE id = \? AND tenant_id = \? AND user_id = \?/);
    expect(lookups[0].binds).toEqual([PROJECT_ID, TENANT_X, USER_ID]);
  });

  it('case 3 — invalid body returns 400', async () => {
    const res = await callPrepare(PROJECT_ID, { systemData: {}, room: {}, electrical: {} });
    expect(res.status).toBe(400);
    expect(mockCompose).not.toHaveBeenCalled();
  });

  it('case 4 — side-effect-free: no save, no patch, no R2 put; 3 doc-number peeks', async () => {
    const res = await callPrepare();
    expect(res.status).toBe(200);
    // The load-bearing assertion: the prepare endpoint writes NOTHING.
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockPatch).not.toHaveBeenCalled();
    expect(mockR2Put).not.toHaveBeenCalled();
    // It peeks each doc number exactly once, in order.
    expect(mockGenerateDocNumber).toHaveBeenCalledTimes(3);
    const docTypes = mockGenerateDocNumber.mock.calls.map((c) => (c[0] as { docType: string }).docType);
    expect(docTypes).toEqual(['FLOOR', 'ELEVATION_2D', 'FLOOR3D']);
  });

  it('case 15 (EBATT-758) — a group with no sheets is no document: no peek, no number, FLOOR3D key kept as []', async () => {
    mockCompose.mockReturnValue({ floor: [mkSheet(), mkSheet()], elevation: [mkSheet()], floor3d: [] });
    const res = await callPrepare();
    const data = await res.json();
    expect(res.status).toBe(200);
    const docTypes = mockGenerateDocNumber.mock.calls.map((c) => (c[0] as { docType: string }).docType);
    expect(docTypes).toEqual(['FLOOR', 'ELEVATION_2D']);
    expect('FLOOR3D' in data.result.docNumbers).toBe(false);
    expect(data.result.docNumbers).toEqual({ FLOOR: 'DCA-01-FLOOR-001', ELEVATION_2D: 'DCA-01-ELEVATION_2D-001' });
    expect(data.result.sheetsByType.FLOOR3D).toEqual([]);
    for (const s of data.result.sheetsByType.FLOOR) expect(s.titleBlock.docNumber).toBe('DCA-01-FLOOR-001');
    for (const s of data.result.sheetsByType.ELEVATION_2D) {
      expect(s.titleBlock.docNumber).toBe('DCA-01-ELEVATION_2D-001');
    }
  });

  it('case 5 (#990) — same-tenant non-owner gets 404 Project not found, no compose, no peek', async () => {
    mockAuth.mockResolvedValue(authAs('user-other'));
    const res = await callPrepare();
    const body = await res.json();
    expect(res.status).toBe(404);
    expect(body.error.type).toBe('validation_error');
    expect(body.error.message).toBe('Project not found');
    expect(lookups[0].binds).toEqual([PROJECT_ID, TENANT_X, 'user-other']);
    expect(mockCompose).not.toHaveBeenCalled();
    expect(mockGenerateDocNumber).not.toHaveBeenCalled();
  });

  it('case 6 (#990) — cross-tenant caller gets 404, no compose, no peek', async () => {
    mockAuth.mockResolvedValue(authAs(USER_ID, 'tenant-other'));
    const res = await callPrepare();
    expect(res.status).toBe(404);
    expect(mockCompose).not.toHaveBeenCalled();
    expect(mockGenerateDocNumber).not.toHaveBeenCalled();
  });

  it('case 7 (#990) — non-owner, cross-tenant and absent bodies are identical apart from requestId', async () => {
    mockAuth.mockResolvedValue(authAs('user-other'));
    const unowned = await callPrepare();
    mockAuth.mockResolvedValue(authAs(USER_ID, 'tenant-other'));
    const crossTenant = await callPrepare();
    mockAuth.mockResolvedValue(authAs());
    projectRow = null;
    const absent = await callPrepare('pc-missing');

    expect([unowned.status, crossTenant.status, absent.status]).toEqual([404, 404, 404]);
    const bodies = await Promise.all([unowned.json(), crossTenant.json(), absent.json()]);
    for (const b of bodies) delete b.metadata.requestId;
    expect(bodies[0]).toEqual(bodies[1]);
    expect(bodies[1]).toEqual(bodies[2]);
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

// Pinned from the REAL hashDrawingInputs over the reconstructed cabinet-mode
// compose input (PAYLOAD + projectName/projectCode/revisions from the D1 stub).
// Guards the EBATT-254 R2-key compatibility contract against future
// hash-affecting edits; legitimately breaks only if the `optimal` fixture or
// the PAYLOAD room/electrical literals are edited. Sprint 5 touches no
// compose/hash production code, so the current tree IS the pre-change tree.
const CABINET_HASH_PIN = '2dd8e524780ee5662e57f2174653b5e579875d27f2d7280913a8ace14c9271f6';

// These cases run the REAL composer/hash: mockCompose/mockHash are re-pointed
// per-test at the actual implementations via vi.importActual (which bypasses
// the module mock by design). Existing cases are unaffected — beforeEach
// re-sets mockReturnValue/mockResolvedValue before every test, overwriting any
// mockImplementation set here.
describe('EBATT-302 Sprint 5 — rack integration', () => {
  async function useRealComposer() {
    const actual = await vi.importActual<typeof import('@/lib/drawings/sheet-composer')>(
      '@/lib/drawings/sheet-composer',
    );
    mockCompose.mockImplementation(actual.composeDrawingSet as never);
    mockHash.mockImplementation(actual.hashDrawingInputs as never);
  }

  it('T1 — rack body returns 200 with Rack Elevations title, review note, and a rack-distinct inputsHash', async () => {
    await useRealComposer();
    const rackRes = await callPrepare(PROJECT_ID, { ...PAYLOAD, rack: RACK_FIXTURE });
    expect(rackRes.status).toBe(200);
    const rackData = await rackRes.json();
    const e01 = rackData.result.sheetsByType.ELEVATION_2D[0];
    expect(e01.title).toBe('Rack Elevations — Front & Side');
    expect(
      (e01.notes as string[]).some((n) => n.startsWith('Rack catalog data review status:')),
    ).toBe(true);

    const cabRes = await callPrepare(PROJECT_ID, PAYLOAD);
    expect(cabRes.status).toBe(200);
    const cabData = await cabRes.json();
    // The hash difference comes purely from `rack` presence — same PAYLOAD,
    // same project row, real hashDrawingInputs both times.
    expect(rackData.result.inputsHash).not.toBe(cabData.result.inputsHash);
  });

  it('T2 — malformed rack (tierCount: 0) returns 400 validation_error with issues, never 500', async () => {
    // Default mocks — validation short-circuits before compose is reached.
    const res = await callPrepare(PROJECT_ID, {
      ...PAYLOAD,
      rack: { ...RACK_FIXTURE, tierCount: 0 },
    });
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error.type).toBe('validation_error');
    expect(Array.isArray(data.error.details.issues)).toBe(true);
    expect(data.error.details.issues.length).toBeGreaterThan(0);
    expect(mockCompose).not.toHaveBeenCalled();
  });

  it('T3 — cabinet body returns 200 with Cabinet Elevations title and the pinned pre-change inputsHash', async () => {
    await useRealComposer();
    const res = await callPrepare(PROJECT_ID, PAYLOAD);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.sheetsByType.ELEVATION_2D[0].title).toBe('Cabinet Elevations — Front & Side');
    expect(data.result.inputsHash).toBe(CABINET_HASH_PIN);
  });
});

// --- EBATT-599 Sprint 4: equipment integration ----------------------------
//
// Local copy of the Sprint 1 WALL fixture (project-equipment-rack.test.ts) —
// copied, NOT imported: importing another test module would execute its suites here.
const EQUIPMENT_FIXTURE: EquipmentDrawingInputs = {
  profileName: 'wall-12u-600', widthMm: 600, heightMm: 583.4, plinthMm: 1300, wallMounted: true,
  usableRu: 12, freeRu: 10, reviewStatus: 'unreviewed',
  slots: [
    { startRu: 12, ruHeight: 1, componentType: 'dc_distribution', label: '1U MCB distribution',
      modelNumber: 'D00001.022', reviewStatus: 'unreviewed' },
    { startRu: 11, ruHeight: 1, componentType: 'subrack', label: 'Flatpack S shelf',
      modelNumber: 'C10032.010', moduleSlots: 6, modulesFitted: 5, reviewStatus: 'unreviewed' },
  ],
};

// Case 4 (absent `equipment` changes nothing) is T3 above, which runs unedited.
describe('EBATT-599 Sprint 4 — equipment integration', () => {
  async function useRealComposer(): Promise<typeof import('@/lib/drawings/sheet-composer')> {
    const actual = await vi.importActual<typeof import('@/lib/drawings/sheet-composer')>(
      '@/lib/drawings/sheet-composer',
    );
    mockCompose.mockImplementation(actual.composeDrawingSet as never);
    mockHash.mockImplementation(actual.hashDrawingInputs as never);
    return actual;
  }

  it('case 1 — equipment body returns 200 with one E-01 Equipment Rack sheet carrying the equipment-front view', async () => {
    await useRealComposer();
    const res = await callPrepare(PROJECT_ID, { ...PAYLOAD, equipment: EQUIPMENT_FIXTURE });
    expect(res.status).toBe(200);
    const elevation = (await res.json()).result.sheetsByType.ELEVATION_2D as DrawingSheet[];
    expect(elevation).toHaveLength(1);
    expect(elevation[0].title).toBe('Equipment Rack — Front Elevation');
    expect(elevation[0].views.some((v) => v.id === EQUIPMENT_FRONT_VIEW_ID)).toBe(true);
  });

  it('case 2 — inputsHash equals the real hash of the compose input with equipment and differs from the cabinet pin', async () => {
    const actual = await useRealComposer();
    const res = await callPrepare(PROJECT_ID, { ...PAYLOAD, equipment: EQUIPMENT_FIXTURE });
    expect(res.status).toBe(200);
    const { inputsHash } = (await res.json()).result;
    expect(mockHash.mock.calls[0][0]).toMatchObject({ equipment: EQUIPMENT_FIXTURE });
    const expected = await actual.hashDrawingInputs({
      ...requestSchema.parse({ ...PAYLOAD, equipment: EQUIPMENT_FIXTURE }),
      projectName: 'Data Center Alpha',
      projectCode: 'DCA-01',
      revisions: [],
    });
    expect(inputsHash).toBe(expected);
    expect(inputsHash).not.toBe(CABINET_HASH_PIN);
  });

  it('case 3 — malformed equipment (usableRu 0; 61 slots) returns 400 validation_error, never composes', async () => {
    const zeroRu = await callPrepare(PROJECT_ID, { ...PAYLOAD, equipment: { ...EQUIPMENT_FIXTURE, usableRu: 0 } });
    expect(zeroRu.status).toBe(400);
    const zeroRuData = await zeroRu.json();
    expect(zeroRuData.error.type).toBe('validation_error');
    const zeroRuPaths = (zeroRuData.error.details.issues as Array<{ path: unknown[] }>).map((i) => i.path);
    expect(zeroRuPaths).toContainEqual(['equipment', 'usableRu']);

    const tooMany = await callPrepare(PROJECT_ID, {
      ...PAYLOAD,
      equipment: { ...EQUIPMENT_FIXTURE, slots: Array.from({ length: 61 }, () => EQUIPMENT_FIXTURE.slots[0]) },
    });
    expect(tooMany.status).toBe(400);
    const tooManyData = await tooMany.json();
    expect(tooManyData.error.type).toBe('validation_error');
    const tooManyPaths = (tooManyData.error.details.issues as Array<{ path: unknown[] }>).map((i) => i.path);
    expect(tooManyPaths.some((path) => path[0] === 'equipment' && path[1] === 'slots')).toBe(true);
    expect(mockCompose).not.toHaveBeenCalled();
  });
});

// --- EBATT-719 Sprint 6: the selected battery's review status (amendments A2/A4) -------------
//
// The route reads `selected_battery_json` from the project row and asks the (real) lookup module
// for the status; `getSelectedBatteryReviewStatus` is mocked, `storedBatteryId` stays real (D46).
describe('EBATT-719 Sprint 6 — battery review status', () => {
  async function useRealComposer(): Promise<void> {
    const actual = await vi.importActual<typeof import('@/lib/drawings/sheet-composer')>(
      '@/lib/drawings/sheet-composer',
    );
    mockCompose.mockImplementation(actual.composeDrawingSet as never);
  }

  it('case 8 — unreviewed selected battery: S-02 caveat, status on the composed input, id parsed from the row', async () => {
    await useRealComposer();
    mockReviewStatus.mockResolvedValue('unreviewed');
    projectRow = { ...projectRow, selected_battery_json: '{"batteryId":"812"}' };

    const res = await callPrepare();
    const data = await res.json();
    expect(res.status).toBe(200);
    const s02 = data.result.sheetsByType.FLOOR[1] as DrawingSheet;
    expect(s02.notes).toContain(batteryReviewCaveat('unreviewed'));
    expect((mockCompose.mock.calls[0][0] as { batteryReviewStatus?: string }).batteryReviewStatus).toBe(
      'unreviewed',
    );
    // The row's stored id reached the lookup: the real storedBatteryId parsed the row's JSON.
    expect(mockReviewStatus).toHaveBeenCalledWith(expect.anything(), TENANT_X, '812');
  });

  it('case 9 — a client-sent batteryReviewStatus is stripped; the D1 read still decides', async () => {
    await useRealComposer();
    mockReviewStatus.mockResolvedValue('unreviewed');
    projectRow = { ...projectRow, selected_battery_json: '{"batteryId":"812"}' };

    const res = await callPrepare(PROJECT_ID, { ...PAYLOAD, batteryReviewStatus: 'verified' });
    const data = await res.json();
    expect(res.status).toBe(200);
    const composed = mockCompose.mock.calls[0][0] as { batteryReviewStatus?: string };
    expect(composed.batteryReviewStatus).toBe('unreviewed');
    const s02 = data.result.sheetsByType.FLOOR[1] as DrawingSheet;
    expect(s02.notes).toContain(batteryReviewCaveat('unreviewed'));
  });

  it('case 10 — no catalogue battery: the key is omitted from the composed input, never null', async () => {
    await useRealComposer();
    mockReviewStatus.mockResolvedValue(null);

    const res = await callPrepare();
    expect(res.status).toBe(200);
    expect('batteryReviewStatus' in (mockCompose.mock.calls[0][0] as Record<string, unknown>)).toBe(false);
  });

  it('case 11 — the read happens after the 404 guard: an absent project never reads a battery', async () => {
    projectRow = null;
    const res = await callPrepare();
    expect(res.status).toBe(404);
    expect(mockReviewStatus).not.toHaveBeenCalled();
  });
});

// EBATT-755 (DL-3, OD-4): requestSchema takes the issue date as a calendar date YYYY-MM-DD only. Cases 13-14 are
// spec §5 Sprint 1; validation precedes the project read, so a refused body never reaches D1.
describe('EBATT-755 — issue date', () => {
  it('case 13 — a datetime issueDate returns 400 validation_error on issueDate, before the project read', async () => {
    const res = await callPrepare(PROJECT_ID, { ...PAYLOAD, issueDate: '2026-11-20T19:07:14.462Z' });
    const data = await res.json();
    expect(res.status).toBe(400);
    expect(data.success).toBe(false);
    expect(data.error.type).toBe('validation_error');
    expect(data.error.details.issues[0].path).toEqual(['issueDate']);
    expect(mockCompose).not.toHaveBeenCalled();
    expect(lookups).toHaveLength(0);
  });

  it('case 14 — a calendar date reaches the composer unchanged and returns 200', async () => {
    const res = await callPrepare(PROJECT_ID, { ...PAYLOAD, issueDate: '2026-11-21' });
    expect(res.status).toBe(200);
    expect((mockCompose.mock.calls[0][0] as { issueDate: string }).issueDate).toBe('2026-11-21');
  });
});
