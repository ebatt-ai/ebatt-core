/**
 * EBATT-514 Sprint 2 — GET / POST /api/v1/rfis bind the caller's
 * ProjectAuthContext to listRfisForUser / createRfiForUser and map the
 * CreateRfiResult union. Cases R1–R6 (REST route). The AI tool half
 * (`manageRFI`, T1–T8, Sprint 3) is in rfi-tool-binding.test.ts.
 *
 * WHAT GREEN HERE PROVES: the call sites — ctx threading from auth.context
 * (userId + tenantId, never the request body), the denial mapping
 * (PROJECT_NOT_FOUND → the route's single 403 literal, identical to the route
 * gate's), that the 201 body carries a STRING rfiId, and the GET binding.
 *
 * HONEST LIMITATION: the query layer is mocked — createRfiForUser and
 * listRfisForUser are vi.fn and no SQL runs. The gate itself (namespace,
 * tenant predicate, version resolution, unowned ≡ nonexistent) is proven in
 * rfi-ownership.test.ts (Q1–Q9); the deployed edge by
 * scripts/verify-ebatt-514-rfi-ownership-runtime.ts.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('server-only', () => ({}));
// The route imports both functions from the barrel, so one mock covers both.
vi.mock('@/lib/comms', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/comms')>()),
  createRfiForUser: vi.fn(),
  listRfisForUser: vi.fn(),
}));
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: vi.fn(),
}));

import { createRfiForUser, listRfisForUser } from '@/lib/comms';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { GET, POST } from '@/app/api/v1/rfis/route';

const USER = 'user-514';
const TENANT = 'tenant-514';
const PROJECT = 'pw-514';
const RFI_ID = 'rfi-514';
const DENIED = { ok: false as const, reason: 'PROJECT_NOT_FOUND' as const };
const DENIAL_ERROR = { type: 'authorization_error', message: 'Project not found or access denied' };

const mockCreate = vi.mocked(createRfiForUser);
const mockList = vi.mocked(listRfisForUser);
const mockAuth = vi.mocked(authenticateRequest);

const routeGate = { owns: true };
const fakeDb = {
  prepare: vi.fn(() => ({
    bind: () => ({
      first: vi.fn(() => Promise.resolve(routeGate.owns ? { id: PROJECT } : null)),
    }),
  })),
};

const POST_BODY = {
  projectId: PROJECT,
  title: 'EBATT-514 call-site',
  raisedByPartyId: 'party-from-body',
  createdBy: 'body-creator',
  links: [{ versionId: 'ver-514', linkType: 'REFERENCE' }],
};

interface RouteBody {
  success: boolean;
  error: { type: string; message: string };
  result: { rfiId?: unknown; rfis?: unknown; count?: unknown } | undefined;
}

async function post(): Promise<{ status: number; body: RouteBody }> {
  const res = await POST(
    new NextRequest('http://localhost/api/v1/rfis', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(POST_BODY),
    }),
  );
  return { status: res.status, body: (await res.json()) as RouteBody };
}

async function get(query: string): Promise<{ status: number; body: RouteBody }> {
  const res = await GET(new NextRequest(`http://localhost/api/v1/rfis?${query}`));
  return { status: res.status, body: (await res.json()) as RouteBody };
}

describe('GET / POST /api/v1/rfis (EBATT-514)', () => {
  beforeEach(() => {
    routeGate.owns = true;
    mockCreate.mockReset();
    mockList.mockReset();
    (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')] = {
      env: { DB: fakeDb },
    };
    mockAuth.mockResolvedValue({
      success: true,
      context: { userId: USER, tenantId: TENANT },
    } as never);
  });

  afterEach(() => {
    delete (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')];
  });

  it('R1: should return 403 with the route denial literal on query-layer PROJECT_NOT_FOUND', async () => {
    mockCreate.mockResolvedValue(DENIED);
    const { status, body } = await post();
    expect(status).toBe(403);
    expect(body.success).toBe(false);
    expect(body.error.type).toBe('authorization_error');
    expect(body.error.message).toBe('Project not found or access denied');
    expect(body.result).toBeUndefined();
  });

  it('R2: should return the identical error object when the route gate denies first', async () => {
    mockCreate.mockResolvedValue(DENIED);
    const queryLayer = await post();
    mockCreate.mockClear();
    routeGate.owns = false;
    const routeLayer = await post();
    expect(routeLayer.status).toBe(403);
    expect(routeLayer.body.error).toEqual(queryLayer.body.error);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('R3: should return 201 with a string rfiId, not the result union', async () => {
    mockCreate.mockResolvedValue({ ok: true, rfiId: RFI_ID });
    const { status, body } = await post();
    expect(status).toBe(201);
    expect(typeof body.result?.rfiId).toBe('string');
    expect(body.result?.rfiId).toBe(RFI_ID);
  });

  it('R4: should pass ctx from auth.context, with createdBy overridden by the session user', async () => {
    mockCreate.mockResolvedValue({ ok: true, rfiId: RFI_ID });
    await post();
    expect(mockCreate).toHaveBeenCalledOnce();
    const [db, input, ctx] = mockCreate.mock.calls[0];
    expect(db).toBe(fakeDb);
    expect(ctx).toEqual({ userId: USER, tenantId: TENANT });
    expect(input.createdBy).toBe(USER);
    expect(input.raisedByPartyId).toBe('party-from-body');
    expect(input.projectId).toBe(PROJECT);
  });

  it('R5: should list through listRfisForUser with the session ctx and status filter', async () => {
    const rfis = [{ id: RFI_ID, projectId: PROJECT, rfiNo: 'RFI-001', status: 'OPEN' }];
    mockList.mockResolvedValue(rfis as never);
    const { status, body } = await get(`projectId=${PROJECT}&status=OPEN`);
    expect(mockList).toHaveBeenCalledWith(fakeDb, PROJECT, { userId: USER, tenantId: TENANT }, 'OPEN');
    expect(status).toBe(200);
    expect(body.result?.count).toBe(1);
    expect(body.result?.rfis).toEqual(rfis);
  });

  it('R6: should return the R1 denial object when the GET route gate denies', async () => {
    routeGate.owns = false;
    const { status, body } = await get(`projectId=${PROJECT}`);
    expect(status).toBe(403);
    expect(body.error).toEqual(DENIAL_ERROR);
    expect(mockList).not.toHaveBeenCalled();
  });
});
