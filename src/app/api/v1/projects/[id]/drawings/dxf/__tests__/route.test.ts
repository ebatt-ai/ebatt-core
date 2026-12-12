/**
 * EBATT-312 Sprint 4 — dxf route tests (spec §5-Sprint-4, plan §6.1, R1–R7). Donor:
 * ../../__tests__/route.test.ts — ONLY auth-middleware mocked; env via the cloudflare
 * context symbol; the serializer chain (roomPlanToDxf → projectRoomPlan → viewToDxf)
 * is pure TS and runs REAL, so R6 asserts genuine DXF bytes a mock would fake.
 * R8–R10 (#990): the existence check is owner-scoped (EBATT-505 predicate) —
 * non-owner and cross-tenant callers get the absent-project 404, byte-identical
 * apart from metadata.requestId.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mockAuth = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const TENANT_X = 'tenant-x';
const USER_ID = 'user-u1';
const PROJECT_ID = 'pc-001';
/** The user who owns `projectRow` in project_contexts (#990, EBATT-505). */
const PROJECT_OWNER = USER_ID;
let projectRow: unknown = { id: PROJECT_ID };
let lookups: Array<{ sql: string; binds: unknown[] }> = [];
let db: ReturnType<typeof mkDb>;

/** Tenant- and ownership-aware, recording D1 stub (EBATT-505 pattern). */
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

// Valid roomSchema instance exercising all 5 layers (spec §4.6 canonical shape).
const ROOM = {
  roomLengthM: 8, roomWidthM: 4,
  cabinets: [
    { rackId: 'C1', role: 'battery', xM: 1, yM: 1, widthM: 0.6, depthM: 0.8 },
    { rackId: 'C2', role: 'battery', xM: 3, yM: 1, widthM: 0.6, depthM: 0.8 },
    { rackId: 'CH1', role: 'charger', xM: 5, yM: 1, widthM: 0.8, depthM: 0.6 },
  ],
  ports: [{ id: 'v1', wall: 'north', offsetM: 2, type: 'inlet' }, { id: 'v2', wall: 'south', offsetM: 2, type: 'outlet' }],
};

function mkReq(payload: unknown, id = PROJECT_ID) {
  return new NextRequest(`http://localhost/api/v1/projects/${id}/drawings/dxf`, {
    method: 'POST', body: JSON.stringify(payload), headers: { 'content-type': 'application/json' },
  });
}

async function callDxf(req: NextRequest, id = PROJECT_ID) {
  const { POST } = await import('@/app/api/v1/projects/[id]/drawings/dxf/route');
  return POST(req, { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  projectRow = { id: PROJECT_ID };
  lookups = [];
  mockAuth.mockResolvedValue(authAs());
  db = mkDb();
  (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')] = { env: { DB: db } };
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')];
  vi.clearAllMocks();
});

describe('POST /api/v1/projects/[id]/drawings/dxf', () => {
  it('R1 — unauthorized returns 401 with the JSON envelope and no DB hit', async () => {
    mockAuth.mockResolvedValue({ success: false, error: 'unauthorized', status: 401 });
    const res = await callDxf(mkReq({ room: ROOM }));
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.error.type).toBe('authentication_error');
    expect(db.prepare).not.toHaveBeenCalled();
  });

  it('R2 — cross-tenant / absent project returns 404', async () => {
    projectRow = null; // tenant-scoped SELECT misses
    const res = await callDxf(mkReq({ room: ROOM }));
    expect(res.status).toBe(404);
    const data = await res.json();
    expect(data.error.type).toBe('validation_error');
  });

  it('R3 — malformed JSON body returns 400', async () => {
    const res = await callDxf(
      new NextRequest(`http://localhost/api/v1/projects/${PROJECT_ID}/drawings/dxf`, {
        method: 'POST', body: '{', headers: { 'content-type': 'application/json' },
      }),
    );
    expect(res.status).toBe(400);
  });

  it('R4 — schema-invalid body returns 400 validation_error', async () => {
    const res = await callDxf(mkReq({ room: { roomLengthM: 'eight' } }));
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error.type).toBe('validation_error');
  });

  it('R5 — cabinet count over the cap returns 400 before the DB hit', async () => {
    const cabinets = Array.from({ length: 501 }, (_, i) => ({
      rackId: `C${i}`, role: 'battery', xM: 0, yM: 0, widthM: 0.1, depthM: 0.1,
    }));
    const res = await callDxf(mkReq({ room: { ...ROOM, cabinets } }));
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error.message).toContain('Too many cabinets');
    expect(db.prepare).not.toHaveBeenCalled();
  });

  it('R6 — happy path returns raw DXF with attachment headers', async () => {
    const res = await callDxf(mkReq({ room: ROOM }));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/dxf; charset=utf-8');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="floor-plan-pc-001.dxf"');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.text();
    expect(body.startsWith('999\n')).toBe(true);
    expect(body).toContain('AC1009');
    for (const layer of ['ROOM', 'EQUIPMENT', 'CLEARANCE', 'DIM', 'VENT']) {
      expect(body).toContain(`2\n${layer}`);
    }
    expect(body.endsWith('EOF')).toBe(true); // Sprint-1 pin: no trailing newline
    // #990: the existence check is owner-scoped and bound to the caller.
    expect(lookups[0].sql).toMatch(/WHERE id = \? AND tenant_id = \? AND user_id = \?/);
    expect(lookups[0].binds).toEqual([PROJECT_ID, TENANT_X, USER_ID]);
  });

  it('R7 — missing DB binding returns 503 internal_error', async () => {
    delete (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')];
    const res = await callDxf(mkReq({ room: ROOM }));
    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.error.type).toBe('internal_error');
  });

  it('R8 (#990) — same-tenant non-owner gets 404 Project not found, JSON not DXF', async () => {
    mockAuth.mockResolvedValue(authAs('user-other'));
    const res = await callDxf(mkReq({ room: ROOM }));
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('application/json');
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error.message).toBe('Project not found');
    expect(lookups[0].binds).toEqual([PROJECT_ID, TENANT_X, 'user-other']);
  });

  it('R9 (#990) — cross-tenant caller gets 404', async () => {
    mockAuth.mockResolvedValue(authAs(USER_ID, 'tenant-other'));
    const res = await callDxf(mkReq({ room: ROOM }));
    expect(res.status).toBe(404);
  });

  it('R10 (#990) — non-owner, cross-tenant and absent bodies are identical apart from requestId', async () => {
    mockAuth.mockResolvedValue(authAs('user-other'));
    const unowned = await callDxf(mkReq({ room: ROOM }));
    mockAuth.mockResolvedValue(authAs(USER_ID, 'tenant-other'));
    const crossTenant = await callDxf(mkReq({ room: ROOM }));
    mockAuth.mockResolvedValue(authAs());
    projectRow = null;
    const absent = await callDxf(mkReq({ room: ROOM }, 'pc-missing'), 'pc-missing');

    expect([unowned.status, crossTenant.status, absent.status]).toEqual([404, 404, 404]);
    const bodies = await Promise.all([unowned.json(), crossTenant.json(), absent.json()]);
    for (const b of bodies) delete b.metadata.requestId;
    expect(bodies[0]).toEqual(bodies[1]);
    expect(bodies[1]).toEqual(bodies[2]);
  });
});
